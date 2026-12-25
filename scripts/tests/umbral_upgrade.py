# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Restore a synthetic session across two binaries. Both always use the test profile."""
import json
import os
import shutil
import time
from pathlib import Path

from umbral_blocking import HOST, addon, control_server, extension_errors, visit
from umbral_fixture import BIN, ROOT, close, launch, profile, wait_js


def startup(binary):
    proc, driver = launch(binary=binary)
    try:
        driver.set_context("chrome")
        wait_js(driver, "window.gZenStartup?.isReady && window.gBrowserInit?.delayedStartupFinished", 45)
        actual = driver.execute_script('return Services.dirsvc.get("ProfD", Ci.nsIFile).path')
        assert Path(actual) == profile
        return proc, driver
    except Exception:
        close(proc, driver)
        raise


def info(driver):
    return driver.execute_script("""
        return { version: Services.appinfo.version, build: Services.appinfo.appBuildID,
          restored: Services.prefs.getIntPref("browser.startup.page"),
          notify: Services.prefs.getBoolPref("umbral.releases.enabled", false),
          ai: Services.prefs.getBoolPref("umbral.ai.enabled", false),
          strict: Services.prefs.getStringPref("browser.contentblocking.category"),
          tabs: gBrowser.tabContainer.allTabs.map(t => [t.linkedBrowser.currentURI.spec, t.pinned]) };
    """)


def check_profile_data(driver, base, *, create=False):
    # This profile and the origin belong to the local test fixture. Verify that
    # a saved login still works without returning its contents to the test log.
    result = driver.execute_async_script("""
        const [base, create, done] = arguments;
        (async () => {
          const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
          const origin = new URL(base).origin;
          const url = base + "?bookmark";
          const title = "Umbral upgrade fixture";
          const user = "test-user";
          const pass = "synthetic-only";
          if (create) {
            await PlacesUtils.bookmarks.insert({ parentGuid: PlacesUtils.bookmarks.toolbarGuid, url, title });
            const LoginInfo = Components.Constructor("@mozilla.org/login-manager/loginInfo;1",
                                                   Ci.nsILoginInfo, "init");
            await Services.logins.addLoginAsync(new LoginInfo(origin, origin, null,
                                                            user, pass, "username", "password"));
          }
          const saved = await PlacesUtils.bookmarks.fetch({url});
          const entries = await Services.logins.searchLoginsAsync({origin});
          return {
            bookmark: saved?.title === title && saved.parentGuid === PlacesUtils.bookmarks.toolbarGuid,
            login: entries.length === 1 && entries[0].username === user && entries[0].password === pass,
          };
        })().then(done, error => done({ error: error.name }));
    """, [base, create])
    assert result == {"bookmark": True, "login": True}, result
    print("Profile data", json.dumps(result), flush=True)


def check_positions(driver, urls):
    for above in (True, False):
        driver.execute_script("""
          Services.prefs.setBoolPref("zen.view.show-newtab-button-top", arguments[0]);
        """, [above])
        time.sleep(0.35)
        result = driver.execute_script("""
          const tabs = gBrowser.tabContainer.allTabs;
          const visible = gZenWorkspaces.tabboxChildren.filter(node =>
            node.tagName === "tab" && !node.hidden && !node.hasAttribute("zen-empty-tab"));
          const listed = new Set(tabs);
          const expected = arguments[0].map(url => tabs.find(t => t.linkedBrowser.currentURI.spec === url));
          const last = visible.at(-1);
          if (!last || !expected.every(Boolean)) return {missing: true};
          const selectable = [...expected, last].every(tab => {
            gBrowser.selectedTab = tab;
            return gBrowser.selectedTab === tab;
          });
          return { visible: visible.length, selected: selectable,
            complete: visible.every(t => listed.has(t)), pinned: expected[0].pinned,
            unique: listed.size === tabs.length,
            controlsExcluded: !tabs.some(t => t.id === "tabbrowser-arrowscrollbox-periphery") };
        """, [urls])
        assert result.get("visible", 0) >= 3 and all(result.values()), result


def run(url):
    expected = json.loads((ROOT / "package.json").read_text())["version"]
    old = Path(os.environ.get("UMBRAL_OLD_BINARY", BIN))
    if not old.is_file():
        raise FileNotFoundError(old)
    urls = [url + "?tab=" + key for key in ("pin", "alpha", "bravo")]
    with (profile / "user.js").open("a") as out:
        out.write(f'user_pref("network.dns.localDomains","{HOST}");\n')
        out.write('user_pref("browser.startup.page",3);\n')
        # Legacy builds can report usage independently of telemetry. The
        # separate receiver test covers their defaults on loopback.
        out.write('user_pref("datareporting.usage.uploadEnabled",false);\n')
    proc, driver = startup(old)
    try:
        prior = info(driver)
        assert not prior["notify"] and not prior["ai"]
        check_profile_data(driver, url, create=True)
        driver.execute_script("""
          const urls = arguments[0];
          Services.prefs.setStringPref("browser.newtabpage.umbral.shortcuts",
            JSON.stringify([{ name: "Original", url: urls[1] }]));
          for (const [i, url] of urls.entries()) {
            const tab = gBrowser.addTrustedTab(url, { skipAnimation: true });
            if (i === 0) gBrowser.pinTab(tab);
            gBrowser.selectedTab = tab;
          }
        """, [urls])
        wait_js(driver, """gBrowser.tabContainer.allTabs.filter(t =>
            t.linkedBrowser.currentURI.spec.includes("?tab=") &&
            !t.linkedBrowser.webProgress.isLoadingDocument).length === 3""")
        time.sleep(1.5)
        before = info(driver)
        print("Source", json.dumps(before), flush=True)
        addon(driver)
    finally:
        close(proc, driver)

    for i in range(2):
        proc, driver = startup(BIN)
        try:
            after = info(driver)
            print("Reopen", i + 1, json.dumps(after), flush=True)
            assert after["version"] == expected and after["strict"] == "strict"
            assert not after["notify"] and not after["ai"] and after["restored"] == 3
            wait_js(driver, """gBrowser.tabContainer.allTabs.filter(t =>
                t.linkedBrowser.currentURI.spec.includes("?tab=")).length === 3""", 12)
            check_profile_data(driver, url)
            check_positions(driver, urls)
            handles = set(driver.window_handles)
            driver.execute_script("""
                gBrowser.selectedTab = gBrowser.addTrustedTab("about:home", {skipAnimation: true});
            """)
            # Switch Marionette's content target explicitly after programmatic tab selection.
            driver.set_context("content")
            added = set(driver.window_handles) - handles
            assert len(added) == 1, added
            driver.switch_to_window(added.pop())
            wait_js(driver, 'document.querySelector(".shortcut")?.textContent.includes("Original")')
            driver.set_context("chrome")
            item = addon(driver)
            data = visit(driver, url)
            assert data["blocked"] and not extension_errors(driver), data
            print("PASS", i + 1, json.dumps(item), flush=True)
        finally:
            close(proc, driver)


if __name__ == "__main__":
    try:
        with control_server() as base:
            run(base)
    finally:
        shutil.rmtree(profile, ignore_errors=True)
