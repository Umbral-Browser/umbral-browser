/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { UmbralAIHistoryCore } from "../../src/zen/common/modules/UmbralAIHistoryCore.sys.mjs";

const source = await readFile(
  new URL(
    "../../src/zen/common/modules/UmbralLocalAISidebar.sys.mjs",
    import.meta.url,
  ),
  "utf8",
);
const elements = new Map();
class Element {
  constructor() {
    this.value = "";
    this.children = [];
    this.listeners = {};
  }
  set id(value) {
    this._id = value;
    elements.set(value, this);
  }
  get id() {
    return this._id;
  }
  addEventListener(type, handler) {
    this.listeners[type] = handler;
  }
  setAttribute() {}
  removeAttribute() {}
  replaceChildren() {
    this.children = [];
  }
  appendChild(child) {
    this.children.push(child);
  }
  insertBefore(child) {
    this.children.push(child);
  }
  focus() {}
}
const element = (id) => {
  if (!elements.has(id)) {
    const node = new Element();
    node.id = id;
  }
  return elements.get(id);
};
let resolveReply, requestSignal;
const deferred = new Promise((resolve) => {
  resolveReply = resolve;
});
let ids = 0;
const store = new UmbralAIHistoryCore({ newId: () => String(++ids) });
const manager = { private: () => store };
const window = {
  MozXULElement: { insertFTLIfNeeded() {} },
  addEventListener() {},
  requestAnimationFrame() {},
};
const document = {
  readyState: "complete",
  getElementById: element,
  createElement: () => new Element(),
  createElementNS: () => new Element(),
  addEventListener() {},
  removeEventListener() {},
  l10n: { translateFragment: async () => {} },
};
const Services = {
  prefs: { getBoolPref: () => true, addObserver() {}, removeObserver() {} },
};
const ChromeUtils = {
  importESModule: (url) => {
    if (url.includes("PrivateBrowsingUtils"))
      return { PrivateBrowsingUtils: { isWindowPrivate: () => true } };
    if (url.includes("HistoryService"))
      return { historyManager: () => manager };
    return {
      hasLocalAIConfiguration: () => true,
      requestCompletion: (_text, { signal }) => {
        requestSignal = signal;
        return deferred;
      },
    };
  },
};
runInNewContext(source, {
  window,
  document,
  Services,
  ChromeUtils,
  AbortController,
  console,
});
element("umbral-ai-sidebar-prompt").value = "private test message";
const pending = element("umbral-ai-sidebar-form").listeners.submit({
  preventDefault() {},
});
for (let i = 0; i < 100 && !requestSignal; i++)
  await new Promise((resolve) => setImmediate(resolve));
assert.ok(requestSignal, "request did not start");
assert.equal(window.gUmbralLocalAISidebar.conversation.length, 1);
await element("umbral-ai-sidebar-clear").listeners.command();
assert.equal(requestSignal.aborted, true);
resolveReply("late reply despite abort");
await pending;
assert.equal(
  (await store.snapshot()).length,
  0,
  "late reply restored deleted history",
);
assert.equal(window.gUmbralLocalAISidebar.conversation.length, 0);
console.log(
  "PASS: a late response cannot restore deleted conversation history",
);
