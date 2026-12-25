/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Run with UMBRAL_SRC_DIR and UMBRAL_HISTORY_TEST_DIR set to explicit paths.
const sourceDir = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
sourceDir.initWithPath(Services.env.get("UMBRAL_SRC_DIR"));
const resource = Services.io
  .getProtocolHandler("resource")
  .QueryInterface(Ci.nsIResProtocolHandler);
resource.setSubstitution(
  "umbral-history-test",
  Services.io.newFileURI(sourceDir),
);
const { createHistoryStorage } = ChromeUtils.importESModule(
  "resource://umbral-history-test/UmbralAIHistoryStorage.sys.mjs",
);
const { UmbralAIHistoryCore } = ChromeUtils.importESModule(
  "resource://umbral-history-test/UmbralAIHistoryCore.sys.mjs",
);
const { createHistoryManager } = ChromeUtils.importESModule(
  "resource://umbral-history-test/UmbralAIHistoryService.sys.mjs",
);
const dir = Services.env.get("UMBRAL_HISTORY_TEST_DIR");
if (!dir || !dir.startsWith("/tmp/umbral-history-"))
  throw new Error("Temporary test directory required");
const path = PathUtils.join(dir, "history.json");
const temporaryPath = PathUtils.join(dir, "history.tmp");
const storage = createHistoryStorage({ io: IOUtils, path, temporaryPath });
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function test() {
  assert((await storage.load()).length === 0, "missing file should load empty");
  const first = new UmbralAIHistoryCore({
    persistence: storage,
    newId: () => "test-id",
  });
  await first.load();
  await first.create();
  await first.append("test-id", 0, { role: "user", content: "test message" });
  const second = new UmbralAIHistoryCore({
    persistence: storage,
    newId: () => "other",
  });
  await second.load();
  assert(
    (await second.snapshot())[0].messages[0].content === "test message",
    "round trip failed",
  );
  assert(
    !(await IOUtils.exists(temporaryPath)),
    "temporary file remained after write",
  );
  // Simulate process interruption before replacement with an incomplete file.
  await IOUtils.writeUTF8(temporaryPath, '{"version":1,"conversations":[');
  let interrupted = false;
  try {
    await storage.load();
  } catch (error) {
    interrupted = error.name === "UmbralHistoryInterruptedWriteError";
  }
  assert(interrupted, "interrupted write was not reported");
  assert(await IOUtils.exists(temporaryPath), "temporary file was discarded");
  let blocked = false;
  try {
    await storage.save([]);
  } catch (error) {
    blocked = error.name === "UmbralHistoryInterruptedWriteError";
  }
  assert(blocked, "save overwrote an interrupted write");
  const sessionPrefs = {
    getStringPref: (_key, fallback) => fallback,
    getIntPref: (_key, fallback) => fallback,
  };
  const sessionManager = createHistoryManager({
    storage,
    prefs: sessionPrefs,
    newId: () => "test",
  });
  let sessionBlocked = false;
  try {
    await sessionManager.normal();
  } catch (error) {
    sessionBlocked = error.name === "UmbralHistoryInterruptedWriteError";
  }
  assert(
    sessionBlocked,
    "session initialization discarded an interrupted write",
  );
  assert(
    await IOUtils.exists(path),
    "session initialization removed committed history",
  );
  await storage.discardInterrupted();
  assert(
    (await storage.load())[0].messages[0].content === "test message",
    "recovery changed the committed history",
  );
  await IOUtils.writeUTF8(path, "not valid JSON");
  let rejected = false;
  try {
    await storage.load();
  } catch {
    rejected = true;
  }
  assert(rejected, "corrupt file was silently accepted");
  await storage.remove();
  assert(!(await IOUtils.exists(path)), "history file was not removed");
  const prefValues = new Map();
  const prefs = {
    getStringPref: (key, fallback) => prefValues.get(key) ?? fallback,
    getIntPref: (key, fallback) => prefValues.get(key) ?? fallback,
    setStringPref: (key, value) => prefValues.set(key, value),
    setIntPref: (key, value) => prefValues.set(key, value),
  };
  let serial = 0;
  const makeManager = () =>
    createHistoryManager({
      storage,
      prefs,
      newId: () => String(++serial),
    });
  const manager = makeManager();
  const normal = await manager.normal();
  const id = await normal.create();
  await normal.append(id, 0, { role: "user", content: "saved" });
  assert(!(await IOUtils.exists(path)), "session history reached disk");
  await manager.setPolicy({ mode: "forever", days: 30 });
  const restored = await (await makeManager().normal()).snapshot();
  assert(restored[0].messages[0].content === "saved", "manager restore failed");
  const privateHistory = manager.private();
  const privateId = await privateHistory.create();
  await privateHistory.append(privateId, 0, {
    role: "user",
    content: "private-only",
  });
  assert(
    !(await IOUtils.readUTF8(path)).includes("private-only"),
    "private history reached disk",
  );
  manager.endPrivateSession();
  assert(
    (await manager.private().snapshot()).length === 0,
    "private session was not reset",
  );
  await manager.setPolicy({ mode: "session", days: 30 });
  assert(!(await IOUtils.exists(path)), "session mode left a history file");
  print(
    "PASS: Firefox IOUtils round trip, interrupted write, retention transitions and private isolation",
  );
}
let done = false;
let failure;
test()
  .catch((error) => {
    failure = error;
  })
  .finally(() => {
    done = true;
  });
Services.tm.spinEventLoopUntil("umbral history test", () => done);
if (failure) throw failure;
