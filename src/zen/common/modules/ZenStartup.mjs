// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

import checkForZenUpdates, {
  createWindowUpdateAnimation,
  playWindowSweepAnimation,
} from "chrome://browser/content/ZenUpdates.mjs";

/**
 * Drives the parts of Zen's per-window startup that have to happen in a fixed
 * order relative to Firefox's own startup.
 */
class ZenStartup {
  #watermarkIgnoreElements = ["zen-toast-container", "zen-browser-background"];
  #hasInitializedLayout = false;
  #observingDelayedStartup = false;
  #initialized = Promise.withResolvers();

  isReady = false;

  /**
   * Resolves once the window has been laid out, the session restored and
   * every startup-ordered Zen feature initialized.
   */
  get promiseInitialized() {
    return this.#initialized.promise;
  }

  init() {
    this.openWatermark();
    this.#zenInitBrowserLayout();
  }

  get #shouldUseWatermark() {
    return (
      Services.prefs.getBoolPref("zen.watermark.enabled", false) &&
      gZenWorkspaces.shouldHaveWorkspaces &&
      !gZenVerticalTabsManager.hidesTabsToolbar
    );
  }

  #zenInitBrowserLayout() {
    if (this.#hasInitializedLayout) {
      return;
    }
    this.#hasInitializedLayout = true;
    try {
      const kNavbarItems = ["nav-bar", "PersonalToolbar"];
      const kNewContainerId = "zen-appcontent-navbar-container";
      let newContainer = document.getElementById(kNewContainerId);
      for (let id of kNavbarItems) {
        const node = document.getElementById(id);
        if (!node) {
          console.error("Could not find node with id: " + id);
          continue;
        }
        newContainer.appendChild(node);
      }
      // Fix notification deck
      const deckTemplate =
        document.getElementById("tab-notification-deck-template") ||
        document.getElementById("tab-notification-deck");

      // overlap and interaction issues with vertical tabs
      document.getElementById("browser").prepend(deckTemplate);

      // global notifications (e.g. captive portal) live in this toolbar, keep it
      // out of the sidebar so compact mode doesn't hide them along with it
      document
        .getElementById("browser")
        .prepend(document.getElementById("notifications-toolbar"));

      gZenWorkspaces.init().then(() => {
        gZenUIManager.init();
        this.#checkForWelcomePage();
      });
    } catch (e) {
      console.error("ZenStartup: Error initializing browser layout", e);
    }
    if (gBrowserInit.delayedStartupFinished) {
      this.delayedStartupFinished();
    } else {
      Services.obs.addObserver(this, "browser-delayed-startup-finished");
      this.#observingDelayedStartup = true;
      window.addEventListener(
        "unload",
        () => this.#stopObservingDelayedStartup(),
        { once: true }
      );
    }
  }

  #stopObservingDelayedStartup() {
    if (!this.#observingDelayedStartup) {
      return;
    }
    this.#observingDelayedStartup = false;
    Services.obs.removeObserver(this, "browser-delayed-startup-finished");
  }

  observe(aSubject, aTopic) {
    // This nsIObserver method allows us to defer initialization until after
    // this window has finished painting and starting up.
    if (aTopic == "browser-delayed-startup-finished" && aSubject == window) {
      this.#stopObservingDelayedStartup();
      this.delayedStartupFinished();
    }
  }

  delayedStartupFinished() {
    gZenWorkspaces.promiseInitialized.then(async () => {
      await delayedStartupPromise;
      await SessionStore.promiseAllWindowsRestored;
      gZenCompactModeManager.init();
      // Fix for https://github.com/zen-browser/desktop/issues/7605, specially in compact mode
      if (gURLBar.hasAttribute("breakout-extend")) {
        gURLBar.focus();
      }
      // A bit of a hack to make sure the tabs toolbar is updated.
      // Just in case we didn't get the right size.
      gZenUIManager.updateTabsToolbar();
      this.closeWatermark();
      document
        .getElementById("tabbrowser-arrowscrollbox")
        .setAttribute("orient", "vertical");
      this.isReady = true;
      this.#initialized.resolve();
      this.scheduleUmbralCheck();
      this.scheduleHistoryRetention();

      gZenWorkspaces._invalidateBookmarkContainers().catch(console.error);
    });
  }

  scheduleHistoryRetention() {
    // A user-selected expiry still applies when the sidebar stays closed.
    // Avoid loading the assistant, its provider, or any private-window state.
    const expires = () =>
      Services.prefs.getStringPref("umbral.ai.history.mode", "session") ===
      "days";
    if (!expires() || PrivateBrowsingUtils.isWindowPrivate(window)) {
      return;
    }
    window.requestIdleCallback(
      () => {
        if (window.closed || !expires()) {
          return;
        }
        ChromeUtils.importESModule(
          "chrome://browser/content/UmbralAIHistoryService.sys.mjs"
        )
          .historyManager()
          .normal()
          .catch(error => {
            // Leave damaged/interrupted files for the explicit recovery UI.
            console.warn(
              "Umbral could not check local chat retention",
              error.name
            );
          });
      },
      { timeout: 15000 }
    );
  }

  scheduleUmbralCheck() {
    if (
      !Services.prefs.getBoolPref("umbral.releases.enabled", false) ||
      BrowserHandler.kiosk ||
      PrivateBrowsingUtils.isWindowPrivate(window)
    ) {
      return;
    }
    window.requestIdleCallback(() => {
      if (
        window.closed ||
        document.getElementById("zen-welcome") ||
        !Services.prefs.getBoolPref("umbral.releases.enabled", false)
      ) {
        return;
      }
      ChromeUtils.importESModule(
        "chrome://browser/content/UmbralRelease.sys.mjs"
      )
        .releaseMonitor()
        .schedule();
    });
  }

  openWatermark() {
    if (!this.#shouldUseWatermark) {
      document.documentElement.removeAttribute("zen-before-loaded");
      return;
    }
    for (let elem of document.querySelectorAll(
      `#browser > *:not(${this.#watermarkIgnoreElements.map(id => "#" + id).join(", ")}), #urlbar`
    )) {
      elem.style.opacity = 0;
    }
  }

  closeWatermark() {
    document.documentElement.removeAttribute("zen-before-loaded");
    if (this.#shouldUseWatermark) {
      let elementsToIgnore = this.#watermarkIgnoreElements
        .map(id => "#" + id)
        .join(", ");
      gZenUIManager.motion
        .animate(
          "#browser > *:not(" +
            elementsToIgnore +
            "), #urlbar, #tabbrowser-tabbox > *",
          {
            opacity: [0, 1],
          },
          {
            duration: 0.1,
          }
        )
        .then(() => {
          for (let elem of document.querySelectorAll(
            "#browser > *, #urlbar, #tabbrowser-tabbox > *"
          )) {
            elem.style.removeProperty("opacity");
          }
        });
    }
    window.requestAnimationFrame(() => {
      window.dispatchEvent(new window.Event("resize")); // To recalculate the layout
    });
  }

  #checkForWelcomePage() {
    const kWelcomeScreenSeenPref = "zen.welcome-screen.seen";
    const kWelcomeScreenAlwaysShowPref = "zen.welcome-screen.always-show";
    if (Services.env.get("MOZ_HEADLESS")) {
      Services.prefs.setBoolPref(kWelcomeScreenSeenPref, true);
      return;
    }
    // The welcome wizard resizes and locks the window, which breaks the fullscreen
    // kiosk window. Firefox's ASRouter stays off in kiosk mode too (gh-15976).
    if (BrowserHandler.kiosk) {
      return;
    }
    if (
      !Services.prefs.getBoolPref(kWelcomeScreenSeenPref, false) ||
      Services.prefs.getBoolPref(kWelcomeScreenAlwaysShowPref, false)
    ) {
      Services.prefs.setBoolPref(kWelcomeScreenSeenPref, true);
      Services.prefs.setStringPref(
        "zen.updates.last-build-id",
        Services.appinfo.appBuildID
      );
      Services.prefs.setStringPref(
        "zen.updates.last-version",
        Services.appinfo.version
      );
      Services.scriptloader.loadSubScript(
        "chrome://browser/content/zen-components/ZenWelcome.mjs",
        window
      );
    } else {
      this.#createUpdateAnimation();
    }
  }

  async #createUpdateAnimation() {
    checkForZenUpdates();
    return await createWindowUpdateAnimation();
  }

  /**
   * Entry point for privileged modules (e.g. the sync applier) to play the
   * update sweep animation in this window.
   */
  playWindowSweepAnimation() {
    return playWindowSweepAnimation();
  }
}

window.gZenStartup = new ZenStartup();

window.addEventListener(
  "MozBeforeInitialXULLayout",
  () => {
    gZenStartup.init();
  },
  { once: true }
);
