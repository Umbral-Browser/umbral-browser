# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Opt-in live check against GitHub from two normal windows and one private window."""
import json
import os
import shutil
import time

from umbral_fixture import close, launch, open_window, profile, wait_js


def watch(driver):
    driver.set_context("chrome")
    wait_js(driver, "window.gZenStartup?.isReady")
    driver.execute_script("""
        const target = "https://api.github.com/repos/Umbral-Browser/umbral-browser/releases/latest";
        window.umbralCheckLog = [];
        const record = subject => {
          const channel = subject.QueryInterface(Ci.nsIHttpChannel);
          if (channel.URI.spec === target) {
            window.umbralCheckLog.push({
              method: channel.requestMethod,
              private: channel.loadInfo.originAttributes.privateBrowsingId,
            });
          }
        };
        Services.obs.addObserver(record, "http-on-modify-request");
        window.addEventListener("unload", () =>
          Services.obs.removeObserver(record, "http-on-modify-request"), {once: true});
    """)


def main():
    if os.environ.get("UMBRAL_TEST_GITHUB") != "1":
        raise SystemExit("Set UMBRAL_TEST_GITHUB=1 to allow one GitHub version lookup")
    proc, driver = launch()
    try:
        watch(driver)
        first = driver.current_chrome_window_handle
        open_window(driver)
        open_window(driver, private=True)
        driver.set_context("content")
        driver.navigate("about:preferences#umbral")
        wait_js(driver, """document.getElementById("umbralReleaseStatus")?.dataset.l10nId ===
            "umbral-release-private" && document.getElementById("umbralReleaseCheck").disabled""")
        driver.set_context("chrome")
        driver.switch_to_window(first)
        time.sleep(48)
        assert not driver.execute_script('return Services.prefs.prefHasUserValue("umbral.releases.lastAttempt")')
        assert driver.execute_script("return window.umbralCheckLog") == []
        print("PASS: no automatic request before consent, private check unavailable", flush=True)
        driver.execute_script("""
            Services.prefs.setBoolPref("umbral.releases.enabled", true);
            for (const w of Services.wm.getEnumerator("navigator:browser")) {
                w.gZenStartup.scheduleUmbralCheck();
            }
        """)
        start = time.monotonic()
        wait_js(driver, "window.umbralCheckLog.length > 0", timeout=75)
        elapsed = time.monotonic() - start
        assert elapsed >= 42, elapsed
        time.sleep(9)
        calls = driver.execute_script("return window.umbralCheckLog")
        assert calls == [{"method": "GET", "private": 0}], calls
        last = driver.execute_script('return Services.prefs.getStringPref("umbral.releases.lastAttempt")')
        assert int(last) > 0
        print("PASS: shared scheduled check", round(elapsed, 2), json.dumps(calls), flush=True)
    finally:
        close(proc, driver)

    proc, driver = launch()
    try:
        watch(driver)
        time.sleep(48)
        assert driver.execute_script("return window.umbralCheckLog") == []
        assert driver.execute_script('return Services.prefs.getStringPref("umbral.releases.lastAttempt")') == last
        print("PASS: restart within the same day does not repeat the lookup", flush=True)
    finally:
        close(proc, driver)


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(profile, ignore_errors=True)
