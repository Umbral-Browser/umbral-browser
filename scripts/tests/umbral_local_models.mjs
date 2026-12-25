/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { hostname, readSites, MAX_SITES } from "../../src/zen/common/modules/UmbralSiteRules.sys.mjs";

// Exercise the production module in Node with only the platform timer import
// redirected. The browser test separately calls the real Gecko implementation.
const modules = new URL("../../src/zen/common/modules/", import.meta.url);
const code = (await readFile(new URL("UmbralLocalAI.sys.mjs", modules), "utf8"))
  .replace("resource://gre/modules/Timer.sys.mjs", "node:timers")
  .replace("./UmbralNetwork.sys.mjs", new URL("UmbralNetwork.sys.mjs", modules).href);
const { getLocalEndpoint, listOllamaModels } =
  await import("data:text/javascript;charset=utf-8," + encodeURIComponent(code));

for (const input of ["https://example.org", "http://localhost:11434/v1?key=v",
  "file:///tmp", "http://a@127.0.0.1", "http://127.0.0.1/#", "http://localhost.evil.invalid"]) {
  assert.equal(getLocalEndpoint(input), null);
}
assert.equal(getLocalEndpoint("http://[::1]:11434/v1/").href, "http://[::1]:11434/v1");
assert.equal(getLocalEndpoint("http://localhost:11434/v1///").href, "http://localhost:11434/v1");

const original = globalThis.fetch;
let payload, requests = 0;
globalThis.fetch = async (url, opts) => {
  requests++;
  assert.equal(url, "http://127.0.0.1:11434/api/tags");
  assert.equal(opts.method, "GET");
  assert.equal(opts.credentials, "omit");
  assert.equal(opts.redirect, "error");
  assert.equal(opts.referrerPolicy, "no-referrer");
  assert.equal(opts.body, undefined);
  assert.equal(opts.headers, undefined);
  return payload();
};
try {
  payload = () => Response.json({ models: [
    { name: "b:2" }, { name: "a" }, { name: "a" }, { name: "remote:cloud" },
    { name: "b-cloud" }, { name: "hidden", remote_host: "remote" },
    { model: "owner/name:latest" }, { name: "x".repeat(81) }, { name: "<input>" }, null,
  ] });
  assert.deepEqual(await listOllamaModels(), ["a", "b:2", "owner/name:latest"]);
  payload = () => Response.json({ models: [] });
  assert.deepEqual(await listOllamaModels(), []);
  payload = () => Response.json({ models: Array.from({ length: 102 }, (_, i) => ({ name: "m" + i })) });
  assert.equal((await listOllamaModels()).length, 100);
  for (const invalid of [() => new Response("{"), () => Response.json({ models: null }),
    () => new Response(" ".repeat(512 * 1024 + 1)), () => new Response("", { status: 503 }),
    () => { throw new Error("offline"); }]) {
    payload = invalid;
    await assert.rejects(listOllamaModels());
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(listOllamaModels({ signal: controller.signal }), { name: "AbortError" });
  assert.equal(requests, 8);
} finally {
  globalThis.fetch = original;
}

for (const bad of ["*.domain.test", "*", "javascript:void(0)", "http://a@b", "abc.test/p",
  "https://abc.test/?q", "host:3000", "https://abc.test#test", "foo..bar", "a-"]) {
  assert.equal(hostname(bad), null, bad);
}
assert.equal(hostname(" https://EXAMPLE.org/ "), "example.org");
assert.equal(hostname("sub.example.org"), "sub.example.org");
let input;
globalThis.Services = { prefs: { getStringPref: () => input } };
input = JSON.stringify(["good.test", "*", "good.test", "https://wrong.test", null]);
assert.deepEqual(readSites(), ["good.test"]);
for (const bad of ["{", "true", JSON.stringify(Array(MAX_SITES + 1).fill("a.test"))]) {
  input = bad;
  assert.deepEqual(readSites(), []);
}
delete globalThis.Services;
console.log("PASS: explicit Ollama request, bounded responses, loopback-only configuration and exact site names");
