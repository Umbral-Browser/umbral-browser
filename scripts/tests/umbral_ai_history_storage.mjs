/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
import assert from "node:assert/strict";
import { createHistoryStorage } from "../../src/zen/common/modules/UmbralAIHistoryStorage.sys.mjs";

const files = new Map();
let failure = "";
const missing = () =>
  Object.assign(new Error("missing"), { name: "NotFoundError" });
const io = {
  async stat(path) {
    if (!files.has(path)) throw missing();
    return { size: files.get(path).length };
  },
  async readJSON(path) {
    if (failure === "read") throw new Error("read failed");
    return JSON.parse(files.get(path));
  },
  async write(path, value, options) {
    assert.equal(options.tmpPath, "temporary");
    assert.equal(options.flush, true);
    files.set(options.tmpPath, new TextDecoder().decode(value));
    if (failure === "write" || failure === "write-and-cleanup")
      throw new Error("write failed");
    files.set(path, files.get(options.tmpPath));
    files.delete(options.tmpPath);
  },
  async remove(path) {
    if (failure === "delete" || failure === "write-and-cleanup")
      throw new Error("delete failed");
    files.delete(path);
  },
};
const storage = createHistoryStorage({
  io,
  path: "history",
  temporaryPath: "temporary",
});
assert.deepEqual(await storage.load(), []);
await storage.save([{ id: "old" }]);
failure = "write";
await assert.rejects(storage.save([{ id: "new" }]), /write failed/);
assert.equal(files.has("temporary"), false);
failure = "";
assert.deepEqual(await storage.load(), [{ id: "old" }]);
failure = "read";
await assert.rejects(storage.load(), /read failed/);
failure = "write-and-cleanup";
await assert.rejects(storage.save([]), AggregateError);
assert.equal(files.has("temporary"), true);
failure = "delete";
await assert.rejects(storage.remove(), /delete failed/);
assert.equal(files.has("history"), true);
failure = "";
await assert.rejects(storage.load(), {
  name: "UmbralHistoryInterruptedWriteError",
});
await assert.rejects(storage.save([{ id: "replacement" }]), {
  name: "UmbralHistoryInterruptedWriteError",
});
assert.equal(files.has("temporary"), true);
assert.deepEqual(JSON.parse(files.get("history")).conversations, [
  { id: "old" },
]);
await storage.discardInterrupted();
assert.deepEqual(await storage.load(), [{ id: "old" }]);
// Even without a committed file, never promote an interrupted temporary file.
files.delete("history");
files.set("temporary", '{"version":1,"conversations":[');
await assert.rejects(storage.load(), {
  name: "UmbralHistoryInterruptedWriteError",
});
assert.equal(files.has("temporary"), true);
await storage.remove();
assert.equal(files.size, 0);
files.set("history", JSON.stringify({ version: 2, conversations: [] }));
await assert.rejects(storage.load(), /Unsupported history/);
console.log(
  "PASS: storage errors propagate without silently replacing the old history",
);
