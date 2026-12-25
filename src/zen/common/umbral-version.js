/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The loaded build is authoritative, even with an old or edited ?v= link.
const { ZEN_BASE } = ChromeUtils.importESModule(
  "chrome://browser/content/UmbralRelease.sys.mjs"
);
document.l10n.setAttributes(
  document.getElementById("version"),
  "umbral-version-number",
  {
    version: Services.appinfo.version,
  }
);
document.l10n.setAttributes(
  document.getElementById("engines"),
  "umbral-about-engines",
  {
    firefoxVersion: Services.appinfo.platformVersion,
    zenVersion: ZEN_BASE,
  }
);
