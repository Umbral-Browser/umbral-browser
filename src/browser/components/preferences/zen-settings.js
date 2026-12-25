/* eslint-disable no-undef */
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

const { nsZenMultiWindowFeature } = ChromeUtils.importESModule(
  "chrome://browser/content/zen-components/ZenCommonUtils.mjs",
  { global: "current" }
);

var gZenMarketplaceManager = {
  async init() {
    if (Services.prefs.getBoolPref("zen.themes.disable-all", true)) {
      return;
    }
    const checkForUpdates = document.getElementById(
      "zenThemeMarketplaceCheckForUpdates"
    );
    const header = document.getElementById("zenMarketplaceHeader");

    if (!checkForUpdates || !header) {
      return; // We haven't entered the settings page yet.
    }

    if (this.__hasInitializedEvents) {
      return;
    }

    if (!window.gZenMods) {
      window.gZenMods = nsZenMultiWindowFeature.currentBrowser.gZenMods;
    }

    header.appendChild(this._initDisableAll());

    this._initImportExport();

    this.__hasInitializedEvents = true;

    Services.prefs.addObserver(gZenMods.updatePref, this);
    window.addEventListener(
      "unload",
      () => {
        Services.prefs.removeObserver(gZenMods.updatePref, this);
      },
      { once: true }
    );

    await this._buildModsList();

    const checkForUpdateClick = event => {
      if (event.target === checkForUpdates) {
        event.preventDefault();

        this._checkForThemeUpdates(event);
      }
    };

    checkForUpdates.addEventListener("click", checkForUpdateClick);

    document.addEventListener(
      "ZenModsMarketplace:CheckForUpdatesFinished",
      event => {
        checkForUpdates.disabled = false;

        const updates = event.detail.updates;
        const success = document.getElementById(
          "zenThemeMarketplaceUpdatesSuccess"
        );
        const error = document.getElementById(
          "zenThemeMarketplaceUpdatesFailure"
        );

        if (updates) {
          success.hidden = false;
          error.hidden = true;
        } else {
          success.hidden = true;
          error.hidden = false;
        }
      }
    );

    window.addEventListener("unload", () => {
      this.__hasInitializedEvents = false;

      document.removeEventListener(
        "ZenModsMarketplace:CheckForUpdatesFinished",
        this
      );
      document.removeEventListener("ZenCheckForModUpdates", this);

      checkForUpdates.removeEventListener("click", checkForUpdateClick);

      this.modsList.innerHTML = "";
      this._doNotRebuildModsList = false;
    });
  },

  _initImportExport() {
    const importButton = document.getElementById("zenThemeMarketplaceImport");
    const exportButton = document.getElementById("zenThemeMarketplaceExport");

    if (importButton) {
      importButton.addEventListener("click", this._importThemes.bind(this));
    }

    if (exportButton) {
      exportButton.addEventListener("click", this._exportThemes.bind(this));
    }
  },

  _initDisableAll() {
    const areModsDisabled = Services.prefs.getBoolPref(
      "zen.themes.disable-all",
      false
    );
    const browser = nsZenMultiWindowFeature.currentBrowser;
    const mozToggle = document.createElement("moz-toggle");

    mozToggle.className =
      "zenThemeMarketplaceItemPreferenceToggle zenThemeMarketplaceDisableAllToggle";
    mozToggle.pressed = !areModsDisabled;

    browser.document.l10n.setAttributes(
      mozToggle,
      `zen-theme-disable-all-${!areModsDisabled ? "enabled" : "disabled"}`
    );

    mozToggle.addEventListener("toggle", async event => {
      const { pressed = false } = event.target || {};

      this.modsList.style.display = pressed ? "" : "none";
      Services.prefs.setBoolPref("zen.themes.disable-all", !pressed);
      browser.document.l10n.setAttributes(
        mozToggle,
        `zen-theme-disable-all-${pressed ? "enabled" : "disabled"}`
      );
    });

    if (areModsDisabled) {
      this.modsList.style.display = "none";
    }

    return mozToggle;
  },

  async observe() {
    await this._buildModsList();
  },

  _checkForThemeUpdates(event) {
    // Send a message to the child to check for theme updates.
    event.target.disabled = true;
    // send an event that will be listened by the child process.
    document.dispatchEvent(new CustomEvent("ZenCheckForModUpdates"));
  },

  get modsList() {
    if (!this._modsList) {
      this._modsList = document.getElementById("zenThemeMarketplaceList");
    }
    return this._modsList;
  },

  _triggerBuildUpdateWithoutRebuild() {
    this._doNotRebuildModsList = true;
    gZenMods.triggerModsUpdate();
  },

  async removeMod(modId) {
    await gZenMods.removeMod(modId);

    gZenMods.triggerModsUpdate();
  },

  async disableMod(modId) {
    await gZenMods.disableMod(modId);

    this._triggerBuildUpdateWithoutRebuild();
  },

  async enableMod(modId) {
    await gZenMods.enableMod(modId);

    this._triggerBuildUpdateWithoutRebuild();
  },

  async _importThemes() {
    const errorBox = document.getElementById(
      "zenThemeMarketplaceImportFailure"
    );
    const successBox = document.getElementById(
      "zenThemeMarketplaceImportSuccess"
    );

    successBox.hidden = true;
    errorBox.hidden = true;

    const input = document.createElement("input");

    input.type = "file";
    input.accept = ".json";
    input.style.display = "none";
    input.setAttribute("moz-accept", ".json");
    input.setAttribute("accept", ".json");

    let timeout;

    const filePromise = new Promise(resolve => {
      input.addEventListener("change", event => {
        if (timeout) {
          clearTimeout(timeout);
        }

        const file = event.target.files[0];
        resolve(file);
      });

      timeout = setTimeout(() => {
        console.warn(
          "[ZenSettings:ZenMods]: Import timeout reached, aborting."
        );
        resolve(null);
      }, 60000);
    });

    input.addEventListener("cancel", () => {
      console.warn("[ZenSettings:ZenMods]: Import cancelled by user.");
      clearTimeout(timeout);
    });

    input.click();

    try {
      const file = await filePromise;

      if (!file) {
        return;
      }

      const content = await file.text();

      const mods = JSON.parse(content);

      for (const mod of Object.values(mods)) {
        mod.modId = mod.id;
        await window.ZenInstallMod(mod);
      }
    } catch (error) {
      console.error(
        "[ZenSettings:ZenMods]: Error while importing mods:",
        error
      );
      errorBox.hidden = false;
    }

    if (input) {
      input.remove();
    }
  },

  async _exportThemes() {
    const errorBox = document.getElementById(
      "zenThemeMarketplaceExportFailure"
    );
    const successBox = document.getElementById(
      "zenThemeMarketplaceExportSuccess"
    );

    successBox.hidden = true;
    errorBox.hidden = true;

    try {
      const mods = await gZenMods.getMods();
      const modsJson = JSON.stringify(mods, null, 2);

      const nsIFilePicker = Ci.nsIFilePicker;
      const fp = Cc["@mozilla.org/filepicker;1"].createInstance(nsIFilePicker);

      fp.init(
        window.browsingContext,
        "Export Zen Mods",
        nsIFilePicker.modeSave
      );
      fp.defaultString = "zen-mods-export";
      fp.defaultExtension = "json";
      fp.appendFilter("JSON Files", "*.json");
      fp.appendFilters(nsIFilePicker.filterAll);

      const result = await new Promise(resolve => {
        fp.open(resolve);
      });

      if (
        (result === nsIFilePicker.returnOK ||
          result === nsIFilePicker.returnReplace) &&
        fp.file
      ) {
        await IOUtils.writeUTF8(fp.file.path, modsJson);
        successBox.hidden = false;
      }
    } catch (error) {
      console.error(
        "[ZenSettings:ZenMods]: Error while exporting mods:",
        error
      );
      errorBox.hidden = false;
    }
  },

  async _buildModsList() {
    if (!this.modsList) {
      return;
    }

    if (this._doNotRebuildModsList) {
      this._doNotRebuildModsList = false;
      return;
    }

    const mods = await gZenMods.getMods();
    const browser = nsZenMultiWindowFeature.currentBrowser;
    const modList = document.createElement("div");

    for (const mod of Object.values(mods).sort((a, b) =>
      a.name.localeCompare(b.name)
    )) {
      const sanitizedName = gZenMods.sanitizeModName(mod.name);
      const isModEnabled = mod.enabled === undefined || mod.enabled;
      const fragment = window.MozXULElement.parseXULToFragment(`
        <vbox class="zenThemeMarketplaceItem">
          <vbox class="zenThemeMarketplaceItemContent">
            <hbox flex="1" id="zenThemeMarketplaceItemContentHeader">
              <label><h3 class="zenThemeMarketplaceItemTitle"></h3></label>
            </hbox>
            <description class="description-deemphasized zenThemeMarketplaceItemDescription"></description>
          </vbox>
          <hbox class="zenThemeMarketplaceItemActions">
            ${mod.preferences ? `<button id="zenThemeMarketplaceItemConfigureButton-${sanitizedName}" class="zenThemeMarketplaceItemConfigureButton" hidden="true"></button>` : ""}
            ${mod.homepage ? `<button id="zenThemeMarketplaceItemHomePageLink-${sanitizedName}" class="zenThemeMarketplaceItemHomepageButton" zen-mod-id="${mod.id}"></button>` : ""}
            <button class="zenThemeMarketplaceItemUninstallButton" data-l10n-id="zen-theme-marketplace-remove-button" zen-mod-id="${mod.id}"></button>
          </hbox>
        </vbox>
      `);

      const modName = `${mod.name} (v${mod.version ?? "1.0.0"})`;

      const base = fragment.querySelector(".zenThemeMarketplaceItem");
      const baseHeader = fragment.querySelector(
        "#zenThemeMarketplaceItemContentHeader"
      );

      const dialog = document.createElement("dialog");
      const mainDialogDiv = document.createElement("div");
      const headerDiv = document.createElement("div");
      const headerTitle = document.createElement("h3");
      const closeButton = document.createElement("button");
      const contentDiv = document.createElement("div");
      const mozToggle = document.createElement("moz-toggle");

      mainDialogDiv.className = "zenThemeMarketplaceItemPreferenceDialog";
      headerDiv.className = "zenThemeMarketplaceItemPreferenceDialogTopBar";
      headerTitle.textContent = modName;
      browser.document.l10n.setAttributes(
        headerTitle,
        "zen-theme-marketplace-theme-header-title",
        {
          name: sanitizedName,
        }
      );
      headerTitle.className = "zenThemeMarketplaceItemTitle";
      closeButton.id = `${sanitizedName}-modal-close`;
      browser.document.l10n.setAttributes(
        closeButton,
        "zen-theme-marketplace-close-modal"
      );
      contentDiv.id = `${sanitizedName}-preferences-content`;
      contentDiv.className = "zenThemeMarketplaceItemPreferenceDialogContent";
      mozToggle.className = "zenThemeMarketplaceItemPreferenceToggle";

      mozToggle.pressed = isModEnabled;
      browser.document.l10n.setAttributes(
        mozToggle,
        `zen-theme-marketplace-toggle-${isModEnabled ? "enabled" : "disabled"}-button`
      );

      baseHeader.appendChild(mozToggle);

      headerDiv.appendChild(headerTitle);
      headerDiv.appendChild(closeButton);

      mainDialogDiv.appendChild(headerDiv);
      mainDialogDiv.appendChild(contentDiv);
      dialog.appendChild(mainDialogDiv);
      base.appendChild(dialog);

      closeButton.addEventListener("click", () => {
        dialog.close();
      });

      mozToggle.addEventListener("toggle", async event => {
        const modId = event.target
          .closest(".zenThemeMarketplaceItem")
          .querySelector(".zenThemeMarketplaceItemUninstallButton")
          .getAttribute("zen-mod-id");
        event.target.setAttribute("disabled", true);

        if (!event.target.hasAttribute("pressed")) {
          await this.disableMod(modId);

          browser.document.l10n.setAttributes(
            mozToggle,
            "zen-theme-marketplace-toggle-disabled-button"
          );

          if (mod.preferences) {
            document
              .getElementById(
                `zenThemeMarketplaceItemConfigureButton-${sanitizedName}`
              )
              .setAttribute("hidden", true);
          }
        } else {
          await this.enableMod(modId);

          browser.document.l10n.setAttributes(
            mozToggle,
            "zen-theme-marketplace-toggle-enabled-button"
          );

          if (mod.preferences) {
            document
              .getElementById(
                `zenThemeMarketplaceItemConfigureButton-${sanitizedName}`
              )
              .removeAttribute("hidden");
          }
        }
        setTimeout(() => {
          // We use a timeout to make sure the theme list has been updated before re-enabling the button.
          event.target.removeAttribute("disabled");
        }, 400);
      });

      fragment.querySelector(".zenThemeMarketplaceItemTitle").textContent =
        modName;
      fragment.querySelector(
        ".zenThemeMarketplaceItemDescription"
      ).textContent = mod.description;
      fragment
        .querySelector(".zenThemeMarketplaceItemUninstallButton")
        .addEventListener("click", async event => {
          const [msg] = await document.l10n.formatValues([
            { id: "zen-theme-marketplace-remove-confirmation" },
          ]);

          if (!confirm(msg)) {
            return;
          }

          await this.removeMod(event.target.getAttribute("zen-mod-id"));
        });

      if (mod.homepage) {
        const homepageButton = fragment.querySelector(
          ".zenThemeMarketplaceItemHomepageButton"
        );
        homepageButton.addEventListener("click", () => {
          // open the homepage url in a new tab
          const url = mod.homepage;

          window.open(url, "_blank");
        });
      }

      if (mod.preferences) {
        fragment
          .querySelector(".zenThemeMarketplaceItemConfigureButton")
          .addEventListener("click", () => {
            dialog.showModal();
          });

        if (isModEnabled) {
          fragment
            .querySelector(".zenThemeMarketplaceItemConfigureButton")
            .removeAttribute("hidden");
        }
      }

      const preferences = await gZenMods.getModPreferences(mod);

      if (preferences.length) {
        const preferencesWrapper = document.createXULElement("vbox");

        preferencesWrapper.setAttribute("flex", "1");

        for (const entry of preferences) {
          const { property, label, type, placeholder, defaultValue } = entry;

          switch (type) {
            case "dropdown": {
              const { options } = entry;

              const container = document.createXULElement("hbox");
              container.classList.add("zenThemeMarketplaceItemPreference");
              container.setAttribute("align", "center");
              container.setAttribute("role", "group");

              const menulist = document.createXULElement("menulist");
              const menupopup = document.createXULElement("menupopup");

              menulist.setAttribute("sizetopopup", "none");
              menulist.setAttribute("id", property + "-popup-menulist");

              const savedValue = Services.prefs.getStringPref(
                property,
                defaultValue ?? "none"
              );

              menulist.setAttribute("value", savedValue);
              menulist.setAttribute("tooltiptext", property);

              const defaultItem = document.createXULElement("menuitem");

              defaultItem.setAttribute("value", "none");

              if (placeholder) {
                defaultItem.setAttribute("label", placeholder || "-");
              } else {
                browser.document.l10n.setAttributes(
                  defaultItem,
                  "zen-theme-marketplace-dropdown-default-label"
                );
              }

              menupopup.appendChild(defaultItem);

              for (const option of options) {
                let { label: optionLabel, value } = option;
                let valueType = typeof value;

                if (!["string", "number"].includes(valueType)) {
                  console.warn(
                    `[ZenSettings:ZenMods]: Warning, invalid data type received (${valueType}), skipping.`
                  );
                  continue;
                }

                let menuitem = document.createXULElement("menuitem");

                menuitem.setAttribute("value", value.toString());
                menuitem.setAttribute("label", optionLabel);

                menupopup.appendChild(menuitem);
              }

              menulist.appendChild(menupopup);

              menulist.addEventListener("command", () => {
                const value = menulist.selectedItem.value;

                let element = browser.document.getElementById(sanitizedName);

                if (!element) {
                  element = browser.document.createElement("div");

                  element.style.display = "none";
                  element.setAttribute("id", sanitizedName);

                  browser.document.body.appendChild(element);
                }

                element.setAttribute(property?.replaceAll(/\./g, "-"), value);

                Services.prefs.setStringPref(
                  property,
                  value === "none" ? "" : value
                );
                this._triggerBuildUpdateWithoutRebuild();
              });

              const nameLabel = document.createXULElement("label");
              nameLabel.setAttribute("flex", "1");
              nameLabel.setAttribute(
                "class",
                "zenThemeMarketplaceItemPreferenceLabel"
              );
              nameLabel.setAttribute("value", label);
              nameLabel.setAttribute("tooltiptext", property);

              container.appendChild(nameLabel);
              container.appendChild(menulist);
              container.setAttribute("aria-labelledby", label);

              preferencesWrapper.appendChild(container);
              break;
            }

            case "checkbox": {
              const checkbox = window.MozXULElement.parseXULToFragment(`
                <hbox class="zenThemeMarketplaceItemPreference">
                  <checkbox class="zenThemeMarketplaceItemPreferenceCheckbox"></checkbox>
                </hbox>
              `);

              const checkboxElement = checkbox.querySelector(
                ".zenThemeMarketplaceItemPreferenceCheckbox"
              );
              checkboxElement.setAttribute("label", label);
              checkboxElement.setAttribute("tooltiptext", property);
              checkboxElement.setAttribute("zen-pref", property);

              // Checkbox only works with "true" and "false" values, it's not like HTML checkboxes.
              if (Services.prefs.getBoolPref(property, defaultValue ?? false)) {
                checkboxElement.setAttribute("checked", "true");
              }

              checkboxElement.addEventListener("click", event => {
                const target = event.target.closest(
                  ".zenThemeMarketplaceItemPreferenceCheckbox"
                );
                const key = target.getAttribute("zen-pref");
                const checked = target.hasAttribute("checked");

                if (!checked) {
                  target.removeAttribute("checked");
                } else {
                  target.setAttribute("checked", "true");
                }

                Services.prefs.setBoolPref(key, !checked);
              });

              preferencesWrapper.appendChild(checkbox);
              break;
            }

            case "string": {
              const container = document.createXULElement("hbox");
              container.classList.add("zenThemeMarketplaceItemPreference");
              container.setAttribute("align", "center");
              container.setAttribute("role", "group");

              const savedValue = Services.prefs.getStringPref(
                property,
                defaultValue ?? ""
              );
              const sanitizedProperty = property?.replaceAll(/\./g, "-");

              const input = document.createElement("input");
              input.setAttribute("flex", "1");
              input.setAttribute("type", "text");
              input.id = `${sanitizedProperty}-input`;
              input.value = savedValue;

              if (placeholder) {
                input.setAttribute("placeholder", placeholder || "-");
              } else {
                browser.document.l10n.setAttributes(
                  input,
                  "zen-theme-marketplace-input-default-placeholder"
                );
              }

              input.addEventListener(
                "change",
                gZenMods.debounce(event => {
                  const value = event.target.value;

                  Services.prefs.setStringPref(property, value);
                  this._triggerBuildUpdateWithoutRebuild();

                  if (value === "") {
                    browser.document
                      .querySelector(":root")
                      .style.removeProperty(`--${sanitizedProperty}`);
                  } else {
                    browser.document
                      .querySelector(":root")
                      .style.setProperty(`--${sanitizedProperty}`, value);
                  }
                }, 500)
              );

              const nameLabel = document.createXULElement("label");
              nameLabel.setAttribute("flex", "1");
              nameLabel.setAttribute(
                "class",
                "zenThemeMarketplaceItemPreferenceLabel"
              );
              nameLabel.setAttribute("value", label);
              nameLabel.setAttribute("tooltiptext", property);

              container.appendChild(nameLabel);
              container.appendChild(input);
              container.setAttribute("aria-labelledby", label);

              preferencesWrapper.appendChild(container);
              break;
            }

            default:
              console.warn(
                `[ZenSettings:ZenMods]: Warning, unknown preference type received (${type}), skipping.`
              );
              continue;
          }
        }
        contentDiv.appendChild(preferencesWrapper);
      }
      modList.appendChild(fragment);
    }

    this.modsList.replaceChildren(...modList.children);
    modList.remove();
  },
};

{
  const zenSettingsButton = document.getElementById("category-zen-settings");
  zenSettingsButton.addEventListener(
    "click",
    event => {
      event.stopPropagation();
      ChromeUtils.importESModule(
        "resource:///modules/zen/settings/ZenSettings.sys.mjs"
      ).ZenSettings.open();
    },
    true
  );
}

var gUmbralSettings = {
  init() {
    if (this.initialized || !document.getElementById("umbralSettings")) return;
    this.initialized = true;
    const {
      RELEASE_PREF, RELEASES, installedRelease, releaseMonitor,
    } = ChromeUtils.importESModule("chrome://browser/content/UmbralRelease.sys.mjs");
    const { SITES_PREF, MAX_SITES, hostname, readSites } = ChromeUtils.importESModule(
      "chrome://browser/content/UmbralSiteRules.sys.mjs",
    );
    const scope = "browser.newtabpage.umbral.allProfiles";
    const enabled = document.getElementById("umbralReleaseEnabled");
    const check = document.getElementById("umbralReleaseCheck");
    const link = document.getElementById("umbralReleaseLink");
    const status = document.getElementById("umbralReleaseStatus");
    const all = document.getElementById("umbralAllProfiles");
    const site = document.getElementById("umbralSiteHost");
    const siteStatus = document.getElementById("umbralSiteStatus");
    const list = document.getElementById("umbralSiteList");
    const known = installedRelease(Services.appinfo);
    const isPrivate = window.browsingContext.usePrivateBrowsing;
    let busy = false;
    const reset = () => {
      link.href = RELEASES;
      document.l10n.setAttributes(link, "umbral-release-list");
      status.removeAttribute("data-l10n-id");
      status.textContent = "";
    };
    const refresh = () => {
      enabled.checked = Services.prefs.getBoolPref(RELEASE_PREF, false);
      enabled.disabled = Services.prefs.prefIsLocked(RELEASE_PREF);
      check.disabled = !known || isPrivate || !enabled.checked || busy;
      if (!enabled.checked) reset();
      if (!known) status.dataset.l10nId = "umbral-release-unknown";
      else if (isPrivate) status.dataset.l10nId = "umbral-release-private";
      all.checked = Services.prefs.getBoolPref(scope, true);
      all.disabled = Services.prefs.prefIsLocked(scope);
    };
    enabled.addEventListener("change", () => {
      Services.prefs.setBoolPref(RELEASE_PREF, enabled.checked);
      if (enabled.checked && !isPrivate) releaseMonitor().schedule();
    });
    check.addEventListener("click", async () => {
      if (check.disabled) return;
      reset();
      busy = check.disabled = true;
      status.dataset.l10nId = "umbral-release-pending";
      try {
        const result = await releaseMonitor().check({ manual: true });
        if (window.closed || !enabled.checked) return;
        if (result.status === "available") {
          document.l10n.setAttributes(status, "umbral-release-notice", { version: result.version });
          link.href = result.url;
          document.l10n.setAttributes(link, "umbral-release-open");
        } else {
          status.dataset.l10nId = ["current", "offline", "unknown"].includes(result.status)
            ? "umbral-release-" + result.status : "umbral-release-error";
        }
      } catch {
        status.dataset.l10nId = "umbral-release-error";
      } finally {
        busy = false;
        if (!window.closed) refresh();
      }
    });
    all.addEventListener("change", () => Services.prefs.setBoolPref(scope, all.checked));

    const updateSites = () => {
      const locked = Services.prefs.prefIsLocked(SITES_PREF);
      site.disabled = document.getElementById("umbralSiteAdd").disabled = locked;
      list.replaceChildren();
      for (const host of readSites()) {
        const item = document.createElementNS("http://www.w3.org/1999/xhtml", "li");
        const button = document.createElementNS("http://www.w3.org/1999/xhtml", "button");
        button.type = "button";
        button.disabled = locked;
        document.l10n.setAttributes(button, "umbral-sites-remove", { host });
        button.addEventListener("click", () => {
          Services.prefs.setStringPref(SITES_PREF, JSON.stringify(readSites().filter(h => h !== host)));
          siteStatus.dataset.l10nId = "umbral-sites-reload";
          site.focus();
        });
        item.append(host, button);
        list.appendChild(item);
      }
    };
    document.getElementById("umbralSiteForm").addEventListener("submit", event => {
      event.preventDefault();
      if (site.disabled) return;
      const host = hostname(site.value);
      const sites = readSites();
      if (!host || sites.length >= MAX_SITES) {
        siteStatus.dataset.l10nId = "umbral-sites-invalid";
        return;
      }
      if (!sites.includes(host)) {
        Services.prefs.setStringPref(SITES_PREF, JSON.stringify([...sites, host].sort()));
      }
      siteStatus.dataset.l10nId = "umbral-sites-reload";
      site.value = "";
      site.focus();
    });
    refresh();
    updateSites();
    const observers = [[RELEASE_PREF, refresh], [scope, refresh], [SITES_PREF, updateSites]];
    for (const [pref, listener] of observers) Services.prefs.addObserver(pref, listener);
    window.addEventListener("unload", () => {
      for (const [pref, listener] of observers) Services.prefs.removeObserver(pref, listener);
    }, { once: true });
  },
};

var gUmbralAISettings = {
  init() {
    const root = document.getElementById("umbralAISettings");
    if (!root || this.initialized) return;
    this.initialized = true;
    this.endpoint = document.getElementById("umbralAIEndpoint");
    this.model = document.getElementById("umbralAIModel");
    this.apiKey = document.getElementById("umbralAIKey");
    this.clearKey = document.getElementById("umbralAIClearKey");
    this.enabled = document.getElementById("umbralAIEnabled");
    this.configStatus = document.getElementById("umbralAIConfigStatus");
    this.save = document.getElementById("umbralAISave");
    this.check = document.getElementById("umbralOllamaCheck");
    this.models = document.getElementById("umbralOllamaModels");
    this.modelLabel = document.getElementById("umbralOllamaLabel");
    this.discoveryStatus = document.getElementById("umbralOllamaStatus");
    this.historyPolicy = document.getElementById("umbralAIHistoryPolicy");
    this.historyDays = document.getElementById("umbralAIHistoryDays");
    this.historyDaysLabel = document.getElementById("umbralAIHistoryDaysLabel");
    this.historyStatus = document.getElementById("umbralAIHistoryStatus");
    this.historyRecover = document.getElementById("umbralAIHistoryRecover");
    const historySave = document.getElementById("umbralAIHistorySave");
    if (this.historyPolicy && this.historyDays && this.historyDaysLabel &&
        this.historyStatus && this.historyRecover && historySave) {
      try {
        this.historyManager = ChromeUtils.importESModule(
          "chrome://browser/content/UmbralAIHistoryService.sys.mjs",
        ).historyManager();
        this.updateHistoryPolicy();
        this.historyPolicy.addEventListener("change", () => this.updateHistoryDays());
        historySave.addEventListener("click", () => this.saveHistoryPolicy());
        this.historyRecover.addEventListener("click", async () => {
          try {
            await this.historyManager.discardInterrupted();
            this.historyRecover.hidden = true;
            this.historyStatus.dataset.l10nId = "umbral-ai-history-recovery-done";
          } catch (error) {
            this.showHistoryError(error);
          }
        });
      } catch (error) {
        historySave.disabled = true;
        this.showHistoryError(error);
      }
    }
    this.endpoint.value = Services.prefs.getStringPref(
      "umbral.ai.endpoint",
      "",
    );
    this.model.value = Services.prefs.getStringPref("umbral.ai.model", "");
    this.enabled.checked = Services.prefs.getBoolPref(
      "umbral.ai.enabled",
      false,
    );
    this.save.addEventListener("click", () => this.saveConfiguration());
    this.check.addEventListener("click", () => this.checkOllama());
    this.models.addEventListener("change", () => {
      if (!this.models.value || !this.enabled.checked) return;
      const { OLLAMA_ENDPOINT } = ChromeUtils.importESModule("chrome://browser/content/UmbralLocalAI.sys.mjs");
      if (this.getEndpoint(this.endpoint.value)?.href !== OLLAMA_ENDPOINT)
        this.apiKey.value = "";
      this.endpoint.value = OLLAMA_ENDPOINT;
      this.model.value = this.models.value;
      this.discoveryStatus.dataset.l10nId = "umbral-ollama-selected";
      this.configStatus.removeAttribute("data-l10n-id");
      this.configStatus.textContent = "";
    });
    this.enabled.addEventListener("command", () => {
      if (!this.enabled.checked)
        Services.prefs.setBoolPref("umbral.ai.enabled", false);
      this.updateDiscovery();
    });
    const enabledObserver = () => {
      this.enabled.checked = Services.prefs.getBoolPref("umbral.ai.enabled", false);
      this.updateDiscovery();
    };
    this.updateDiscovery();
    Services.prefs.addObserver("umbral.ai.enabled", enabledObserver);
    const historyObserver = () => this.updateHistoryPolicy();
    const historyPrefs = this.historyManager
      ? ["umbral.ai.history.mode", "umbral.ai.history.days"] : [];
    for (const pref of historyPrefs)
      Services.prefs.addObserver(pref, historyObserver);
    window.addEventListener(
      "unload",
      () => {
        this.discovery?.abort();
        Services.prefs.removeObserver("umbral.ai.enabled", enabledObserver);
        for (const pref of historyPrefs)
          Services.prefs.removeObserver(pref, historyObserver);
      },
      { once: true },
    );
  },

  updateDiscovery() {
    this.check.disabled = !this.enabled.checked || !!this.discovery;
    if (!this.enabled.checked) {
      this.discovery?.abort();
      this.models.hidden = this.modelLabel.hidden = true;
      this.models.replaceChildren();
      this.discoveryStatus.removeAttribute("data-l10n-id");
      this.discoveryStatus.textContent = "";
    }
  },

  async checkOllama() {
    if (!this.enabled.checked || this.discovery) return;
    const controller = new AbortController();
    this.discovery = controller;
    this.updateDiscovery();
    this.models.hidden = this.modelLabel.hidden = true;
    this.models.replaceChildren();
    this.discoveryStatus.dataset.l10nId = "umbral-ollama-pending";
    try {
      const { listOllamaModels } = ChromeUtils.importESModule(
        "chrome://browser/content/UmbralLocalAI.sys.mjs",
      );
      const names = await listOllamaModels({ signal: controller.signal });
      if (controller.signal.aborted || !this.enabled.checked) return;
      if (!names.length) {
        this.discoveryStatus.dataset.l10nId = "umbral-ollama-empty";
        return;
      }
      const blank = document.createElementNS("http://www.w3.org/1999/xhtml", "option");
      blank.value = "";
      blank.disabled = true;
      blank.selected = true;
      blank.dataset.l10nId = "umbral-ollama-choose";
      this.models.appendChild(blank);
      for (const name of names) {
        const option = document.createElementNS("http://www.w3.org/1999/xhtml", "option");
        option.value = option.textContent = name;
        this.models.appendChild(option);
      }
      this.modelLabel.hidden = this.models.hidden = false;
      this.discoveryStatus.dataset.l10nId = "umbral-ollama-found";
      this.models.focus();
    } catch {
      if (!controller.signal.aborted)
        this.discoveryStatus.dataset.l10nId = "umbral-ollama-unavailable";
    } finally {
      this.discovery = null;
      if (!window.closed) this.updateDiscovery();
    }
  },

  updateHistoryDays() {
    this.historyDays.hidden = this.historyPolicy.value !== "days";
    this.historyDaysLabel.hidden = this.historyDays.hidden;
  },

  updateHistoryPolicy() {
    const policy = this.historyManager.policy();
    this.historyPolicy.value = policy.mode;
    this.historyDays.value = policy.days;
    this.updateHistoryDays();
  },

  showHistoryError(error) {
    console.error("Umbral AI history settings:", error);
    const interrupted = error?.name === "UmbralHistoryInterruptedWriteError";
    const messages = {
      UmbralHistoryInterruptedWriteError: "umbral-ai-history-interrupted",
      UmbralHistoryLimitError: "umbral-ai-history-limit",
      UmbralHistorySizeError: "umbral-ai-history-size",
    };
    this.historyStatus.dataset.l10nId = messages[error?.name] || "umbral-ai-history-error";
    this.historyRecover.hidden = !interrupted;
  },

  async saveHistoryPolicy() {
    const mode = this.historyPolicy.value;
    const days = mode === "days"
      ? Number(this.historyDays.value)
      : this.historyManager.policy().days;
    if (
      mode === "days" &&
      (!Number.isInteger(days) || days < 1 || days > 3650)
    ) {
      this.historyStatus.dataset.l10nId = "umbral-ai-history-invalid-days";
      this.historyRecover.hidden = true;
      this.historyDays.focus();
      return;
    }
    try {
      await this.historyManager.setPolicy({
        mode,
        days,
      });
      this.historyRecover.hidden = true;
      this.historyStatus.dataset.l10nId = "umbral-ai-history-policy-saved";
    } catch (error) {
      this.showHistoryError(error);
    }
  },

  getEndpoint(value) {
    return ChromeUtils.importESModule(
      "chrome://browser/content/UmbralLocalAI.sys.mjs",
    ).getLocalEndpoint(value);
  },

  async saveConfiguration() {
    if (this.save.disabled) return;
    const endpoint = this.getEndpoint(this.endpoint.value.trim());
    const model = this.model.value.trim();
    if (!endpoint || !model || model.length > 80) {
      this.configStatus.dataset.l10nId = "umbral-ai-invalid-config";
      return;
    }
    this.save.disabled = true;
    try {
      const previous = this.getEndpoint(Services.prefs.getStringPref("umbral.ai.endpoint", ""));
      if (this.clearKey.checked) await this.removeAPIKey();
      else if (this.apiKey.value) await this.saveAPIKey(this.apiKey.value, endpoint.href);
      else if (previous && previous.href !== endpoint.href &&
               !Services.prefs.prefHasUserValue("umbral.ai.legacy-key-endpoint")) {
        Services.prefs.setStringPref("umbral.ai.legacy-key-endpoint", previous.href);
      }
      Services.prefs.setStringPref("umbral.ai.endpoint", endpoint.href);
      Services.prefs.setStringPref("umbral.ai.model", model);
      Services.prefs.setBoolPref("umbral.ai.enabled", this.enabled.checked);
      this.apiKey.value = "";
      this.clearKey.checked = false;
      this.configStatus.dataset.l10nId = "umbral-ai-config-saved";
    } catch {
      this.configStatus.dataset.l10nId = "umbral-ai-config-error";
    } finally {
      this.save.disabled = false;
    }
  },

  async saveAPIKey(value, endpoint) {
    const LoginInfo = Components.Constructor(
      "@mozilla.org/login-manager/loginInfo;1",
      Ci.nsILoginInfo,
      "init",
    );
    const login = new LoginInfo(
      "chrome://umbral-ai",
      null,
      "Umbral local AI",
      endpoint,
      value,
      "",
      "",
    );
    const existing = await Services.logins.searchLoginsAsync({
      origin: "chrome://umbral-ai",
      httpRealm: "Umbral local AI",
    });
    if (existing.length)
      await Services.logins.modifyLoginAsync(existing[0], login);
    else await Services.logins.addLoginAsync(login);
  },

  async removeAPIKey() {
    const logins = await Services.logins.searchLoginsAsync({
      origin: "chrome://umbral-ai",
      httpRealm: "Umbral local AI",
    });
    for (const login of logins) await Services.logins.removeLoginAsync(login);
  },
};

/**
 * User-initiated SearXNG installation. The only network request here is made
 * after the user presses Add / update; the search provider itself never gets
 * suggestions or text typed before submission.
 */
const UmbralSearxngSettings = {
  ID_PREF: "umbral.search.searxng.engineId",
  URL_PREF: "umbral.search.searxng.openSearchUrl",
  pendingHTTPURL: "",
  pendingRemove: false,
  initialized: false,

  init() {
    if (this.initialized) {
      return;
    }
    this.input = document.getElementById("umbralSearxngUrl");
    this.addButton = document.getElementById("umbralSearxngAdd");
    this.removeButton = document.getElementById("umbralSearxngRemove");
    this.status = document.getElementById("umbralSearxngStatus");
    if (!this.input || !this.addButton || !this.removeButton || !this.status) {
      return;
    }
    this.initialized = true;

    this.input.value = this.instanceURL(Services.prefs.getStringPref(this.URL_PREF, ""));
    this.input.addEventListener("input", () => {
      this.pendingHTTPURL = "";
      this.pendingRemove = false;
    });
    this.updateControls();
    this.addButton.addEventListener("click", () => this.addOrUpdate());
    this.removeButton.addEventListener("click", () => this.remove());
  },

  get searchService() {
    return ChromeUtils.importESModule(
      "moz-src:///toolkit/components/search/SearchService.sys.mjs"
    ).SearchService;
  },

  setStatus(messageId, args = undefined) {
    document.l10n.setAttributes(this.status, messageId, args);
  },

  updateControls() {
    const id = Services.prefs.getStringPref(this.ID_PREF, "");
    this.removeButton.disabled = !id;
    this.addButton.disabled = false;
  },

  validateInput(value) {
    let url;
    try {
      url = new URL(value.trim());
    } catch {
      throw new Error("invalid-url");
    }
    if (
      !["https:", "http:"].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      throw new Error("invalid-url");
    }
    const localHost =
      url.hostname === "localhost" ||
      url.hostname.endsWith(".localhost") ||
      url.hostname === "127.0.0.1" ||
      url.hostname === "[::1]";
    return { url, localHost };
  },

  // The stored OpenSearch descriptor includes our autocomplete flag. Only
  // remove the suffix generated by Umbral, never invalid user-supplied input.
  instanceURL(descriptor) {
    return descriptor.replace(/\/opensearch\.xml\?autocomplete=$/i, "");
  },

  descriptorURL(url) {
    if (/\/opensearch\.xml$/i.test(url.pathname)) {
      url.searchParams.set("autocomplete", "");
      return url.href;
    }
    const endpoint = new URL(url.href);
    endpoint.pathname = `${endpoint.pathname.replace(/\/$/, "")}/opensearch.xml`;
    endpoint.searchParams.set("autocomplete", "");
    return endpoint.href;
  },

  async addOrUpdate() {
    if (this.busy) return;
    this.pendingRemove = false;
    let parsed;
    let location;
    try {
      parsed = this.validateInput(this.input.value);
      if (parsed.url.protocol === "http:") {
        if (this.pendingHTTPURL !== parsed.url.href) {
          this.pendingHTTPURL = parsed.url.href;
          this.setStatus(
            parsed.localHost
              ? "zen-searxng-http-local-confirm"
              : "zen-searxng-http-confirm"
          );
          return;
        }
      }
      this.pendingHTTPURL = "";
      location = this.descriptorURL(parsed.url);
      this.setStatus("zen-searxng-checking");
      this.busy = true;
      this.addButton.disabled = this.removeButton.disabled = true;
      this.input.disabled = true;
      await this.replaceEngine(location);
      this.setStatus("zen-searxng-added");
    } catch (error) {
      console.error("Umbral SearXNG setup failed", error);
      this.setStatus(
        error.message === "invalid-url"
          ? "zen-searxng-invalid-url"
          : "zen-searxng-error"
      );
    }
    this.busy = false;
    this.input.disabled = false;
    this.updateControls();
  },

  async prepareEngine(location) {
    // Use Firefox's OpenSearch parser without registering the engine yet.
    // The existing engine (often with the same name) must remain usable while
    // the request is in flight, even if both endpoints are offline.
    const { loadAndParseOpenSearchEngine } = ChromeUtils.importESModule(
      "moz-src:///toolkit/components/search/OpenSearchLoader.sys.mjs"
    );
    const { OpenSearchEngine } = ChromeUtils.importESModule(
      "moz-src:///toolkit/components/search/OpenSearchEngine.sys.mjs"
    );
    const engineData = await loadAndParseOpenSearchEngine(
      Services.io.newURI(location),
      null,
      null
    );
    const engine = new OpenSearchEngine({ engineData });
    const template = engine.getURLOfType("text/html")?.template;
    if (
      !template ||
      new URL(template.replaceAll("{searchTerms}", "test"), location).origin !==
        new URL(location).origin
    ) {
      throw new Error("incompatible-descriptor");
    }
    if (engine.getURLOfType("application/x-suggestions+json")) {
      throw new Error("suggestions-present");
    }
    return engine;
  },

  async replaceEngine(location) {
    const service = this.searchService;
    await service.init();
    const oldId = Services.prefs.getStringPref(this.ID_PREF, "");
    const oldEngine = oldId ? service.getEngineById(oldId) : null;
    const engine = await this.prepareEngine(location);
    // Another preferences window may have changed the selection or removed
    // the engine during the download. Never overwrite that newer decision.
    if (
      Services.prefs.getStringPref(this.ID_PREF, "") !== oldId ||
      (oldId && service.getEngineById(oldId) !== oldEngine)
    ) {
      throw new Error("engine-changed");
    }
    const duplicate = service.getEngineByName(engine.name);
    if (duplicate && duplicate !== oldEngine) {
      throw new Error("duplicate-title");
    }

    const normal = oldEngine && oldEngine === service.defaultEngine;
    const privateDefault = oldEngine && oldEngine === service.defaultPrivateEngine;
    const restoreDefaults = async replacement => {
      if (normal) {
        await service.setDefault(replacement, service.CHANGE_REASON.USER);
      }
      // A shared private default already follows the normal selection.
      if (privateDefault && service.defaultPrivateEngine !== replacement) {
        await service.setDefaultPrivate(replacement, service.CHANGE_REASON.USER);
      }
    };
    if (oldEngine) {
      engine.alias = oldEngine.alias;
      await service.removeEngine(oldEngine, service.CHANGE_REASON.USER);
    }
    try {
      await service.addSearchEngine(engine);
      if (service.getEngineById(engine.id) !== engine) {
        throw new Error("engine-not-registered");
      }
      await restoreDefaults(engine);
    } catch (error) {
      if (service.getEngineById(engine.id) === engine) {
        await service.removeEngine(engine, service.CHANGE_REASON.USER);
      }
      if (oldEngine) {
        // Reuse the local object, including its identity and customizations.
        // Recovering from a registration error must never require the network.
        await service.addSearchEngine(oldEngine);
        await restoreDefaults(oldEngine);
      }
      throw error;
    }
    Services.prefs.setStringPref(this.ID_PREF, engine.id);
    Services.prefs.setStringPref(this.URL_PREF, location);
    this.input.value = this.instanceURL(location);
  },

  async remove() {
    const service = this.searchService;
    await service.init();
    const id = Services.prefs.getStringPref(this.ID_PREF, "");
    const engine = id ? service.getEngineById(id) : null;
    if (!engine) {
      Services.prefs.clearUserPref(this.ID_PREF);
      Services.prefs.clearUserPref(this.URL_PREF);
      this.updateControls();
      return;
    }
    const isDefault = engine === service.defaultEngine;
    const isPrivateDefault = engine === service.defaultPrivateEngine;
    const fallback = service.getEngineById("ddg");
    if ((isDefault || isPrivateDefault) && !fallback) {
      this.setStatus("zen-searxng-no-fallback");
      return;
    }
    if (this.pendingRemove !== id) {
      this.pendingRemove = id;
      this.setStatus(
        isDefault || isPrivateDefault
          ? "zen-searxng-remove-active"
          : "zen-searxng-remove-confirm"
      );
      return;
    }
    this.pendingRemove = false;
    await service.removeEngine(engine, service.CHANGE_REASON.USER);
    if (isDefault) {
      await service.setDefault(fallback, service.CHANGE_REASON.USER);
    }
    if (isPrivateDefault && service.defaultPrivateEngine !== fallback) {
      await service.setDefaultPrivate(fallback, service.CHANGE_REASON.USER);
    }
    Services.prefs.clearUserPref(this.ID_PREF);
    Services.prefs.clearUserPref(this.URL_PREF);
    this.input.value = "";
    this.setStatus("zen-searxng-removed");
    this.updateControls();
  },
};

if (typeof UmbralSearxng === "undefined" && document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => UmbralSearxngSettings.init(), {
    once: true,
  });
} else if (typeof UmbralSearxng === "undefined") {
  UmbralSearxngSettings.init();
}
