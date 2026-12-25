/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import {
  checkHistoryCapacity,
  UmbralAIHistoryCore,
} from "./UmbralAIHistoryCore.sys.mjs";
import { profileHistoryStorage } from "./UmbralAIHistoryStorage.sys.mjs";

const MODE_PREF = "umbral.ai.history.mode";
const DAYS_PREF = "umbral.ai.history.days";
const DAY = 86400000;

// All normal browser windows import the same system module. Private windows
// share a separate memory-only core, replaced when the last private context
// exits. Neither the core nor its messages are stored in window session state.
export function createHistoryManager({
  storage: historyStorage,
  prefs,
  newId,
  now = Date.now,
  timers = null,
}) {
  let timer = null;
  let unsubscribe;
  let normalPromise;
  let privateStore;
  const readPolicy = () => ({
    mode: prefs.getStringPref(MODE_PREF, "session"),
    days: prefs.getIntPref(DAYS_PREF, 30),
  });
  function validPolicy({ mode, days }) {
    return (
      ["session", "days", "forever"].includes(mode) &&
      Number.isInteger(days) &&
      days >= 1 &&
      days <= 3650
    );
  }
  function fresh(persistence = null) {
    return new UmbralAIHistoryCore({ persistence, now, newId });
  }
  function updateTimer(core) {
    if (!timers) {
      return;
    }
    if (
      readPolicy().mode !== "days" ||
      !core.records.size ||
      core.recoveryOnly
    ) {
      if (timer !== null) {
        timers.clearInterval(timer);
      }
      timer = null;
    } else if (timer === null) {
      timer = timers.setInterval(() => expire().catch(console.error), 3600000);
    }
  }

  function trackRetention(core) {
    // When the last saved chat is removed, wakeups can stop until another
    // conversation is created. Private histories never register a timer.
    if (timers) {
      unsubscribe = core.subscribe(() => updateTimer(core));
      updateTimer(core);
    }
    return core;
  }

  function deadline() {
    const policy = readPolicy();
    return validPolicy(policy) && policy.mode === "days"
      ? now() - policy.days * DAY
      : null;
  }

  async function expire() {
    const core = await normal();
    return core.expireBefore(deadline);
  }

  async function normal() {
    if (!normalPromise) {
      normalPromise = (async () => {
        const policy = readPolicy();
        if (!validPolicy(policy)) {
          throw new Error("Invalid history retention policy");
        }
        if (policy.mode === "session") {
          // A previous interrupted policy change may have left profile data.
          // Failure to remove it must be reported, not silently ignored.
          await historyStorage.assertReady();
          await historyStorage.remove();
          return trackRetention(fresh());
        }
        const core = fresh(historyStorage);
        await core.load({ allowRecovery: true });
        if (policy.mode === "days") {
          await core.expireBefore(deadline);
        }
        return trackRetention(core);
      })();
      normalPromise.catch(() => {
        normalPromise = undefined;
      });
    }
    return normalPromise;
  }
  return {
    normal,
    expire,
    shutdown() {
      unsubscribe?.();
      if (timer !== null) {
        timers.clearInterval(timer);
      }
      timer = null;
      privateStore = undefined;
    },
    private() {
      if (!privateStore) {
        privateStore = fresh();
      }
      return privateStore;
    },
    endPrivateSession() {
      privateStore = undefined;
    },
    policy: readPolicy,
    async setPolicy(policy) {
      if (!validPolicy(policy)) {
        throw new Error("Invalid history retention policy");
      }
      if (prefs.prefIsLocked?.(MODE_PREF) || prefs.prefIsLocked?.(DAYS_PREF)) {
        throw new Error("History retention policy is locked");
      }
      const core = await normal();
      return core.exclusive(async () => {
        checkHistoryCapacity(core.records);
        const previous = readPolicy();
        if (policy.mode === previous.mode && policy.days === previous.days) {
          return;
        }
        const cutoff = now() - policy.days * DAY;
        const retained = new Map(core.records);
        if (policy.mode === "days") {
          for (const [id, record] of retained) {
            if (record.updated < cutoff) {
              retained.delete(id);
            }
          }
        }
        if (policy.mode === "session") {
          await historyStorage.assertReady();
          await historyStorage.remove();
        } else if (!core.persistence || retained.size !== core.records.size) {
          await historyStorage.save([...retained.values()]);
        }
        prefs.setIntPref(DAYS_PREF, policy.days);
        prefs.setStringPref(MODE_PREF, policy.mode);
        core.persistence = policy.mode === "session" ? null : historyStorage;
        if (retained.size !== core.records.size) {
          core.publish(retained);
        }
        updateTimer(core);
      });
    },
    async discardInterrupted() {
      await historyStorage.discardInterrupted();
    },
  };
}

let singleton;
export function historyManager() {
  if (!singleton) {
    singleton = createHistoryManager({
      storage: profileHistoryStorage(),
      prefs: Services.prefs,
      timers: ChromeUtils.importESModule(
        "resource://gre/modules/Timer.sys.mjs"
      ),
      newId: () => Services.uuid.generateUUID().toString(),
    });
    Services.obs.addObserver(
      () => singleton?.shutdown(),
      "profile-before-change"
    );
    Services.obs.addObserver(
      () => singleton?.endPrivateSession(),
      "last-pb-context-exited"
    );
  }
  return singleton;
}
