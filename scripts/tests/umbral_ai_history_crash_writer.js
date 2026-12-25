/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
const sourceDir = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
sourceDir.initWithPath(Services.env.get("UMBRAL_SRC_DIR"));
Services.io
  .getProtocolHandler("resource")
  .QueryInterface(Ci.nsIResProtocolHandler)
  .setSubstitution("umbral-history-crash", Services.io.newFileURI(sourceDir));
const { createHistoryStorage } = ChromeUtils.importESModule(
  "resource://umbral-history-crash/UmbralAIHistoryStorage.sys.mjs",
);
const dir = Services.env.get("UMBRAL_HISTORY_TEST_DIR");
if (!dir || !dir.startsWith("/tmp/umbral-history-"))
  throw new Error("Temporary test directory required");
const storage = createHistoryStorage({
  io: IOUtils,
  path: PathUtils.join(dir, "history.json"),
  temporaryPath: PathUtils.join(dir, "history.tmp"),
});
let done = false;
let failure;
storage
  .save([
    {
      id: "candidate",
      updated: 1,
      revision: 1,
      messages: [{ role: "user", content: "x".repeat(12 * 1024 * 1024) }],
    },
  ])
  .catch((error) => {
    failure = error;
  })
  .finally(() => {
    done = true;
  });
Services.tm.spinEventLoopUntil("umbral crash writer", () => done);
if (failure) throw failure;
