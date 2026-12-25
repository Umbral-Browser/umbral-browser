/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
import assert from "node:assert/strict";
import { UmbralAIHistoryCore } from "../../src/zen/common/modules/UmbralAIHistoryCore.sys.mjs";

let disk = [];
let failWrite = false;
let clock = 100;
let id = 0;
const persistence = {
  async load() {
    return structuredClone(disk);
  },
  async save(data) {
    if (failWrite) throw new Error("simulated storage failure");
    disk = structuredClone(data);
  },
};
const make = (options) =>
  new UmbralAIHistoryCore({
    now: () => clock,
    newId: () => `conversation-${++id}`,
    ...options,
  });

const shared = make({ persistence });
await assert.rejects(shared.snapshot(), /not initialized/);
await shared.load();
const first = await shared.create();
assert.equal(
  await shared.append(first, 0, { role: "user", content: "hello" }),
  true,
);
clock = 200;
const second = await shared.create();
assert.equal((await shared.snapshot()).length, 2);

// Two windows act on the same core. Deletion wins over a later stale reply.
const deletion = shared.remove(first);
const lateReply = shared.append(first, 1, {
  role: "assistant",
  content: "late",
});
assert.equal(await deletion, true);
assert.equal(await lateReply, false);
assert.deepEqual(
  (await shared.snapshot()).map((record) => record.id),
  [second],
);

failWrite = true;
await assert.rejects(shared.remove(second), /storage failure/);
assert.equal((await shared.snapshot()).length, 1);
failWrite = false;
const reloaded = make({ persistence });
await reloaded.load();
assert.deepEqual(
  (await reloaded.snapshot()).map((record) => record.id),
  [second],
);
clock = 300;
assert.equal(await shared.expireBefore(250), 1);
assert.equal((await shared.snapshot()).length, 0);

const privateSession = make({});
const privateId = await privateSession.create();
await privateSession.append(privateId, 0, { role: "user", content: "private" });
assert.deepEqual(disk, []);
assert.equal((await make({}).snapshot()).length, 0);

disk = [
  {
    id: "bad",
    updated: 1,
    revision: 0,
    messages: [{ role: "system", content: "bad" }],
  },
];
const invalid = make({ persistence });
await assert.rejects(invalid.load(), /Invalid history record/);
await assert.rejects(invalid.create(), /not initialized/);
assert.equal(disk[0].id, "bad", "invalid data must not be overwritten");
console.log(
  "PASS: history transactions, stale replies, expiry, failure and memory isolation",
);
