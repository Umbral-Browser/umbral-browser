/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import {
  UmbralAIHistoryCore as Core,
  MAX_CONVERSATIONS,
  MAX_MESSAGES,
} from "../../src/zen/common/modules/UmbralAIHistoryCore.sys.mjs";
import { createHistoryManager } from "../../src/zen/common/modules/UmbralAIHistoryService.sys.mjs";

const user = { role: "user", content: "short" };
const reply = { role: "assistant", content: "reply" };
const record = (id, n = 0) => ({
  id: String(id),
  updated: 1,
  revision: n,
  messages: Array.from({ length: n }, () => user),
});
let disk;
let writes = 0, events = 0;
const storage = {
  async load() { return structuredClone(disk); },
  async save(data) { writes++; disk = structuredClone(data); },
};
const make = async () => {
  const core = new Core({ persistence: storage, newId: () => "new" });
  await core.load();
  return core;
};
const overflow = { name: "UmbralHistoryLimitError" };
disk = [record(0, MAX_MESSAGES - 1)];
const messages = await make();
await assert.rejects(messages.append("0", MAX_MESSAGES - 1, user, { reserveReply: true }), overflow);
assert.equal(await messages.append("0", MAX_MESSAGES - 1, reply), true);
await assert.rejects(messages.append("0", MAX_MESSAGES, user), overflow);
const fullView = await (await make()).view("0");
assert.equal(fullView.active.messages.length, MAX_MESSAGES);
assert.equal(fullView.summaries[0].messages, undefined);
fullView.active.messages[0].content = "outside";
assert.equal((await messages.view("0")).active.messages[0].content, "short");
disk = Array.from({ length: MAX_CONVERSATIONS - 1 }, (_, i) => record(i));
const conversations = await make();
await conversations.create();
await assert.rejects(conversations.create(), overflow);
assert.equal((await (await make()).snapshot()).length, MAX_CONVERSATIONS);
assert.equal(writes, 2, "rejected operations did not alter the file");

let mode = "days", days = 1, now = 1, timerCount = 0;
const manager = () => createHistoryManager({
  storage,
  newId: () => "other",
  now: () => now,
  prefs: {
    getStringPref: () => mode, getIntPref: () => days,
    setStringPref: (_, v) => { mode = v; },
    setIntPref: (_, v) => { days = v; },
  },
  timers: {
    setInterval() { timerCount++; return 0; },
    clearInterval() { timerCount--; },
  },
});
for (const legacy of [
  [...disk, record("overflow")], [record(0, MAX_MESSAGES + 1)],
]) {
  disk = legacy;
  await assert.rejects(make(), overflow);
  const old = manager();
  const recovered = await old.normal();
  assert.ok(recovered.recoveryOnly);
  assert.equal((await recovered.view("0")).active.messages.length, legacy[0].messages.length);
  await assert.rejects(old.setPolicy({ mode: "forever", days: 1 }), overflow);
  await assert.rejects(recovered.create(), overflow);
  assert.equal(disk, legacy, "oversized legacy data retained");
  await recovered.remove(legacy.at(-1).id);
  assert.equal(recovered.recoveryOnly, false);
  await make();
  old.shutdown();
}
// More than one deletion may be needed. Never persist an intermediate
// invalid file, or let a stale confirmation erase another window's changes.
disk = [
  record("long-a", MAX_MESSAGES + 1),
  record("long-b", MAX_MESSAGES + 2),
  ...Array.from({ length: MAX_CONVERSATIONS }, (_, i) => record(i)),
];
{
  const original = disk;
  const store = new Core({ persistence: storage, newId: () => "new" });
  await store.load({ allowRecovery: true });
  const { recovery, generation } = await store.view("0");
  assert.deepEqual(recovery, { minimum: 2, required: ["long-a", "long-b"] });
  let notifications = 0;
  store.subscribe(() => notifications++);
  writes = 0;
  assert.equal(await store.removeForRecovery([], generation), false);
  assert.equal(await store.removeForRecovery(["0", "no-id"], generation), false);
  assert.equal(await store.removeForRecovery(recovery.required, generation + 1), false);
  await assert.rejects(store.removeForRecovery(["long-a", "0"], generation), overflow);
  assert.equal(writes, 0);
  assert.equal(notifications, 0);
  assert.equal(disk, original);

  store.persistence = { save() { throw new Error("Write failed"); } };
  await assert.rejects(store.removeForRecovery(recovery.required, generation), /Write failed/);
  assert.ok(store.recoveryOnly);
  assert.equal(store.generation, generation);
  assert.equal(notifications, 0);
  store.persistence = storage;
  const selected = recovery.required.slice();
  const first = store.removeForRecovery(selected, generation);
  selected.push("0");
  const stale = store.clear(generation);
  assert.equal(await first, true);
  assert.equal(await stale, false);
  assert.equal(await store.removeForRecovery(["1"], generation), false);
  assert.equal(notifications, 1);
  assert.equal(writes, 1);
  assert.deepEqual(disk, original.slice(2));
  assert.equal((await (await make()).view("0")).recovery, null);
}
console.log("PASS: atomic recovery, incomplete selections, storage failure and stale confirmations");

disk = [record(0)];
writes = 0;
const m = manager();
const [a, b] = await Promise.all([m.normal(), m.normal()]);
assert.equal(a, b);
assert.equal(timerCount, 1);
a.subscribe(() => events++);
assert.equal(await m.expire(), 0);
assert.equal(await a.append("0", 99, reply), false);
assert.equal(await b.remove("missing"), false);
assert.equal(writes, 0);
assert.equal(events, 0);
now = 86400002;
await Promise.all([m.setPolicy({ mode: "forever", days: 1 }), m.expire()]);
assert.equal((await a.snapshot()).length, 1);
assert.equal(disk.length, 1);
assert.equal(timerCount, 0);
await m.setPolicy({ mode: "days", days: 1 });
assert.equal(disk.length, 0);
assert.equal(writes, 1);
assert.equal(events, 1);
assert.equal(timerCount, 0, "an empty history needs no timer");
await a.clear();
assert.equal(writes, 1);
await a.create(user);
assert.equal(timerCount, 1, "a new conversation starts the timer again");
await a.clear();
assert.equal(timerCount, 0, "clearing all conversations cancels the timer");
m.shutdown();
assert.equal(timerCount, 0);
console.log("PASS: capacity, legacy recovery, policy race, timer and no-op transactions");
