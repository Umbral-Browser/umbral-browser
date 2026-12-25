/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const AUTOHIDE_PREF = "umbral.urlbar.autohide";
const HIDE_DELAY_MS = 180;
const { CustomizableUI: gCustomizableUI } = ChromeUtils.importESModule(
  "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
);

/**
 * Shows the real address bar and bookmarks toolbar over the content area.
 * Zen compact mode keeps its own toolbar hide when that mode is set to hide
 * the toolbar outside the single-toolbar layout.
 */
class UmbralBrowserChrome {
  #hideTimer = 0;
  #draggingBookmarks = false;
  #wired = false;
  #locationListener = false;
  #chromePopupOpen = false;
  #customizableUIListener = null;
  #navBarOrigin = null;

  init() {
    const wrapper = document.getElementById("zen-appcontent-navbar-wrapper");
    if (!wrapper) {
      return;
    }
    if (this.#wired) {
      this.place();
      return;
    }
    this.#wired = true;
    // Migrate existing profiles once; later user choices remain untouched.
    if (
      !Services.prefs.getBoolPref("umbral.bookmarks.newtab-migrated", false)
    ) {
      Services.prefs.setStringPref(
        "browser.toolbars.bookmarks.visibility",
        "newtab"
      );
      Services.prefs.setBoolPref("umbral.bookmarks.newtab-migrated", true);
    }
    if (!document.getElementById("umbral-chrome-hotspot")) {
      const hotspot = document.createElement("div");
      hotspot.id = "umbral-chrome-hotspot";
      wrapper.prepend(hotspot);
    }

    const bookmarks = document.getElementById("PersonalToolbar");
    wrapper.addEventListener("mouseenter", () => this.#open());
    wrapper.addEventListener("mouseleave", () => this.#scheduleHide());
    wrapper.addEventListener("focusin", () => this.#open());
    wrapper.addEventListener("focusout", () => this.#scheduleHide());
    bookmarks?.addEventListener("dragstart", () => {
      this.#draggingBookmarks = true;
      this.#open();
    });
    bookmarks?.addEventListener("dragend", () => {
      this.#draggingBookmarks = false;
      this.#scheduleHide();
    });
    const popupBelongsToChrome = event => {
      const popup = event.target;
      const anchor = popup.anchorNode || popup.triggerNode;
      return (
        popup.id === "customizationui-widget-panel" ||
        (!!anchor && wrapper.contains(anchor))
      );
    };
    document.addEventListener(
      "popupshown",
      event => {
        if (popupBelongsToChrome(event)) {
          this.#chromePopupOpen = true;
          this.#open();
        }
      },
      true
    );
    document.addEventListener(
      "popuphidden",
      event => {
        if (!popupBelongsToChrome(event) && !this.#chromePopupOpen) {
          return;
        }
        this.#chromePopupOpen = !!wrapper.querySelector(
          ":is(menupopup, panel)[open]"
        );
        if (!this.#chromePopupOpen) {
          this.#scheduleHide();
        }
      },
      true
    );

    window.addEventListener("TabSelect", () => this.#syncPage());
    document.getElementById("urlbar")?.addEventListener("toggle", event => {
      if (event.newState === "open") {
        this.#open();
        return;
      }
      this.#scheduleHide();
    });
    this.#watchLocations();

    window.addEventListener(
      "keydown",
      event => {
        if (
          event.key.toLowerCase() === "l" &&
          event.ctrlKey &&
          !event.altKey &&
          !event.shiftKey &&
          !event.metaKey
        ) {
          this.#open();
        }
      },
      true
    );

    this.#installControls();
    this.#installBookmarkImportDismissal();
    this.#customizableUIListener = {
      onWidgetAfterCreation: widgetId => {
        if (widgetId?.endsWith("-browser-action")) {
          window.setTimeout(() => this.place(), 0);
        }
      },
      onWidgetAfterDOMChange: node => {
        if (node?.hasAttribute("data-extensionid")) {
          this.place();
        }
      },
      onAreaNodeRegistered: area => {
        if (area === "nav-bar") {
          this.place();
        }
      },
    };
    gCustomizableUI.addListener(this.#customizableUIListener);
    this.place();
    // CustomizableUI already notifies us when an extension adds or moves an
    // action. Only recheck the initial layout if startup is still in progress.
    if (!window.gBrowserInit?.delayedStartupFinished) {
      window.delayedStartupPromise.then(() => {
        if (!window.closed) {
          this.place();
        }
      });
    }
    this.#syncPage();

    const modeObserver = new MutationObserver(() => this.place());
    modeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["zen-compact-mode", "zen-single-toolbar"],
    });
    Services.prefs.addObserver(AUTOHIDE_PREF, this);
    Services.prefs.addObserver("zen.view.compact.hide-toolbar", this);
    window.addEventListener(
      "unload",
      () => {
        modeObserver.disconnect();
        if (this.#customizableUIListener) {
          gCustomizableUI.removeListener(this.#customizableUIListener);
        }
        Services.prefs.removeObserver(AUTOHIDE_PREF, this);
        Services.prefs.removeObserver("zen.view.compact.hide-toolbar", this);
        window.clearTimeout(this.#hideTimer);
      },
      { once: true }
    );
  }

  /**
   * The welcome wizard hides the toolbox while Firefox computes overflow.
   * Recompute it only after that wizard actually restored the window.
   */
  onWelcomeFinished() {
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        if (window.closed) {
          return;
        }
        // The welcome completion animation restores the toolbox and window
        // geometry at the same time. Give those styles a moment to settle.
        window.setTimeout(() => {
          if (window.closed) {
            return;
          }
          window.dispatchEvent(new Event("resize"));
          window.setTimeout(() => this.place(), 350);
        }, 350);
      })
    );
  }

  observe() {
    this.place();
  }

  restoreNavBarForCustomization() {
    const nav = document.getElementById("nav-bar");
    const toolbox = document.getElementById("navigator-toolbox");
    if (!nav || !toolbox || nav.parentElement === toolbox) {
      return;
    }
    this.#navBarOrigin = {
      parent: nav.parentElement,
      nextSibling: nav.nextSibling,
    };
    const bookmarks = document.getElementById("PersonalToolbar");
    toolbox.insertBefore(
      nav,
      bookmarks?.parentElement === toolbox ? bookmarks : null
    );
    this.#syncMode();
  }

  returnNavBarAfterCustomization() {
    const nav = document.getElementById("nav-bar");
    const { parent: originalParent, nextSibling } = this.#navBarOrigin || {};
    if (
      nav &&
      originalParent?.isConnected &&
      nav.parentElement !== originalParent
    ) {
      originalParent.insertBefore(
        nav,
        nextSibling?.parentElement === originalParent ? nextSibling : null
      );
    }
    this.#navBarOrigin = null;
    window.setTimeout(() => this.place(), 0);
  }

  // Walk backwards so each button has a stable insertion point. Moving an
  // already placed widget would disconnect and reconnect its custom element.
  #placeButtons(target, ids, before = null) {
    for (let i = ids.length - 1; i >= 0; i--) {
      const button = document.getElementById(ids[i]);
      if (!button) {
        continue;
      }
      if (button.parentNode !== target || button.nextSibling !== before) {
        target.insertBefore(button, before);
      }
      before = button;
    }
  }

  #placeExtensionActions(target) {
    let navbarWidgets;
    try {
      navbarWidgets = new Set(gCustomizableUI.getWidgetIdsInArea("nav-bar"));
    } catch (error) {
      if (error.message?.includes("Area nav-bar not yet restored")) {
        return;
      }
      throw error;
    }

    const isOverflowed = node =>
      node?.closest(
        "#widget-overflow-list, #overflowed-extensions-list, #zen-overflow-extensions-list"
      );
    for (const widgetId of navbarWidgets) {
      if (!widgetId.endsWith("-browser-action")) {
        continue;
      }
      const action = gCustomizableUI
        .getWidget(widgetId)
        ?.forWindow(window).node;
      if (
        action?.hasAttribute("data-extensionid") &&
        !isOverflowed(action) &&
        !target.contains(action)
      ) {
        target.appendChild(action);
      }
    }
    for (const sourceId of [
      "zen-sidebar-top-buttons-customization-target",
      "page-action-buttons",
    ]) {
      const source = document.getElementById(sourceId);
      for (const button of source?.querySelectorAll("[data-extensionid]") ||
        []) {
        if (navbarWidgets.has(button.id) && !isOverflowed(button)) {
          target.appendChild(button);
        }
      }
    }
    const pageActions = document.getElementById("page-action-buttons");
    for (const button of pageActions?.parentElement?.querySelectorAll(
      ":scope > [data-extensionid]"
    ) || []) {
      if (navbarWidgets.has(button.id) && !isOverflowed(button)) {
        target.appendChild(button);
      }
    }
  }

  /**
   * Puts the real address bar and bookmarks over the content column after
   * Zen has finished its own toolbar layout.
   */
  place() {
    if (
      document.documentElement.hasAttribute("customizing") ||
      this.#zenOwnsToolbarHide()
    ) {
      this.#syncMode();
      return;
    }
    const container = document.getElementById(
      "zen-appcontent-navbar-container"
    );
    const nav = document.getElementById("nav-bar");
    const bookmarks = document.getElementById("PersonalToolbar");
    const target = document.getElementById("nav-bar-customization-target");
    const overflowButton = document.getElementById("nav-bar-overflow-button");
    const urlbar = document.getElementById("urlbar-container");
    if (container && nav) {
      if (bookmarks?.parentElement === container) {
        if (nav.nextSibling !== bookmarks) {
          container.insertBefore(nav, bookmarks);
        }
      } else if (nav.parentElement !== container) {
        container.appendChild(nav);
      }
      if (overflowButton && overflowButton.parentElement !== nav) {
        nav.appendChild(overflowButton);
      }
    }
    if (target && urlbar) {
      this.#placeButtons(
        target,
        ["back-button", "forward-button", "stop-reload-button"],
        urlbar
      );
      this.#placeExtensionActions(target);
      this.#placeButtons(target, [
        "unified-extensions-button",
        "PanelUI-button",
      ]);
    }
    this.#watchLocations();
    // Zen can put window controls on the sidebar when it switches sides.
    // Umbral hides that row. Leave controls borrowed by the library alone.
    const windowButtons =
      container?.querySelector(":scope > .titlebar-buttonbox-container") ??
      document.querySelector(
        "#zen-sidebar-top-buttons > .titlebar-buttonbox-container"
      );
    if (windowButtons && nav) {
      if (window.gZenVerticalTabsManager?.isWindowsStyledButtons === false) {
        nav.prepend(windowButtons);
      } else {
        nav.appendChild(windowButtons);
      }
    }
    this.#installControls();
    this.#syncMode();
    if (window.gBrowser) {
      this.#syncPage();
    }
  }

  #watchLocations() {
    if (this.#locationListener || !window.gBrowser) {
      return;
    }
    this.#locationListener = true;
    gBrowser.addProgressListener({
      onLocationChange: webProgress => {
        if (webProgress && !webProgress.isTopLevel) {
          return;
        }
        this.#syncPage();
      },
    });
  }

  #installBookmarkImportDismissal() {
    const bookmarksToolbar = document.getElementById("PersonalToolbar");
    if (!bookmarksToolbar) {
      return;
    }
    const pref = "umbral.bookmarks.import-dismissed";
    // Share the existing toolbar observer so CSS does not have to search
    // both the toolbar and its parent for bookmark items on every change.
    const sync = () => {
      const root = document.documentElement;
      const dismissed = Services.prefs.getBoolPref(pref, false);
      root.toggleAttribute("umbral-bookmark-import-dismissed", dismissed);
      root.toggleAttribute(
        "umbral-bookmarks-visible",
        !bookmarksToolbar.hasAttribute("collapsed")
      );
      root.toggleAttribute(
        "umbral-bookmarks-empty",
        dismissed &&
          !bookmarksToolbar.querySelector(
            "#PlacesToolbarItems > :is(toolbarbutton, toolbarseparator)"
          )
      );
    };
    Services.prefs.addObserver(pref, sync);

    const install = () => {
      sync();
      const button = bookmarksToolbar.querySelector("#import-button");
      if (
        !button ||
        bookmarksToolbar.querySelector("#umbral-dismiss-bookmark-import")
      ) {
        return;
      }
      const dismiss = document.createXULElement("toolbarbutton");
      dismiss.id = "umbral-dismiss-bookmark-import";
      dismiss.classList.add("bookmark-item");
      dismiss.setAttribute("data-l10n-id", "umbral-dismiss-bookmark-import");
      dismiss.setAttribute(
        "label",
        Services.locale.appLocaleAsBCP47.startsWith("es")
          ? "Ahora no"
          : "Not now"
      );
      dismiss.addEventListener("command", () =>
        Services.prefs.setBoolPref(pref, true)
      );
      bookmarksToolbar.appendChild(dismiss);
      document.l10n?.translateElements([dismiss]);
    };
    const observer = new MutationObserver(install);
    observer.observe(bookmarksToolbar, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["collapsed"],
    });
    install();
    bookmarksToolbar.addEventListener(
      "command",
      event => {
        if (!event.target.closest?.("#import-button")) {
          return;
        }
        // The toolbar is moved outside navigator-toolbox, where Firefox normally
        // handles this command. Handle it here before any unrelated listener.
        event.stopPropagation();
        const { MigrationUtils: migration } = ChromeUtils.importESModule(
          "resource:///modules/MigrationUtils.sys.mjs"
        );
        migration.showMigrationWizard(window, {
          entrypoint: migration.MIGRATION_ENTRYPOINTS.BOOKMARKS_TOOLBAR,
        });
      },
      true
    );
    window.addEventListener(
      "unload",
      () => {
        observer.disconnect();
        Services.prefs.removeObserver(pref, sync);
      },
      { once: true }
    );
  }

  #installControls() {
    const menu = document.getElementById("toolbar-context-menu");
    if (menu && !document.getElementById("umbral-context-urlbar-autohide")) {
      const item = document.createXULElement("menuitem");
      item.id = "umbral-context-urlbar-autohide";
      item.setAttribute("type", "checkbox");
      item.setAttribute("autocheck", "false");
      item.setAttribute(
        "data-l10n-id",
        "umbral-toolbar-context-autohide-urlbar"
      );
      item.addEventListener("command", () => {
        const enabled = !Services.prefs.getBoolPref(AUTOHIDE_PREF, false);
        Services.prefs.setBoolPref(AUTOHIDE_PREF, enabled);
        item.setAttribute("checked", enabled ? "true" : "false");
        this.#syncMode();
      });
      menu.addEventListener("popupshowing", () => {
        item.setAttribute(
          "checked",
          Services.prefs.getBoolPref(AUTOHIDE_PREF, false) ? "true" : "false"
        );
      });
      menu.appendChild(item);
      document.l10n?.translateElements([item]);
    }

    const keyset = document.getElementById("mainKeyset");
    if (keyset && !document.getElementById("umbral-focus-bookmarks-key")) {
      const key = document.createXULElement("key");
      key.id = "umbral-focus-bookmarks-key";
      key.setAttribute("key", "B");
      key.setAttribute("modifiers", "alt,shift");
      key.setAttribute("data-l10n-id", "umbral-focus-bookmarks-key");
      key.addEventListener("command", () => this.#focusBookmarks());
      keyset.appendChild(key);
      document.l10n?.translateElements([key]);
    }
  }

  #zenOwnsToolbarHide() {
    return (
      document.documentElement.getAttribute("zen-compact-mode") === "true" &&
      document.documentElement.getAttribute("zen-single-toolbar") !== "true" &&
      Services.prefs.getBoolPref("zen.view.compact.hide-toolbar", false)
    );
  }

  #syncMode() {
    const root = document.documentElement;
    if (this.#zenOwnsToolbarHide()) {
      root.removeAttribute("umbral-browser-chrome");
      root.removeAttribute("umbral-urlbar-autohide");
      this.#placeToolbarWrapper(false);
      return;
    }
    root.setAttribute("umbral-browser-chrome", "true");
    this.#placeToolbarWrapper(true);
    if (Services.prefs.getBoolPref(AUTOHIDE_PREF, false)) {
      root.setAttribute("umbral-urlbar-autohide", "true");
      this.#scheduleHide();
    } else {
      root.removeAttribute("umbral-urlbar-autohide");
    }
  }

  #placeToolbarWrapper(fullWidth) {
    const wrapper = document.getElementById("zen-appcontent-navbar-wrapper");
    const outer = document.getElementById("zen-main-app-wrapper");
    const browser = document.getElementById("browser");
    const content = document.getElementById("zen-appcontent-wrapper");
    if (!wrapper || !outer || !browser || !content) {
      return;
    }
    if (fullWidth && wrapper.parentElement !== outer) {
      outer.insertBefore(wrapper, browser);
    } else if (!fullWidth && wrapper.parentElement !== content) {
      content.prepend(wrapper);
    }
  }

  #normalizedSpec(uri) {
    if (!uri) {
      return "";
    }
    let spec = "";
    try {
      spec = uri.specIgnoringRef || uri.spec || "";
    } catch (error) {
      return "";
    }
    if (uri.scheme === "about") {
      const query = spec.indexOf("?");
      return query >= 0 ? spec.slice(0, query) : spec;
    }
    if (
      (uri.scheme === "http" || uri.scheme === "https") &&
      spec.endsWith("/")
    ) {
      spec = spec.slice(0, -1);
    }
    return spec;
  }

  #onHomepage() {
    if (!window.gBrowser?.selectedBrowser) {
      return false;
    }
    const uri = gBrowser.selectedBrowser.currentURI;
    const spec = this.#normalizedSpec(uri);
    let homepage = "about:home";
    try {
      homepage =
        window.HomePage?.get(window) ||
        Services.prefs.getStringPref("browser.startup.homepage", homepage);
    } catch (error) {
      homepage = "about:home";
    }
    const specs = new Set(
      homepage
        .split("|")
        .map(part => part.trim())
        .filter(Boolean)
    );
    if (specs.has("about:home") || specs.has("about:newtab")) {
      specs.add("about:home");
      specs.add("about:newtab");
    }
    return specs.has(spec);
  }

  #syncPage() {
    const root = document.documentElement;
    const wrapper = document.getElementById("zen-appcontent-navbar-wrapper");
    if (this.#onHomepage()) {
      root.setAttribute("umbral-on-home", "true");
      return;
    }
    root.removeAttribute("umbral-on-home");
    if (wrapper && !this.#busy() && !wrapper.matches(":hover")) {
      wrapper.removeAttribute("umbral-chrome-open");
    }
  }

  #busy() {
    const wrapper = document.getElementById("zen-appcontent-navbar-wrapper");
    if (!wrapper) {
      return false;
    }
    // Only actual focus and active UI keep the bar open. Generic [open]
    // attributes can remain on toolbar widgets after their panel closes.
    return (
      this.#draggingBookmarks ||
      wrapper.matches(":focus-within") ||
      !!gURLBar?.view?.isOpen ||
      this.#chromePopupOpen
    );
  }

  #open() {
    window.clearTimeout(this.#hideTimer);
    document
      .getElementById("zen-appcontent-navbar-wrapper")
      ?.setAttribute("umbral-chrome-open", "true");
  }

  #scheduleHide() {
    window.clearTimeout(this.#hideTimer);
    // Enabling autohide schedules a fresh check in #syncMode.
    if (!Services.prefs.getBoolPref(AUTOHIDE_PREF, false)) {
      return;
    }
    this.#hideTimer = window.setTimeout(() => {
      const wrapper = document.getElementById("zen-appcontent-navbar-wrapper");
      if (
        !wrapper ||
        this.#onHomepage() ||
        !Services.prefs.getBoolPref(AUTOHIDE_PREF, false)
      ) {
        return;
      }
      if (this.#busy() || wrapper.matches(":hover")) {
        this.#scheduleHide();
        return;
      }
      wrapper.removeAttribute("umbral-chrome-open");
    }, HIDE_DELAY_MS);
  }

  #focusBookmarks() {
    this.#open();
    const first = document.querySelector("#PlacesToolbarItems .bookmark-item");
    if (first) {
      first.focus();
      return;
    }
    document.getElementById("PersonalToolbar")?.focus();
  }
}

window.gUmbralBrowserChrome = new UmbralBrowserChrome();
window.addEventListener("customizationstarting", () =>
  window.setTimeout(
    () => window.gUmbralBrowserChrome?.restoreNavBarForCustomization(),
    0
  )
);
window.addEventListener("customizationending", () =>
  window.setTimeout(
    () => window.gUmbralBrowserChrome?.returnNavBarAfterCustomization(),
    0
  )
);

window.addEventListener(
  "MozBeforeInitialXULLayout",
  () => {
    window.gUmbralBrowserChrome.init();
  },
  { once: true }
);
