/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
import assert from "node:assert/strict";
import { createHistoryManager } from "../../src/zen/common/modules/UmbralAIHistoryService.sys.mjs";
const values = new Map();
const prefs = {
  getStringPref: (key, fallback) => values.get(key) ?? fallback,
  getIntPref: (key, fallback) => values.get(key) ?? fallback,
  setStringPref: (key, value) => values.set(key, value),
  setIntPref: (key, value) => values.set(key, value),
};
let disk = null;
let fail = false;
let count = 0;
let time = 0;
let locked = false;
prefs.prefIsLocked = () => locked;
const storage = {
  async assertReady() {},
  async load() {
    return structuredClone(disk ?? []);
  },
  async save(data) {
    if (fail) throw new Error("save failed");
    disk = structuredClone(data);
  },
  async remove() {
    if (fail) throw new Error("remove failed");
    disk = null;
  },
  async discardInterrupted() {},
};
const make = () =>
  createHistoryManager({
    storage,
    prefs,
    newId: () => String(++count),
    now: () => time,
  });
const manager = make();
const normal = await manager.normal();
await manager.discardInterrupted();
assert.equal(
  await manager.normal(),
  normal,
  "recovery replaced a live shared store",
);
const id = await normal.create();
await normal.append(id, 0, { role: "user", content: "hello" });
assert.equal(disk, null);
locked = true;
await assert.rejects(
  manager.setPolicy({ mode: "forever", days: 30 }),
  /locked/,
);
assert.equal(disk, null);
locked = false;
fail = true;
await assert.rejects(
  manager.setPolicy({ mode: "forever", days: 30 }),
  /save failed/,
);
assert.equal(manager.policy().mode, "session");
assert.equal((await normal.snapshot())[0].messages[0].content, "hello");
fail = false;
await manager.setPolicy({ mode: "forever", days: 30 });
assert.equal(disk[0].messages[0].content, "hello");
const restarted = make();
assert.equal((await (await restarted.normal()).snapshot())[0].id, id);
const privateStore = manager.private();
const privateId = await privateStore.create();
await privateStore.append(privateId, 0, { role: "user", content: "private" });
assert.equal(JSON.stringify(disk).includes("private"), false);
manager.endPrivateSession();
assert.equal((await manager.private().snapshot()).length, 0);
fail = true;
await assert.rejects(
  manager.setPolicy({ mode: "session", days: 30 }),
  /remove failed/,
);
assert.equal(manager.policy().mode, "forever");
assert.equal((await normal.snapshot()).length, 1);
fail = false;
await manager.setPolicy({ mode: "days", days: 1 });
time = 86400001;
await manager.expire();
assert.equal((await normal.snapshot()).length, 0);
assert.equal(disk.length, 0);
await manager.setPolicy({ mode: "session", days: 30 });
assert.equal(disk, null);
console.log(
  "PASS: retention transitions, restart, expiry and private session isolation",
);
