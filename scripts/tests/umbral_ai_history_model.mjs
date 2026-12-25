/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { createHistoryManager } from "../../src/zen/common/modules/UmbralAIHistoryService.sys.mjs";

// A synchronous reference model doesn't use the service's transaction queue,
// clone logic or retention helpers. Compare them after every operation. Use
// fixed seeds so a failing sequence can be replayed with no test dependencies.
const DAY = 86400000;
const counts = {
  steps: 0,
  batches: 0,
  writes: 0,
  injectedFailures: 0,
  restarts: 0,
};
const actions = [
  "create",
  "create",
  "create",
  "race",
  "race",
  "race",
  "stale-clear",
  "remove",
  "fail",
  "clear",
  "expire",
  "advance",
  "restart",
  "noop",
  "private",
  "policy",
];

for (let seed = 1; seed <= 20; seed++) {
  let state = seed;
  function pick(length) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state * length) / 4294967296);
  }

  let now = 15 * DAY;
  let nextId = 0;
  let failNextSave = false;
  let committed = [];
  let mode = "forever";
  let days = 5;
  let notifications = 0;
  const services = {
    storage: {
      async load() {
        return structuredClone(committed);
      },
      async assertReady() {},
      async remove() {
        committed = [];
      },
      async save(list) {
        await Promise.resolve();
        if (failNextSave) {
          failNextSave = false;
          throw new Error("Injected save error");
        }
        committed = structuredClone(list);
        counts.writes++;
      },
    },
    prefs: {
      getStringPref: () => mode,
      getIntPref: () => days,
      setStringPref(_, value) {
        mode = value;
      },
      setIntPref(_, value) {
        days = value;
      },
    },
    now: () => now,
    newId: () => String(++nextId),
  };

  let service, history;
  async function start() {
    service = createHistoryManager(services);
    history = await service.normal();
    history.subscribe(() => notifications++);
  }
  await start();

  const expected = new Map();
  let retention = { mode: "forever", days: 5 };
  let events = 0;
  function prune() {
    if (retention.mode !== "days") return 0;
    const before = expected.size;
    for (const [id, chat] of expected) {
      if (chat.updated < now - retention.days * DAY) expected.delete(id);
    }
    return before - expected.size;
  }
  async function check(context) {
    const list = [...expected.values()];
    assert.deepEqual({ mode, days }, retention, context);
    assert.deepEqual(await history.snapshot(), list, context);
    assert.deepEqual(
      committed,
      retention.mode === "session" ? [] : list,
      context,
    );
    assert.equal(notifications, events, context);
    const view = await history.view(list[0]?.id);
    assert.equal(view.summaries.length, list.length, context);
    assert.ok(
      view.summaries.every((row) => !("messages" in row)),
      context,
    );
    assert.ok(
      view.summaries.every(
        (row, i, rows) => !i || rows[i - 1].updated >= row.updated,
      ),
      context,
    );
    assert.deepEqual(view.active, list[0], context);
    if (view.active) {
      view.active.messages.length = 0;
      assert.deepEqual(
        (await history.view(list[0].id)).active,
        list[0],
        context,
      );
    }
  }

  for (let step = 0; step < 1000; step++) {
    const action = actions[pick(actions.length)];
    const id = [...expected.keys()][pick(Math.max(1, expected.size))];
    const record = expected.get(id);
    const message = { role: "user", content: `fixture-${seed}-${step}` };
    const priorWrites = counts.writes;
    const context = `seed ${seed}, step ${step}, action ${action}`;
    switch (record ? action : "create") {
      case "create": {
        const key = await history.create(message);
        assert.ok(!expected.has(key), context);
        expected.set(key, {
          id: key,
          updated: now,
          revision: 1,
          messages: [message],
        });
        events++;
        break;
      }
      case "race":
      case "stale-clear": {
        const rev = record.revision;
        const { generation } = await history.view(id);
        const first = history.append(id, rev, message);
        const late =
          action === "race"
            ? history.append(id, rev, { role: "assistant", content: "late" })
            : history.clear(generation);
        assert.deepEqual(
          await Promise.all([first, late]),
          [true, false],
          context,
        );
        record.revision++;
        record.updated = now;
        record.messages.push(message);
        counts.batches++;
        events++;
        break;
      }
      case "remove": {
        const result = await Promise.all([
          history.remove(id),
          history.remove(id),
          history.append(id, record.revision, message),
        ]);
        assert.deepEqual(result, [true, false, false], context);
        expected.delete(id);
        events++;
        counts.batches++;
        break;
      }
      case "fail":
        if (retention.mode !== "session") {
          failNextSave = true;
          await assert.rejects(
            history.append(id, record.revision, message),
            /Injected save error/,
            context,
          );
          counts.injectedFailures++;
          assert.equal(counts.writes, priorWrites, context);
        }
        break;
      case "clear":
        assert.ok(
          await history.clear((await history.view(id)).generation),
          context,
        );
        expected.clear();
        events++;
        break;
      case "expire": {
        now += DAY * (1 + pick(4));
        const expired = prune();
        assert.equal(await service.expire(), expired, context);
        if (expired) events++;
        else assert.equal(counts.writes, priorWrites, context);
        break;
      }
      case "advance":
        now += DAY * (1 + pick(3));
        break;
      case "restart":
        service.shutdown();
        if (retention.mode === "session") expected.clear();
        prune();
        await start();
        counts.restarts++;
        break;
      case "noop": {
        const stale = await Promise.all([
          history.remove("missing"),
          history.append(id, record.revision + 1, message),
        ]);
        assert.deepEqual(stale, [false, false], context);
        assert.equal(counts.writes, priorWrites, context);
        counts.batches++;
        break;
      }
      case "private": {
        const key = await service.private().create(message);
        assert.ok((await service.private().view(key)).active, context);
        service.endPrivateSession();
        assert.equal(
          (await service.private().view(key)).active,
          undefined,
          context,
        );
        assert.equal(counts.writes, priorWrites, context);
        break;
      }
      case "policy": {
        retention = {
          mode: ["days", "session", "forever"][pick(3)],
          days: pick(15) + 1,
        };
        const unchanged = mode === retention.mode && days === retention.days;
        const removed = prune();
        if (removed) events++;
        const [, expired] = await Promise.all([
          service.setPolicy({ ...retention }),
          service.expire(),
        ]);
        // A no-op policy change leaves any cleanup to expire() itself.
        assert.equal(expired, unchanged ? removed : 0, context);
        counts.batches++;
        break;
      }
      default:
        assert.fail(context);
    }
    await check(context);
    counts.steps++;
  }
  service.shutdown();
}

assert.ok(counts.injectedFailures && counts.batches && counts.restarts);
console.log("PASS history model", JSON.stringify(counts));
