# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Time synchronous sidebar setup. Never open a chat or contact a model."""
import json
import os
import time
from statistics import median

from umbral_environment import copy_benchmark_fixture
from umbral_fixture import close, launch, profile, wait_js


def measure(driver):
    driver.set_context("chrome")
    wait_js(driver, "window.gZenStartup?.isReady && window.gBrowserInit?.delayedStartupFinished", 45)
    # Keep the settling period and the state checks outside the timed sections.
    time.sleep(2.5)
    result = driver.execute_script("""
        const pref = "umbral.ai.enabled";
        const panel = document.getElementById("umbral-ai-sidebar");
        const state = () => ({
            enabled: Services.prefs.getBoolPref(pref, false),
            controller: !!window.gUmbralLocalAISidebar,
            nodes: panel.getElementsByTagName("*").length,
            menu: document.querySelectorAll("#umbral-ai-history-menu").length,
            toggleHidden: document.getElementById("umbral-ai-sidebar-toggle").hidden,
        });
        const start = state();
        const t = performance.now();
        Services.prefs.setBoolPref(pref, true);
        const first = performance.now() - t;
        return {start, first, active: state(), build: Services.appinfo.appBuildID};
    """)
    start, active = result["start"], result["active"]
    assert not start["enabled"] and not start["controller"] and not start["menu"] and start["toggleHidden"], start
    assert active["enabled"] and active["controller"] and not active["toggleHidden"], active
    assert active["nodes"] > start["nodes"] and active["menu"] == 1, active
    time.sleep(0.5)
    result.update(driver.execute_script("""
        const pref = "umbral.ai.enabled";
        Services.prefs.setBoolPref(pref, false);
        const t = performance.now();
        Services.prefs.setBoolPref(pref, true);
        const again = performance.now() - t;
        const reenabledCount = document.querySelectorAll("#umbral-ai-history-menu").length;
        Services.prefs.setBoolPref(pref, false);
        const off = document.getElementById("umbral-ai-sidebar-toggle").hidden;
        return {again, reenabledCount, off};
    """))
    assert result["off"] and result["reenabledCount"] == 1, result
    return result


def main():
    if template := os.environ.get("UMBRAL_BENCH_TEMPLATE"):
        copy_benchmark_fixture(template, profile)
    with (profile / "user.js").open("a") as out:
        out.write('user_pref("datareporting.usage.uploadEnabled", false);\n')
        out.write('user_pref("umbral.ai.enabled", false);\n')
        out.write('user_pref("browser.startup.page", 1);\n')

    samples = []
    for index in range(8):
        proc, driver = launch()
        try:
            sample = measure(driver)
            print(json.dumps(sample), flush=True)
            if index:  # Exclude one warm-up launch from both medians.
                samples.append(sample)
        finally:
            close(proc, driver)

    medians = {k: round(median(row[k] for row in samples), 3) for k in ("first", "again")}
    print(json.dumps({"result": "PASS", "n": len(samples), "operation": "togglePrefSynchronous", "mediansMs": medians}))


if __name__ == "__main__":
    main()
