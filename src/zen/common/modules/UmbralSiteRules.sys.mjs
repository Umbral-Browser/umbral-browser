/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

export const SITES_PREF = "umbral.cosmetic.hosts";
export const MAX_SITES = 50;

export function hostname(input) {
  if (typeof input !== "string") {
    return null;
  }
  const text = input.trim();
  if (!text || text.length > 300 || /[\s?#*@%\\]/u.test(text)) {
    return null;
  }
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : "https://" + text);
    if (
      url.pathname !== "/" ||
      url.username ||
      url.password ||
      url.port ||
      url.hostname.length > 253 ||
      !url.hostname
        .split(".")
        .every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
    ) {
      return null;
    }
    return url.hostname;
  } catch {
    return null;
  }
}

export function readSites() {
  try {
    const items = JSON.parse(
      Services.prefs.getStringPref(SITES_PREF, "") || "[]"
    );
    if (!Array.isArray(items) || items.length > MAX_SITES) {
      return [];
    }
    return [
      ...new Set(items.filter(item => item && item === hostname(item))),
    ].sort();
  } catch {
    return [];
  }
}
