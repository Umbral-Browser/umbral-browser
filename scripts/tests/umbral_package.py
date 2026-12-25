# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Exercise package guards without requiring a Gecko build or a network connection."""
import io
import json
import shutil
import sys
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

from umbral_build_ui import ui_build_id
from umbral_package_startup import check_identity
from umbral_version import REPO, check_engine, check_import, project_version, stable
from verify_umbral_package import BASE, MODULES, UBO, verify, verify_windows_installer


def archive(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as package:
        for name, content in files.items():
            package.writestr(name, content)
    return out.getvalue()


def sample(platform, version):
    """Use real Umbral modules, locales, policies and signed XPI with synthetic headers."""
    browser = {
        BASE + name + ".sys.mjs": (ROOT / "src/zen/common/modules" / (name + ".sys.mjs")).read_bytes()
        for name in MODULES
    }
    browser.update({
        BASE + "parent/ext-browserAction.js": "node.documentGlobal.gBrowser?.selectedTab",
        BASE + "tabbrowser/tabs.mjs": 'filter(child => child.id !== "tabbrowser-arrowscrollbox-periphery")',
        BASE + "preferences/preferences.xhtml": "umbralAIHistoryPolicy umbralReleaseEnabled umbralOllamaCheck umbralSiteHost",
        BASE + "preferences/zen-settings.js": (ROOT / "src/browser/components/preferences/zen-settings.js").read_bytes(),
        BASE + "UmbralBrowserChrome.mjs": (ROOT / "src/zen/common/modules/UmbralBrowserChrome.mjs").read_bytes(),
        "modules/zen/ZenVerticalTabsManager.mjs": (
            ROOT / "src/zen/common/modules/ZenVerticalTabsManager.mjs").read_bytes(),
        BASE + "zen-styles/zen-tabs.css": (ROOT / "src/zen/tabs/zen-tabs.css").read_bytes(),
        BASE + "zen-components/ZenWelcome.mjs": (ROOT / "src/zen/welcome/ZenWelcome.mjs").read_bytes(),
        BASE + "umbral-version.css": (ROOT / "src/zen/common/umbral-version.css").read_bytes(),
        BASE + "zen-styles/zen-tokens.css": (ROOT / "src/zen/common/styles/zen-tokens.css").read_bytes(),
        "chrome/browser/skin/classic/browser/preferences/zen-preferences.css":
            (ROOT / "src/browser/themes/shared/preferences/zen-preferences.css").read_bytes(),
        BASE + "umbral-version.html": (ROOT / "src/zen/common/umbral-version.html").read_bytes(),
        BASE + "zen-components/windows/zen-about.xhtml": (ROOT / "src/zen/about/zen-about.inc.xhtml").read_bytes(),
        BASE + "zen-components/windows/zen-about.js": (ROOT / "src/zen/about/zen-about.js").read_bytes(),
        BASE + "zen-components/windows/zen-settings-window.xhtml": (ROOT / "src/zen/settings/panes/general.inc.xhtml").read_bytes(),
        BASE + "zen-components/windows/settings/ZenSettingsWindow.mjs": (ROOT / "src/zen/settings/ZenSettingsWindow.mjs").read_bytes(),
        BASE + "umbral-version.js": (ROOT / "src/zen/common/umbral-version.js").read_bytes(),
        BASE + "ZenStartup.mjs": (ROOT / "src/zen/common/modules/ZenStartup.mjs").read_bytes(),
        BASE + "ZenPreloadedScripts.js": (ROOT / "src/zen/common/ZenPreloadedScripts.js").read_bytes(),
        BASE + "zen-styles/umbral-browser-chrome.css": (
            ROOT / "src/zen/common/styles/umbral-browser-chrome.css").read_bytes(),
        "actors/ZenBrowserToolbarChild.sys.mjs": (
            ROOT / "src/zen/browser-toolbar/actors/ZenBrowserToolbarChild.sys.mjs").read_bytes(),
        "modules/AboutNewTabRedirector.sys.mjs": "AboutNewTabResourceMapping.init()",
        "actors/AboutNewTabParent.sys.mjs": "UmbralHome:UpdateShortcut",
        "actors/AboutNewTabChild.sys.mjs": "_umbralHomeNeedsRefresh #onL10nSourcesChanged",
        "actors/ZenContentHandlerChild.sys.mjs": (ROOT / "src/zen/common/actors/ZenContentHandlerChild.sys.mjs").read_bytes(),
        "actors/UmbralCosmeticChild.sys.mjs": (ROOT / "src/zen/common/actors/UmbralCosmeticChild.sys.mjs").read_bytes(),
        "defaults/preferences/firefox.js": (
            'pref("umbral.releases.enabled", false);\npref("app.update.url", "", locked);\n'
            'pref("datareporting.policy.dataSubmissionEnabled", false, locked);\n'
            'pref("datareporting.healthreport.uploadEnabled", false, locked);\n'
            'pref("datareporting.usage.uploadEnabled", false, locked);\n'
            'pref("toolkit.telemetry.enabled", false, locked);\n'
            'pref("services.sync.engine.spaces", false);\npref("zen.spaces-sync.normal-tabs", false);\n'
            'pref("umbral.cosmetic.hosts", "");'
        ),
    })
    for lang in ("en-US", "es-ES"):
        path = ROOT / "locales" / lang / "browser/browser"
        browser[f"localization/{lang}/browser/preferences/zen-preferences.ftl"] = (
            path / "preferences/zen-preferences.ftl"
        ).read_bytes()
        for name in ("zen-about", "zen-settings"):
            browser[f"localization/{lang}/browser/{name}.ftl"] = (path / f"{name}.ftl").read_bytes()
        browser[f"localization/{lang}/browser/umbralHome.ftl"] = (path / "umbralHome.ftl").read_bytes()
        home = ROOT / "src/browser/extensions/newtab/prerendered/l10n" / lang / "browser/umbralHome.ftl"
        browser[f"chrome/browser/builtin-addons/newtab/prerendered/l10n/{lang}/browser/umbralHome.ftl"] = home.read_bytes()
        if lang == "es-ES":
            path = path.parent
        browser[f"localization/{lang}/browser/zen-welcome.ftl"] = (path / "zen-welcome.ftl").read_bytes()
    core = {
        "modules/AppConstants.sys.mjs": f'MOZ_APP_VERSION: "{version}", MOZ_APP_VERSION_DISPLAY: "{version}"',
        "moz-src/browser/components/protections/PrivacyMetricsService.sys.mjs": "homepageReads",
        "moz-src/browser/components/sessionstore/session.schema.json": json.dumps({"definitions": {
            name: {"properties": {field: {}}}
            for name, field in (("tab", "zenWorkspace"), ("window", "spaces"), ("tabGroup", "splitView"))
        }}),
        "moz-src/browser/components/customizableui/CustomizableUI.sys.mjs":
            'this.#target.scrollWidth !aNode.ownerDocument.documentElement.hasAttribute("umbral-browser-chrome")',
        "chrome/toolkit/content/global/elements/moz-page-nav.css": "var(--page-nav-heading-logo, fallback)",
        "modules/AddonManager.sys.mjs": ("APP_VERSION: aAppVersion || Services.appinfo.platformVersion "
                                         "CURRENT_APP_VERSION: Services.appinfo.platformVersion"),
        "modules/ExtensionStorageIDB.sys.mjs": (
            "operation.onsuccess store.openCursor(key) getAllKeys() request(store.clear())"
        ),
        "modules/addons/XPIDatabase.sys.mjs": "oldAddon.rootURI !== xpiState.rootURI !aNewAddon.sourceBundle",
        "modules/addons/XPIProvider.sys.mjs": "xpiState.rootURI !== root",
    }
    files = {
        "application.ini": (
            f"[App]\nVersion={version}\nBuildID=20261224010203\nSourceRepository=https://github.com/{REPO}\n"
        ).encode(),
        "platform.ini": b"[Build]\nBuildID=20261224010203\n",
        "omni.ja": archive(core),
        "browser/omni.ja": archive(browser),
        UBO: (ROOT / "src/browser/app" / UBO).read_bytes(),
        "distribution/policies.json": (ROOT / "src/browser/app/distribution/policies.json").read_bytes(),
    }
    if platform == "windows":
        files["zen.exe"] = b"MZ" + bytes(58) + (64).to_bytes(4, "little") + b"PE\0\0\x64\x86"
    else:
        files["zen"] = b"\x7fELF\x02\x01" + bytes(12) + b"\x3e\0"
    return files


class PackageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.version = project_version()

    def test_unattended_build_checks_patch_count(self):
        patches = self.root / "src" / "components"
        patches.mkdir(parents=True)
        (patches / "test.patch").touch()
        with self.assertRaisesRegex(ValueError, "npm run import"):
            check_import(self.root)
        (self.root / ".surfer").mkdir()
        (self.root / ".surfer/patchCount").write_text("1")
        check_import(self.root)
        (patches / "additional.patch").touch()
        with self.assertRaisesRegex(ValueError, "1 imported patches, 2 in src"):
            check_import(self.root)

    def test_ui_build_preserves_native_identity(self):
        with self.assertRaisesRegex(ValueError, "npm run build"):
            ui_build_id(self.root, self.version)
        binary = self.root / "dist/bin"
        binary.mkdir(parents=True)
        build = "20261224010203"
        (self.root / "buildid.txt").write_text(build + "\n")
        (binary / "application.ini").write_text(f"[App]\nVersion={self.version}\nBuildID={build}\n")
        (binary / "platform.ini").write_text("[Build]\nBuildID=" + build)
        self.assertEqual(ui_build_id(self.root, self.version), build)
        native = self.root / "toolkit/library/buildid.cpp"
        native.parent.mkdir(parents=True)
        native.write_text(f'extern const char gToolkitBuildID[] SECTION_NAME_ATTRIBUTE = "{build}";')
        self.assertEqual(ui_build_id(self.root, self.version), build)
        native.write_text('extern const char gToolkitBuildID[] = "20261224020304";')
        with self.assertRaisesRegex(ValueError, "engine ID"):
            ui_build_id(self.root, self.version)
        native.unlink()
        with self.assertRaisesRegex(ValueError, "npm run build"):
            ui_build_id(self.root, "1.26b")
        (self.root / "buildid.txt").write_text("20261224020304")
        with self.assertRaisesRegex(ValueError, "npm run build"):
            ui_build_id(self.root, self.version)
        (self.root / "buildid.txt").write_text(build)
        (binary / "platform.ini").write_text("[Build]\nBuildID=20261224020304\n")
        with self.assertRaisesRegex(ValueError, "npm run build"):
            ui_build_id(self.root, self.version)

    def test_version_consistency(self):
        for name in ("package.json", "package-lock.json", "surfer.json"):
            shutil.copyfile(ROOT / name, self.root / name)
        for invalid in ("1.26b", "1.0", "1.0.3", "01.0.4", "v2.0.0", "2.0.0-rc", "2.0.0\n"):
            with self.assertRaises(ValueError):
                stable(invalid)
        with self.assertRaises(ValueError):
            project_version(self.root, tag="v1.0.0")
        with self.assertRaises(ValueError):
            project_version(self.root, expected="1.0.0-test")
        project_version(self.root, update="42.5.7")
        self.assertEqual(project_version(self.root, tag="v42.5.7"), "42.5.7")
        path = self.root / "package.json"
        data = json.loads(path.read_text())
        data["version"] = "42.5.6"
        path.write_text(json.dumps(data))
        with self.assertRaisesRegex(ValueError, "Version mismatch"):
            project_version(self.root)
        engine = self.root / "browser/config"
        engine.mkdir(parents=True)
        for name in ("version.txt", "version_display.txt"):
            (engine / name).write_text(self.version + "\n")
        check_engine(self.root, self.version)
        (engine / "version_display.txt").write_text("1.26b")
        with self.assertRaises(ValueError):
            check_engine(self.root, self.version)

    def test_windows_branding(self):
        branding = self.root / "browser/branding/release/branding.nsi"
        shared = self.root / "browser/installer/windows/nsis/shared.nsh"
        for path in (branding, shared):
            path.parent.mkdir(parents=True, exist_ok=True)
        project = f"https://github.com/{REPO}"
        definitions = {
            "BrandFullName": "Umbral Browser", "BrandFullNameInternal": "Zen Browser",
            "URLInfoAbout": project, "HelpLink": project + "/issues",
            "URLUpdateInfo": project + "/releases", "URLManualDownload": project + "/releases",
        }
        branding.write_text("".join(f'!define {k} "{v}"\n' for k, v in definitions.items()))
        shared.write_text('''"DisplayName" "${BrandFullName}"
"Description" "${BrandFullName}"
"Comments" "${BrandFullName}"''')
        verify_windows_installer(self.root)
        shared.write_text(shared.read_text().replace("BrandFullName", "BrandFullNameInternal", 1))
        with self.assertRaisesRegex(ValueError, "DisplayName"):
            verify_windows_installer(self.root)
        branding.write_text(branding.read_text().replace(project, "https://example.invalid"))
        with self.assertRaisesRegex(ValueError, "URLInfoAbout"):
            verify_windows_installer(self.root)

    def test_windows_zip_and_extracted_installer(self):
        files = sample("windows", self.version)
        package = self.root / "browser.zip"
        package.write_bytes(archive({"zen/" + name: data for name, data in files.items()}))
        self.assertEqual(verify(package, "windows", self.version)["version"], self.version)
        core = self.root / "core"
        for name, data in files.items():
            target = core / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        verify(core, "windows", self.version)
        check_identity(core, self.version, f"{self.version}_20261224010203/20261224010203")
        with self.assertRaisesRegex(ValueError, "Started"):
            check_identity(core, self.version, f"{self.version}_20261224010101/20261224010101")
        with zipfile.ZipFile(io.BytesIO(files["omni.ja"])) as jar:
            old_storage = {name: jar.read(name) for name in jar.namelist()}
        with zipfile.ZipFile(io.BytesIO(files["browser/omni.ja"])) as jar:
            old_history = {name: jar.read(name) for name in jar.namelist()}
        stale_search = old_history.copy()
        stale_search[BASE + "preferences/zen-settings.js"] = "instanceURL checkOllama gUmbralSettings"
        stale_controls = old_history.copy()
        stale_controls[BASE + "UmbralBrowserChrome.mjs"] = "onWelcomeFinished() #placeExtensionActions"
        stale_css = old_history.copy()
        stale_css[BASE + "zen-styles/umbral-browser-chrome.css"] = (
            "--umbral-pane-urlbar var(--umbral-urlbar-min-width)")
        stale_reporting = old_history.copy()
        pref_file = "defaults/preferences/firefox.js"
        stale_reporting[pref_file] = stale_reporting[pref_file].replace(
            b'pref("datareporting.usage.uploadEnabled", false, locked);',
            b'pref("datareporting.usage.uploadEnabled", true);')
        old_history[BASE + "UmbralAIHistoryCore.sys.mjs"] = "previous history implementation"
        toolbar = "moz-src/browser/components/customizableui/CustomizableUI.sys.mjs"
        old_toolbar = old_storage.copy()
        old_toolbar[toolbar] = "sidebar"
        stale_toolbar = old_storage.copy()
        stale_toolbar[toolbar] = "umbral-browser-chrome this.#target.scrollWidth"
        old_storage["modules/ExtensionStorageIDB.sys.mjs"] = "await cursor.continue()"
        for name, data, message in (
            ("platform.ini", b"[Build]\nBuildID=20261224010101\n", "Build ID mismatch"),
            ("browser/omni.ja", archive(stale_search), "loadAndParseOpenSearchEngine"),
            ("browser/omni.ja", archive(stale_controls), "zen-sidebar-top-buttons"),
            ("browser/omni.ja", archive(stale_css), "zen-window-buttons-reversed"),
            ("browser/omni.ja", archive(stale_reporting), "datareporting.usage.uploadEnabled"),
            ("browser/omni.ja", archive(old_history), "removeForRecovery"),
            ("omni.ja", archive(old_storage), "extension storage"),
            ("omni.ja", archive(old_toolbar), "toolbar overflow"),
            ("omni.ja", archive(stale_toolbar), "toolbar insertion"),
            ("application.ini", files["application.ini"].replace(self.version.encode(), b"1.26b"), "application.ini"),
            (UBO, b"wrong", "uBlock"),
            ("zen.exe", b"MZ" + bytes(120), "PE"),
            ("distribution/policies.json", b'{"policies":{"DisableAppUpdate":false}}', "updater"),
            ("omni.ja", archive({"modules/AppConstants.sys.mjs": 'MOZ_APP_VERSION: "1.0.0"'}), "MOZ_APP_VERSION"),
        ):
            with self.subTest(name=name, expected=message):
                (core / name).write_bytes(data)
                with self.assertRaisesRegex(ValueError, message):
                    verify(core, "windows", self.version)
                (core / name).write_bytes(files[name])
        (core / "distribution/policies.json").unlink()
        with self.assertRaises(FileNotFoundError):
            verify(core, "windows", self.version)
        (core / "distribution/policies.json").write_bytes(files["distribution/policies.json"])
        (core / "browser/omni.ja").write_bytes(archive({}))
        with self.assertRaises(KeyError):
            verify(core, "windows", self.version)

    def test_linux_tar(self):
        package = self.root / "browser.tar.xz"
        with tarfile.open(package, "w:xz", preset=0) as tar:
            for name, content in sample("linux", self.version).items():
                entry = tarfile.TarInfo("zen/" + name)
                entry.size = len(content)
                tar.addfile(entry, io.BytesIO(content))
        self.assertEqual(verify(package, "linux", self.version)["version"], self.version)
        with self.assertRaisesRegex(ValueError, "expected 1.0.0"):
            verify(package, "linux", "1.0.0")


if __name__ == "__main__":
    unittest.main()
