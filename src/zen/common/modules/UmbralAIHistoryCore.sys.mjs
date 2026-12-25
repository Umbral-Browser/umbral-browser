/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export const MAX_CONVERSATIONS = 10000;
export const MAX_MESSAGES = 10000;

function limitError() {
  return Object.assign(new RangeError("History capacity reached"), {
    name: "UmbralHistoryLimitError",
  });
}

function validMessage(message) {
  return (
    !!message &&
    ["user", "assistant"].includes(message.role) &&
    typeof message.content === "string" &&
    message.content.length <= 12000
  );
}

function copyMessage(message) {
  if (!validMessage(message)) {
    throw new Error("Invalid conversation message");
  }
  return { role: message.role, content: message.content };
}

export function checkHistoryCapacity(records) {
  if (records.size > MAX_CONVERSATIONS) {
    throw limitError();
  }
  for (const record of records.values()) {
    if (record.messages.length > MAX_MESSAGES) {
      throw limitError();
    }
  }
}

// Records are immutable once published. Only the changed conversation needs
// copying in a transaction. Consumers always receive detached views.
export class UmbralAIHistoryCore {
  constructor({ persistence = null, now = Date.now, newId }) {
    this.persistence = persistence;
    this.now = now;
    this.newId = newId;
    this.records = new Map();
    this.queue = Promise.resolve();
    this.listeners = new Set();
    this.initialized = !persistence;
    this.loading = false;
    this.recoveryOnly = false;
    this.generation = 0;
  }

  async load({ allowRecovery = false } = {}) {
    if (this.initialized || this.loading) {
      throw new Error("History already initialized or loading");
    }
    this.loading = true;
    try {
      const records = await this.persistence.load();
      if (!Array.isArray(records)) {
        throw new Error("Invalid history data");
      }
      const next = new Map();
      for (const record of records) {
        if (
          !record ||
          typeof record.id !== "string" ||
          !record.id ||
          next.has(record.id) ||
          !Number.isFinite(record.updated) ||
          !Number.isSafeInteger(record.revision) ||
          record.revision < 0 ||
          !Array.isArray(record.messages) ||
          !record.messages.every(validMessage)
        ) {
          throw new Error("Invalid history record");
        }
        next.set(record.id, structuredClone(record));
      }
      try {
        checkHistoryCapacity(next);
      } catch (error) {
        // A previous build could write data it later refused to open. Keep
        // valid messages accessible, without truncating or rewriting the file.
        if (!allowRecovery || error.name !== "UmbralHistoryLimitError") {
          throw error;
        }
        this.recoveryOnly = true;
      }
      this.records = next;
      this.initialized = true;
    } finally {
      this.loading = false;
    }
  }

  exclusive(operation) {
    const result = this.queue.then(async () => {
      if (!this.initialized) {
        throw new Error("History not initialized");
      }
      return operation();
    });
    this.queue = result.catch(() => {});
    return result;
  }

  publish(records) {
    this.records = records;
    this.recoveryOnly = false;
    this.generation++;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
    }
  }

  async #commit(records) {
    checkHistoryCapacity(records);
    if (this.persistence) {
      await this.persistence.save([...records.values()]);
    }
    this.publish(records);
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async snapshot() {
    await this.queue;
    if (!this.initialized) {
      throw new Error("History not initialized");
    }
    return structuredClone([...this.records.values()]);
  }

  async view(activeId) {
    await this.queue;
    if (!this.initialized) {
      throw new Error("History not initialized");
    }
    const summaries = Array.from(this.records.values(), record => ({
      id: record.id,
      updated: record.updated,
      title: record.messages.find(m => m.role === "user")?.content.slice(0, 60),
    }));
    let recovery = null;
    if (this.recoveryOnly) {
      // A legacy file can exceed both limits by more than one. Only expose
      // the IDs that a repair must include, never the other chats' messages.
      const required = [];
      for (const record of this.records.values()) {
        if (record.messages.length > MAX_MESSAGES) {
          required.push(record.id);
        }
      }
      recovery = {
        required,
        minimum: Math.max(
          required.length,
          this.records.size - MAX_CONVERSATIONS
        ),
      };
    }
    return {
      generation: this.generation,
      recovery,
      summaries: summaries.sort((a, b) => b.updated - a.updated),
      active: structuredClone(this.records.get(activeId)),
      recoveryOnly: this.recoveryOnly,
    };
  }

  create(firstMessage = null) {
    return this.exclusive(async () => {
      if (this.recoveryOnly || this.records.size >= MAX_CONVERSATIONS) {
        throw limitError();
      }
      const id = this.newId();
      if (typeof id !== "string" || !id || this.records.has(id)) {
        throw new Error("Invalid or duplicate conversation ID");
      }
      const messages = firstMessage === null ? [] : [copyMessage(firstMessage)];
      const next = new Map(this.records);
      next.set(id, {
        id,
        updated: this.now(),
        messages,
        revision: messages.length,
      });
      await this.#commit(next);
      return id;
    });
  }

  append(id, expectedRevision, message, { reserveReply = false } = {}) {
    return this.exclusive(async () => {
      const record = this.records.get(id);
      if (!record || record.revision !== expectedRevision) {
        return false;
      }
      if (
        this.recoveryOnly ||
        record.messages.length + (reserveReply ? 2 : 1) > MAX_MESSAGES ||
        record.revision >= Number.MAX_SAFE_INTEGER
      ) {
        throw limitError();
      }
      const next = new Map(this.records);
      next.set(id, {
        ...record,
        messages: [...record.messages, copyMessage(message)],
        updated: this.now(),
        revision: record.revision + 1,
      });
      await this.#commit(next);
      return true;
    });
  }

  removeForRecovery(ids, generation) {
    // Capture the exact selection the user confirmed before entering the
    // queue. A concurrent repair in another window invalidates this one.
    const selected = new Set(ids);
    return this.exclusive(async () => {
      if (
        !this.recoveryOnly ||
        this.generation !== generation ||
        !selected.size
      ) {
        return false;
      }
      const next = new Map(this.records);
      for (const id of selected) {
        if (!next.delete(id)) {
          return false;
        }
      }
      // Validate both limits and save once. No intermediate oversized file.
      await this.#commit(next);
      return true;
    });
  }

  remove(id) {
    return this.exclusive(async () => {
      if (!this.records.has(id)) {
        return false;
      }
      const next = new Map(this.records);
      next.delete(id);
      await this.#commit(next);
      return true;
    });
  }

  clear(expectedGeneration = null) {
    return this.exclusive(async () => {
      if (
        !this.records.size ||
        (expectedGeneration !== null && expectedGeneration !== this.generation)
      ) {
        return false;
      }
      await this.#commit(new Map());
      return true;
    });
  }

  expireBefore(cutoff) {
    return this.exclusive(async () => {
      // The service supplies a function to read the *committed* policy after
      // any changes queued ahead of this operation, never a stale deadline.
      const threshold = typeof cutoff === "function" ? cutoff() : cutoff;
      if (threshold === null || this.recoveryOnly) {
        return 0;
      }
      if (!Number.isFinite(threshold)) {
        throw new Error("Invalid expiry cutoff");
      }
      let next;
      for (const [id, record] of this.records) {
        if (record.updated < threshold) {
          next ??= new Map(this.records);
          next.delete(id);
        }
      }
      if (!next) {
        return 0;
      }
      const removed = this.records.size - next.size;
      await this.#commit(next);
      return removed;
    });
  }
}
