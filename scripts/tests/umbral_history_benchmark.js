/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */


/* Run with xpcshell and explicit source and scratch paths. Never use a real profile. */
const source = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
source.initWithPath(Services.env.get("UMBRAL_SRC_DIR"));
const dir = Services.env.get("UMBRAL_HISTORY_TEST_DIR");
if (!dir?.startsWith("/tmp/umbral-history-")) {
  throw new Error("Provide an empty temporary test directory");
}
Services.io.getProtocolHandler("resource").QueryInterface(Ci.nsIResProtocolHandler)
  .setSubstitution("umbral-bench", Services.io.newFileURI(source));
const { UmbralAIHistoryCore } = ChromeUtils.importESModule(
  "resource://umbral-bench/UmbralAIHistoryCore.sys.mjs"
);
const { createHistoryStorage } = ChromeUtils.importESModule(
  "resource://umbral-bench/UmbralAIHistoryStorage.sys.mjs"
);
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const measure = async (samples, op, record) => {
  const started = ChromeUtils.now();
  const result = await op();
  if (record) samples.push(Number((ChromeUtils.now() - started).toFixed(3)));
  return result;
};

async function run(records) {
  const path = PathUtils.join(dir, `bench-${records}.json`);
  if (await IOUtils.exists(path)) throw new Error("Refusing to overwrite an existing file");
  const storage = createHistoryStorage({ io: IOUtils, path, temporaryPath: path + ".tmp" });
  let saves = 0;
  const core = new UmbralAIHistoryCore({
    newId: () => "unused",
    persistence: {
      load: () => storage.load(),
      async save(data) {
        saves++;
        await storage.save(data);
      },
    },
  });
  await storage.save(Array.from({ length: records }, (_, i) => ({
    id: String(i), updated: 100, revision: 40,
    messages: Array.from({ length: 40 }, (_, j) => ({
      role: j % 2 ? "assistant" : "user",
      content: String(i) + "-".repeat(1000 - String(i).length),
    })),
  })));
  const bytes = (await IOUtils.stat(path)).size;
  await core.load();
  const samples = { append: [], snapshot: [], expireNone: [] };
  if (core.view) samples.view = [];
  let expiryWrites = 0;
  for (let i = 0; i < 8; i++) {
    const record = i !== 0;
    const appended = await measure(samples.append, () =>
      core.append("0", 40 + i, { role: "user", content: "x".repeat(1000) }), record);
    if (!appended) throw new Error("Failed to append");
    const snapshot = await measure(samples.snapshot, () => core.snapshot(), record);
    if (snapshot.length !== records) throw new Error("Missing conversations");
    if (core.view) {
      const current = await measure(samples.view, () => core.view("0"), record);
      if (current.active.messages.length !== 41 + i || current.summaries.length !== records) {
        throw new Error("Invalid active conversation");
      }
    }
    const before = saves;
    await measure(samples.expireNone, () => core.expireBefore(1), record);
    expiryWrites += saves - before;
  }
  if (core.view && expiryWrites) throw new Error("Unexpected writes with no expired history");
  await storage.remove();
  return {
    records, bytes, expiryWrites, samples,
    medians: Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, median(v)])),
  };
}

let done = false;
let failure;
(async () => {
  const rows = [];
  for (const count of [1, 25, 100, 125, 300]) rows.push(await run(count));
  print(JSON.stringify(rows));
})().catch(error => {
  failure = error;
}).finally(() => {
  done = true;
});
Services.tm.spinEventLoopUntil("umbral history benchmark", () => done);
if (failure) throw failure;
