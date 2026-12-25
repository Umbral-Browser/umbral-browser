/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import {
  installedRelease, parseRelease, compareVersions, createReleaseMonitor,
  RELEASE_PREF, RELEASES,
} from "../../src/zen/common/modules/UmbralRelease.sys.mjs";

const verified = {
  version: "1.26b", OS: "Linux", appBuildID: "20261217120850",
  sourceURL: "https://github.com/Martin08ABM/umbral-browser/commit/c4133dd83b66d375b00ac7c1023c29762c2db48c",
};
assert.equal(installedRelease(verified), "1.0.3");
for (const change of [{ version: "1.0.0" }, { version: "1.0.3" }, { OS: "WINNT" },
  { appBuildID: "20261218095116" }, { sourceURL: "" }, { version: "1.1.0-test" }]) {
  assert.equal(installedRelease({ ...verified, ...change }), null);
}
assert.equal(installedRelease({ version: "1.0.4", OS: "WINNT" }), "1.0.4");
assert.equal(compareVersions("1.0.10", "1.0.9"), 1);
assert.equal(compareVersions("1.1.1", "1.10.0"), -1);
assert.equal(compareVersions("1.12.3", "1.12.3"), 0);
for (const bad of [null, 1, [], "1.0.0-rc", "01.2.3", "v1.2.3", "1.2", "1.2.3.4", "1.2.3\n", "1.0.1234567890"]) {
  assert.equal(compareVersions(bad, "1.0.4"), null);
}
function release(version = "1.0.5") {
  return { tag_name: "v" + version, draft: false, prerelease: false, html_url: RELEASES + "/tag/v" + version };
}
for (const invalid of [null, {}, "bad", release("1.1.0-beta.1"), { ...release(), prerelease: true },
  { ...release(), draft: true }, { ...release(), draft: undefined },
  { ...release(), html_url: "https://example.com/v1.0.5" }, { ...release(), tag_name: "1.0.5" }]) {
  assert.equal(parseRelease(invalid), null);
}
const prefs = new Map();
let time = 1700000000000;
const scheduled = new Map();
let sequence = 0, requests = 0, notices = 0, offline = false, available = true;
let mock = async () => Response.json(release());
let lastSignal;
const options = {
  installed: "1.0.4",
  prefs: {
    getStringPref: (key, fallback) => prefs.get(key) ?? fallback,
    getBoolPref: (key, fallback) => prefs.get(key) ?? fallback,
    setStringPref: (key, value) => prefs.set(key, value),
  },
  timers: {
    setTimeout(run, delay) {
      scheduled.set(++sequence, { run, delay });
      return sequence;
    },
    clearTimeout(id) { scheduled.delete(id); },
  },
  available: () => available,
  now: () => time,
  offline: () => offline,
  fetchImpl(url, params) {
    requests++;
    assert.equal(url, "https://api.github.com/repos/Umbral-Browser/umbral-browser/releases/latest");
    assert.equal(params.method, "GET");
    assert.equal(params.redirect, "error");
    assert.equal(params.credentials, "omit");
    assert.equal(params.referrerPolicy, "no-referrer");
    assert.equal(params.body, undefined);
    lastSignal = params.signal;
    return mock(params.signal);
  },
  async notify(item) {
    assert.equal(item.url, RELEASES + "/tag/v" + item.version);
    notices++;
    return true;
  },
};
const monitor = createReleaseMonitor(options);
const manual = () => monitor.check({ manual: true });
monitor.schedule();
assert.equal(scheduled.size, 0);
assert.equal((await manual()).status, "disabled");
prefs.set(RELEASE_PREF, true);
assert.equal((await createReleaseMonitor({ ...options, installed: null }).check()).status, "unknown");
available = false;
assert.equal((await manual()).status, "unavailable");
available = true;
offline = true;
assert.equal((await manual()).status, "offline");
assert.equal(requests, 0);
monitor.stop();
offline = false;
monitor.schedule();
monitor.schedule();
assert.deepEqual([...scheduled.values()].map(item => item.delay), [45000]);
const checks = await Promise.all([manual(), manual(), monitor.check()]);
assert.ok(checks.every(result => result.status === "available"));
assert.equal(requests, 1);
assert.equal(notices, 1);
assert.equal((await monitor.check()).status, "deferred");
assert.equal(requests, 1);
assert.deepEqual([...scheduled.values()].map(item => item.delay), [86400000]);
time += 86400000;
await monitor.check();
assert.equal(requests, 2);
assert.equal(notices, 1);
monitor.stop();
const restarted = createReleaseMonitor(options);
assert.equal((await restarted.check()).status, "deferred");
restarted.stop();
for (const v of ["1.0.4", "0.99.99"]) {
  mock = async () => Response.json(release(v));
  assert.equal((await manual()).status, "current");
}
for (const make of [
  () => Response.json({ ...release(), prerelease: true }),
  () => Response.json({ ...release(), draft: true }),
  () => new Response("{"),
  () => new Response("too large".repeat(20000)),
  () => new Response("busy", { status: 503 }),
  () => { throw new Error("offline"); },
]) {
  mock = make;
  assert.equal((await manual()).status, "error");
  assert.equal((await monitor.check()).status, "deferred");
  assert.equal(notices, 1);
}
mock = async () => Response.json(release("1.0.12"));
assert.equal((await manual()).version, "1.0.12");
assert.equal(notices, 2);
mock = async () => Response.json(release("1.0.6"));
await manual();
assert.equal(notices, 2, "a rollback must not repeat a notification");
mock = signal => new Promise((resolve, reject) =>
  signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
const timeout = manual();
assert.equal(scheduled.size, 1);
const [task] = scheduled.values();
assert.equal(task.delay, 8000);
task.run();
assert.equal((await timeout).status, "error");
const cancelled = manual();
prefs.set(RELEASE_PREF, false);
monitor.stop();
assert.equal(lastSignal.aborted, true);
assert.equal((await cancelled).status, "cancelled");
assert.equal(scheduled.size, 0);
assert.equal(notices, 2);
console.log("PASS: release opt-in, legacy identity, stable tags, invalid replies, 24h, timeout, cancellation and concurrent windows");
