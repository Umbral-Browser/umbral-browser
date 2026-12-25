# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Verify the shipped files, independently of the archive name or CI input."""

import argparse
import configparser
import hashlib
import io
import json
import re
import sys
import tarfile
import zipfile
from pathlib import Path

from umbral_version import REPO, project_version

UBO = "distribution/extensions/uBlock0@raymondhill.net.xpi"
UBO_SHA256 = "5b74415860456370644bd80f16125e865b0e6c356bb5dfcfb84069967eaa5287"
BASE = "chrome/browser/content/browser/"
MODULES = ("UmbralAIHistoryCore", "UmbralAIHistoryStorage", "UmbralAIHistoryService",
           "UmbralLocalAI", "UmbralLocalAISidebar", "UmbralNetwork", "UmbralRelease",
           "UmbralSiteRules")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def verify_windows_installer(engine):
    """Check Surfer's generated NSIS inputs before distributing a Windows package."""
    brand = (engine / "browser/branding/release/branding.nsi").read_text(encoding="utf-8")
    defines = dict(re.findall(r'^!define\s+(\w+)\s+"([^"]+)"', brand, re.MULTILINE))
    project = f"https://github.com/{REPO}"
    for field, value in {
        "BrandFullName": "Umbral Browser", "URLInfoAbout": project, "HelpLink": project + "/issues",
        "URLUpdateInfo": project + "/releases", "URLManualDownload": project + "/releases",
    }.items():
        require(defines.get(field) == value, f"Unexpected Windows installer value for {field}")
    shared = (engine / "browser/installer/windows/nsis/shared.nsh").read_text(encoding="utf-8")
    # Keep historical registry keys, but use the product name for user-facing values.
    for field in ("DisplayName", "Comments", "Description"):
        require(f'"{field}" "${{BrandFullName}}' in shared and
                f'"{field}" "${{BrandFullNameInternal}}' not in shared,
                f"Windows installer must use Umbral branding for {field}")


def contents(package, platform):
    exe = "zen.exe" if platform == "windows" else "zen"
    files = ("application.ini", "platform.ini", "omni.ja", "browser/omni.ja", exe, UBO, "distribution/policies.json")
    if package.is_dir():
        result = {}
        for name in files:
            with (package / name).open("rb") as stream:
                result[name] = stream.read(4096 if name == exe else -1)
        return result
    if platform == "windows":
        with zipfile.ZipFile(package) as archive:
            roots = [p[:-len("application.ini")] for p in archive.namelist()
                     if p == "application.ini" or p.endswith("/application.ini")]
            require(len(roots) == 1, "Expected a single application.ini in the Windows ZIP")
            entries = archive.namelist()
            for name in files:
                require(entries.count(roots[0] + name) == 1, f"Missing or duplicate {name}")
            return {name: archive.read(roots[0] + name) for name in files}
    result = {}
    with tarfile.open(package, "r|xz") as archive:
        for member in archive:
            if not member.name.startswith("zen/"):
                continue
            name = member.name[4:]
            if name in files:
                require(name not in result and member.isfile(), f"Duplicate or invalid {name}")
                stream = archive.extractfile(member)
                result[name] = stream.read(4096 if name == exe else -1)
    require(set(result) == set(files), f"Missing files: {set(files) - set(result)}")
    return result


def verify(package, platform, version):
    data = contents(package, platform)
    if platform == "windows":
        exe = data["zen.exe"]
        offset = int.from_bytes(exe[60:64], "little")
        require(exe[:2] == b"MZ" and offset >= 64 and
                exe[offset:offset+6] == b"PE\0\0\x64\x86", "Expected an x86-64 PE executable")
    else:
        exe = data["zen"]
        require(exe.startswith(b"\x7fELF\x02\x01") and exe[18:20] == b"\x3e\0",
                "Expected an x86-64 ELF executable")

    ini = configparser.ConfigParser(interpolation=None)
    ini.read_string(data["application.ini"].decode("utf-8-sig"))
    ini.read_string(data["platform.ini"].decode("utf-8-sig"))
    app = ini["App"]
    require(app["Version"] == version, f"application.ini has {app['Version']}, expected {version}")
    require(re.fullmatch(r"[0-9]{14}", app["BuildID"]), "Missing build ID")
    require(ini.get("Build", "BuildID", fallback=None) == app["BuildID"], "Build ID mismatch in platform.ini")
    require(app.get("SourceRepository") == "https://github.com/" + REPO, "Unexpected source repository")
    require(json.loads(data["distribution/policies.json"])["policies"]["DisableAppUpdate"] is True,
            "The application updater must stay disabled")
    require(hashlib.sha256(data[UBO]).hexdigest() == UBO_SHA256, "Unexpected uBlock Origin bundle")
    with zipfile.ZipFile(io.BytesIO(data[UBO])) as xpi:
        require(xpi.testzip() is None and {"META-INF/mozilla.rsa", "META-INF/mozilla.sf"} <= set(xpi.namelist()),
                "Missing Mozilla signature files in the original extension")
    with zipfile.ZipFile(io.BytesIO(data["omni.ja"])) as core:
        constants = core.read("modules/AppConstants.sys.mjs").decode()
        for key in ("MOZ_APP_VERSION", "MOZ_APP_VERSION_DISPLAY"):
            match = re.search(r'\b' + key + r':\s*"([^"]+)"', constants)
            require(match and match[1] == version, f"{key} does not match {version}")
        require(b"homepageReads" in core.read("moz-src/browser/components/protections/PrivacyMetricsService.sys.mjs"),
                "Missing shared privacy statistics")
        nav = core.read("chrome/toolkit/content/global/elements/moz-page-nav.css")
        require(b"var(--page-nav-heading-logo," in nav, "Settings header cannot use the Umbral icon")
        manager = core.read("modules/AddonManager.sys.mjs")
        require(b"APP_VERSION: aAppVersion || Services.appinfo.platformVersion" in manager and
                b"CURRENT_APP_VERSION: Services.appinfo.platformVersion" in manager,
                "Extension compatibility must use the Gecko version")
        database = core.read("modules/addons/XPIDatabase.sys.mjs")
        provider = core.read("modules/addons/XPIProvider.sys.mjs")
        require(b"oldAddon.rootURI !== xpiState.rootURI" in database and
                b"!aNewAddon.sourceBundle" in database and b"xpiState.rootURI !== root" in provider,
                "Missing the staged extension relocation fix")
        session = json.loads(core.read("moz-src/browser/components/sessionstore/session.schema.json"))["definitions"]
        require("zenWorkspace" in session["tab"]["properties"] and
                "spaces" in session["window"]["properties"] and
                "splitView" in session["tabGroup"]["properties"],
                "Missing workspace session types")
        toolbar = core.read("moz-src/browser/components/customizableui/CustomizableUI.sys.mjs")
        require(b"umbral-browser-chrome" in toolbar and b"this.#target.scrollWidth" in toolbar,
                "Missing the full-width toolbar overflow fix")
        require(b'!aNode.ownerDocument.documentElement.hasAttribute("umbral-browser-chrome")' in toolbar,
                "Missing the toolbar insertion fix")
        storage = core.read("modules/ExtensionStorageIDB.sys.mjs")
        require(all(marker in storage for marker in (
            b"operation.onsuccess", b"store.openCursor(key)", b"getAllKeys()", b"request(store.clear())"
        )),
                "Missing the extension storage transaction fix")
    with zipfile.ZipFile(io.BytesIO(data["browser/omni.ja"])) as browser:
        for name in MODULES:
            require(browser.read(BASE + name + ".sys.mjs"), f"Missing {name}")
        tabs = browser.read(BASE + "tabbrowser/tabs.mjs").decode()
        require("unpinnedChildren.pop()" not in tabs and
                re.search(r'filter\(\s*child\s*=>\s*child\.id\s*!==\s*"tabbrowser-arrowscrollbox-periphery"', tabs),
                "Last tab fix missing")
        logo = "chrome://branding/content/icon128.png"
        markers = {
            "chrome/browser/skin/classic/browser/preferences/zen-preferences.css": ("--page-nav-heading-logo", logo),
            BASE + "UmbralAIHistoryCore.sys.mjs": ("removeForRecovery", "expectedGeneration"),
            BASE + "UmbralLocalAISidebar.sys.mjs": ("umbral-ai-history-delete-marked", "removeForRecovery"),
            BASE + "parent/ext-browserAction.js": ("node.documentGlobal.gBrowser?.selectedTab",),
            BASE + "preferences/preferences.xhtml": ("umbralAIHistoryPolicy", "umbralReleaseEnabled", "umbralOllamaCheck", "umbralSiteHost"),
            BASE + "preferences/zen-settings.js": (
                "instanceURL", "checkOllama", "gUmbralSettings",
                "loadAndParseOpenSearchEngine", "addSearchEngine(oldEngine)"),
            BASE + "zen-components/ZenWelcome.mjs": ("zen-welcome-release-check", "onWelcomeFinished()"),
            BASE + "UmbralBrowserChrome.mjs": (
                "onWelcomeFinished()", "#placeExtensionActions",
                "#zen-sidebar-top-buttons > .titlebar-buttonbox-container"),
            "modules/zen/ZenVerticalTabsManager.mjs": (
                '!document.documentElement.hasAttribute("umbral-browser-chrome")',),
            BASE + "zen-styles/zen-tabs.css": (":not([umbral-browser-chrome])",),
            BASE + "umbral-version.js": ("Services.appinfo.version", "Services.appinfo.platformVersion", "ZEN_BASE"),
            BASE + "umbral-version.html": ("browser/zen-about.ftl", "about:preferences#umbral", "zen-styles/zen-tokens.css", logo),
            BASE + "umbral-version.css": ("--umbral-version-measure",),
            BASE + "zen-styles/zen-tokens.css": (
                "--umbral-version-measure: 620px;", "--umbral-notice-shadow:",
                "--umbral-urlbar-min-width:", "--umbral-welcome-preview-height:",
            ),
            BASE + "zen-components/windows/zen-about.xhtml": (REPO + "/issues", "about:preferences#privacy", logo),
            BASE + "zen-components/windows/zen-about.js": ("umbral-about-engines", 'isAllowed("appUpdate")'),
            BASE + "zen-components/windows/zen-settings-window.xhtml": (
                "umbral-settings-current-version", "open-umbral-settings", "open-umbral-ai-settings"),
            BASE + "zen-components/windows/settings/ZenSettingsWindow.mjs": ("paneUmbral", "paneUmbralAI"),
            BASE + "ZenStartup.mjs": ("scheduleUmbralCheck", "scheduleHistoryRetention"),
            BASE + "ZenPreloadedScripts.js": ("umbral.ai.enabled", "UmbralLocalAISidebar.sys.mjs"),
            "modules/AboutNewTabRedirector.sys.mjs": ("AboutNewTabResourceMapping.init()",),
            "actors/AboutNewTabParent.sys.mjs": ("UmbralHome:UpdateShortcut",),
            "actors/AboutNewTabChild.sys.mjs": ("_umbralHomeNeedsRefresh", "#onL10nSourcesChanged"),
            BASE + "zen-styles/umbral-browser-chrome.css": (
                "--umbral-pane-urlbar", "var(--umbral-urlbar-min-width)",
                "[zen-window-buttons-reversed] #nav-bar > .titlebar-buttonbox-container"),
            "actors/ZenBrowserToolbarChild.sys.mjs": ("SAMPLE_TOP_OFFSET", "backdropFilter"),
            "actors/ZenContentHandlerChild.sys.mjs": ("Umbral:ReadDraftText",),
            "actors/UmbralCosmeticChild.sys.mjs": ("data-ad-status",),
            "defaults/preferences/firefox.js": ('pref("umbral.releases.enabled", false);',
                                                'pref("app.update.url", "", locked);',
                                                'pref("datareporting.policy.dataSubmissionEnabled", false, locked);',
                                                'pref("datareporting.healthreport.uploadEnabled", false, locked);',
                                                'pref("datareporting.usage.uploadEnabled", false, locked);',
                                                'pref("toolkit.telemetry.enabled", false, locked);',
                                                'pref("services.sync.engine.spaces", false);',
                                                'pref("zen.spaces-sync.normal-tabs", false);',
                                                'pref("umbral.cosmetic.hosts", "");'),
        }
        for locale in ("en-US", "es-ES"):
            markers[f"localization/{locale}/browser/preferences/zen-preferences.ftl"] = (
                "umbral-release-notice", "umbral-ai-history-confirm", "umbral-sites-add", "umbral-ollama-check",
                "umbral-ai-history-warning-marked", "umbral-ai-history-delete-marked")
            markers[f"localization/{locale}/browser/zen-about.ftl"] = ("umbral-version-number", "umbral-about-engines")
            markers[f"localization/{locale}/browser/zen-settings.ftl"] = ("umbral-window-versions", "umbral-window-model-history")
            markers[f"localization/{locale}/browser/zen-welcome.ftl"] = ("zen-welcome-release-check",)
            for root in ("localization", "chrome/browser/builtin-addons/newtab/prerendered/l10n"):
                markers[f"{root}/{locale}/browser/umbralHome.ftl"] = (
                    "umbral-home-tracker-current", "umbral-home-ublock-active", "umbral-home-shortcuts")
        for file, required in markers.items():
            text = browser.read(file).decode()
            for item in required:
                require(item in text, f"{item!r} missing in {file}")
    return {"platform": platform, "version": version, "build": app["BuildID"], "package": str(package)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("package", type=Path, help="Linux tar.xz, Windows ZIP, or extracted application directory")
    parser.add_argument("--platform", required=True, choices=["linux", "windows"])
    parser.add_argument("--expect")
    parser.add_argument("--installer-source", type=Path, help="Gecko source tree with the generated Windows installer")
    args = parser.parse_args()
    if args.installer_source:
        if args.platform != "windows":
            parser.error("--installer-source requires --platform windows")
        verify_windows_installer(args.installer_source)
    print(json.dumps(verify(args.package, args.platform, project_version(expected=args.expect))))


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, zipfile.BadZipFile, configparser.Error, tarfile.TarError) as error:
        sys.exit(f"Umbral package check failed: {error}")
