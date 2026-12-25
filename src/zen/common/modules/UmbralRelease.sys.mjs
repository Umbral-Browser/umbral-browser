/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

import { readBoundedJSON } from "./UmbralNetwork.sys.mjs";

// Update with the upstream integration recorded in docs/engine-source-bases.md.
// This identifies the source baseline, never the installed Umbral version.
export const ZEN_BASE = "1.26b";
export const RELEASE_PREF = "umbral.releases.enabled";
export const RELEASES =
  "https://github.com/Umbral-Browser/umbral-browser/releases";
const API =
  "https://api.github.com/repos/Umbral-Browser/umbral-browser/releases/latest";
const ATTEMPT = "umbral.releases.lastAttempt";
const NOTIFIED = "umbral.releases.lastNotified";
const DAY = 86400000;
const START_DELAY = 45000;
const NOTICE = "umbral-new-stable-release";
const VERSION = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/;

export function compareVersions(left, right) {
  if (
    typeof left !== "string" ||
    typeof right !== "string" ||
    !VERSION.test(left) ||
    !VERSION.test(right)
  ) {
    return null;
  }
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) {
      return Math.sign(a[i] - b[i]);
    }
  }
  return 0;
}

export function installedRelease({ version, appBuildID, OS, sourceURL }) {
  // The same old display versions were shipped under multiple tags. Only
  // accept an exact match for a verified public artifact. Never guess from
  // build dates, the profile, or the user's last run version.
  if (
    version === "1.26b" &&
    OS === "Linux" &&
    appBuildID === "20261217120850" &&
    /\/commit\/c4133dd83b66d375b00ac7c1023c29762c2db48c$/.test(sourceURL)
  ) {
    return "1.0.3";
  }
  const order = compareVersions(version, "1.0.4");
  return order !== null && order >= 0 ? version : null;
}

export function parseRelease(data) {
  const tag = data?.tag_name;
  if (
    data?.draft !== false ||
    data.prerelease !== false ||
    typeof tag !== "string" ||
    !tag.startsWith("v") ||
    !VERSION.test(tag.slice(1))
  ) {
    return null;
  }
  const url = RELEASES + "/tag/" + tag;
  if (data.html_url !== url) {
    return null;
  }
  return { version: tag.slice(1), url };
}

// One timer, request and notification decision per profile, shared by every
// browser window. The settings button may explicitly bypass the daily delay.
export function createReleaseMonitor({
  prefs,
  installed,
  fetchImpl,
  timers,
  available,
  offline,
  notify,
  now = Date.now,
}) {
  let timer = null;
  let controller = null;
  let pending = null;
  const enabled = () => prefs.getBoolPref(RELEASE_PREF, false);
  function remaining() {
    const last = Number(prefs.getStringPref(ATTEMPT, ""));
    const age = now() - last;
    return !Number.isSafeInteger(last) || last <= 0 || age < 0
      ? 0
      : Math.max(0, DAY - age);
  }
  function unschedule() {
    if (timer !== null) {
      timers.clearTimeout(timer);
    }
    timer = null;
  }
  function schedule(delay = START_DELAY) {
    if (!enabled() || !installed || !available() || timer !== null || pending) {
      return;
    }
    timer = timers.setTimeout(
      () => {
        timer = null;
        check().catch(() => {});
      },
      Math.max(delay, remaining())
    );
  }
  async function request(signal) {
    const response = await fetchImpl(API, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
    const release = parseRelease(await readBoundedJSON(response, 128 * 1024));
    if (!release) {
      return { status: "error" };
    }
    if (!enabled() || signal.aborted || !available()) {
      return { status: "cancelled" };
    }
    if (compareVersions(release.version, installed) !== 1) {
      return { status: "current" };
    }
    const previous = prefs.getStringPref(NOTIFIED, "");
    const order = compareVersions(release.version, previous);
    if (
      (order === null || order > 0) &&
      (await notify(release, signal)) &&
      enabled() &&
      !signal.aborted
    ) {
      prefs.setStringPref(NOTIFIED, release.version);
    }
    return { status: "available", ...release };
  }
  async function check({ manual = false } = {}) {
    if (!enabled()) {
      return { status: "disabled" };
    }
    if (!installed) {
      return { status: "unknown" };
    }
    if (!available()) {
      return { status: "unavailable" };
    }
    if (pending) {
      return pending;
    }
    if (!manual && remaining()) {
      schedule();
      return { status: "deferred" };
    }
    unschedule();
    if (offline()) {
      schedule(60 * 60 * 1000);
      return { status: "offline" };
    }
    // Count attempts, including an invalid or failed response, to prevent
    // repeated requests on restarts or when the service is unreachable.
    prefs.setStringPref(ATTEMPT, String(now()));
    const current = new AbortController();
    controller = current;
    const timeout = timers.setTimeout(() => current.abort(), 8000);
    pending = request(current.signal)
      .catch(() => ({ status: enabled() ? "error" : "cancelled" }))
      .finally(() => {
        timers.clearTimeout(timeout);
        pending = null;
        controller = null;
        schedule();
      });
    return pending;
  }
  return {
    schedule,
    check,
    stop() {
      unschedule();
      controller?.abort();
    },
  };
}

let monitor;
function normalWindow() {
  const { PrivateBrowsingUtils } = ChromeUtils.importESModule(
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs"
  );
  for (const win of Services.wm.getEnumerator("navigator:browser")) {
    if (
      !win.closed &&
      win.gBrowserInit?.delayedStartupFinished &&
      !win.document.documentElement.hasAttribute("zen-little-window") &&
      !win.document.getElementById("zen-welcome") &&
      !PrivateBrowsingUtils.isWindowPrivate(win)
    ) {
      return win;
    }
  }
  return null;
}

export async function showRelease(release, signal) {
  const win = normalWindow();
  if (!win || signal.aborted) {
    return false;
  }
  const [label, button] = await win.document.l10n.formatValues([
    { id: "umbral-release-notice", args: { version: release.version } },
    { id: "umbral-release-open" },
  ]);
  if (signal.aborted || win.closed || !label || !button) {
    return false;
  }
  const box = win.gNotificationBox;
  const previous = box.getNotificationWithValue(NOTICE);
  if (previous) {
    box.removeNotification(previous, true);
  }
  const notice = await box.appendNotification(
    NOTICE,
    {
      label,
      priority: box.PRIORITY_INFO_MEDIUM,
    },
    [
      {
        label: button,
        callback() {
          win.openTrustedLinkIn(release.url, "tab");
        },
      },
    ]
  );
  if (signal.aborted || win.closed) {
    if (!win.closed && notice) {
      box.removeNotification(notice, true);
    }
    return false;
  }
  return !!notice;
}

export function releaseMonitor() {
  if (monitor) {
    return monitor;
  }
  monitor = createReleaseMonitor({
    prefs: Services.prefs,
    installed: installedRelease(Services.appinfo),
    fetchImpl: (...args) => fetch(...args),
    timers: ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs"),
    available: () => !!normalWindow(),
    offline: () => Services.io.offline,
    notify: showRelease,
  });
  const changed = () => {
    if (Services.prefs.getBoolPref(RELEASE_PREF, false)) {
      monitor.schedule();
      return;
    }
    monitor.stop();
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      if (!win.gBrowserInit?.delayedStartupFinished) {
        continue;
      }
      const notice = win.gNotificationBox?.getNotificationWithValue(NOTICE);
      if (notice) {
        win.gNotificationBox.removeNotification(notice, true);
      }
    }
  };
  Services.prefs.addObserver(RELEASE_PREF, changed);
  Services.obs.addObserver(() => {
    Services.prefs.removeObserver(RELEASE_PREF, changed);
    monitor.stop();
  }, "quit-application-granted");
  return monitor;
}
