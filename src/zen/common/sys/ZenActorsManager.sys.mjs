// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
// Utility to register JSWindowActors

import { ActorManagerParent } from "resource://gre/modules/ActorManagerParent.sys.mjs";

/**
 * Fission-compatible JSProcess implementations.
 * Each actor options object takes the form of a ProcessActorOptions dictionary.
 * Detailed documentation of these options is in dom/docs/ipc/jsactors.rst,
 * available at https://firefox-source-docs.mozilla.org/dom/ipc/jsactors.html
 */
let JSPROCESSACTORS = {};

/**
 * Fission-compatible JSWindowActor implementations.
 * Detailed documentation of these options is in dom/docs/ipc/jsactors.rst,
 * available at https://firefox-source-docs.mozilla.org/dom/ipc/jsactors.html
 */
let JSWINDOWACTORS = {
  ZenModsMarketplace: {
    parent: {
      esModuleURI: "resource:///actors/ZenModsMarketplaceParent.sys.mjs",
    },
    child: {
      esModuleURI: "resource:///actors/ZenModsMarketplaceChild.sys.mjs",
      events: {
        DOMContentLoaded: {},
      },
    },
    safeForUntrustedWebProcess: true,
    matches: [
      ...Services.prefs.getStringPref("zen.injections.match-urls").split(","),
      "about:preferences",
    ],
  },
  UmbralCosmetic: {
    child: {
      esModuleURI: "resource:///actors/UmbralCosmeticChild.sys.mjs",
      events: { pageshow: {}, pagehide: {} },
    },
    messageManagerGroups: ["browsers"],
    remoteTypes: ["web"],
    safeForUntrustedWebProcess: true,
    onAddActor(register, unregister) {
      // No actor, events or DOM observers on sites outside the exact opt-in
      // list. A newly added host takes effect on its next page load.
      if (Services.appinfo.inSafeMode) {
        return;
      }
      const pref = "umbral.cosmetic.hosts";
      const update = () => {
        unregister();
        const hosts = Services.prefs.getStringPref(pref, "");
        if (!hosts || hosts === "[]") {
          return;
        }
        const { readSites } = ChromeUtils.importESModule(
          "chrome://browser/content/UmbralSiteRules.sys.mjs"
        );
        this.matches = readSites().flatMap(host => [
          "https://" + host + "/*",
          "http://" + host + "/*",
        ]);
        if (this.matches.length) {
          register();
        }
      };
      Services.prefs.addObserver(pref, update);
      update();
    },
  },
  ZenContentHandler: {
    parent: {
      esModuleURI: "resource:///actors/ZenContentHandlerParent.sys.mjs",
    },
    child: {
      esModuleURI: "resource:///actors/ZenContentHandlerChild.sys.mjs",
      events: {
        mousedown: {
          capture: true,
        },
        keydown: {
          capture: true,
        },
        click: {
          capture: true,
        },
      },
    },
    remoteTypes: ["web", "file"],
    safeForUntrustedWebProcess: true,
  },
  ZenBrowserToolbar: {
    parent: {
      esModuleURI: "resource:///actors/ZenBrowserToolbarParent.sys.mjs",
    },
    child: {
      esModuleURI: "resource:///actors/ZenBrowserToolbarChild.sys.mjs",
      events: {
        DOMContentLoaded: {},
      },
    },
    messageManagerGroups: ["browsers"],
    safeForUntrustedWebProcess: true,
  },
  ZenWindowDrag: {
    parent: {
      esModuleURI: "resource:///actors/ZenWindowDragParent.sys.mjs",
    },
    child: {
      esModuleURI: "resource:///actors/ZenWindowDragChild.sys.mjs",
      events: {
        mousedown: {
          mozSystemGroup: true,
        },
      },
    },
    messageManagerGroups: ["browsers"],
    remoteTypes: ["web", "file"],
    safeForUntrustedWebProcess: true,
    enablePreference: "zen.view.drag-window-from-content",
  },
};

if (!Services.appinfo.inSafeMode) {
  JSWINDOWACTORS.ZenBoosts = {
    parent: {
      esModuleURI: "resource:///actors/ZenBoostsParent.sys.mjs",
    },
    child: {
      esModuleURI: "resource:///actors/ZenBoostsChild.sys.mjs",
    },
    safeForUntrustedWebProcess: true,
    remoteTypes: ["web", "file"],
    enablePreference: "zen.boosts.enabled",
  };
}

export let gZenActorsManager = {
  init() {
    ActorManagerParent.addJSProcessActors(JSPROCESSACTORS);
    ActorManagerParent.addJSWindowActors(JSWINDOWACTORS);
  },
};
