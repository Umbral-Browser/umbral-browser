# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Measure a disposable Linux browser, checking protection after the timed intervals."""
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote

import psutil

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "engine/testing/marionette/client"))
sys.path.insert(0, str(ROOT / "scripts/tests"))
from marionette_driver.marionette import Marionette
from umbral_blocking import HOST, addon, control_server, extension_errors, visit
from umbral_environment import copy_benchmark_fixture, test_environment

BIN = os.environ.get("UMBRAL_BENCH_BINARY", str(ROOT / "engine/obj-x86_64-pc-linux-gnu/dist/bin/zen"))
REPEATS = int(os.environ.get("UMBRAL_PERF_REPEATS", "3"))
SETTLE_SECONDS = float(os.environ.get("UMBRAL_PERF_SETTLE", "2"))
IDLE_SECONDS = float(os.environ.get("UMBRAL_PERF_IDLE", "10"))
TEMPLATE = os.environ.get("UMBRAL_BENCH_TEMPLATE")
REUSE = os.environ.get("UMBRAL_BENCH_REUSE") == "1"
PAGE = os.environ.get("UMBRAL_BENCH_PAGE", "about:home")
NATURAL = os.environ.get("UMBRAL_BENCH_NATURAL") == "1"
STARTUP_METRIC = "startup_to_window_s" if NATURAL else "startup_to_home_s"


def proc_stats(root_pid):
    root = psutil.Process(root_pid)
    rss = pss = 0
    cpu = {}
    for process in [root] + root.children(recursive=True):
        try:
            memory = process.memory_full_info()
            rss += memory.rss
            pss += memory.pss
            times = process.cpu_times()
            cpu[(process.pid, process.create_time())] = times.user + times.system
        except psutil.NoSuchProcess:
            continue
    return rss, pss, cpu


def cpu_percent(before, after, duration):
    # A content process that exited between samples must not subtract its
    # entire lifetime's CPU time. Short-lived workers can still be missed.
    delta = sum(after[p] - before[p] for p in before.keys() & after.keys())
    return round(delta * 100 / duration, 2)


def initialize(profile):
    if TEMPLATE:
        copy_benchmark_fixture(TEMPLATE, profile)
    (profile / "user.js").write_text("\n".join([
        'user_pref("datareporting.usage.uploadEnabled", false);',
        'user_pref("zen.welcome-screen.seen", true);',
        'user_pref("remote.prefs.recommended", false);',
        'user_pref("marionette.port", 0);',
        'user_pref("browser.startup.page", 1);',
        'user_pref("browser.startup.homepage", "about:home");',
        'user_pref("browser.shell.checkDefaultBrowser", false);',
        f'user_pref("network.dns.localDomains", "{HOST}");',
    ]) + "\n")


def connect(proc, profile):
    port_file = profile / "MarionetteActivePort"
    until = time.monotonic() + 90
    while time.monotonic() < until:
        if proc.poll() is not None:
            raise RuntimeError(f"browser exited {proc.returncode}")
        try:
            driver = Marionette(host="127.0.0.1", port=int(port_file.read_text().strip()))
            driver.start_session()
            return driver
        except (OSError, ValueError):
            time.sleep(0.25)
    raise RuntimeError("Marionette startup timeout")


def wait_for_window(driver):
    driver.set_context("chrome")
    until = time.monotonic() + 45
    while time.monotonic() < until:
        if driver.execute_script("return !!(window.gZenStartup?.isReady && window.gBrowserInit?.delayedStartupFinished)"):
            return
        time.sleep(0.05)
    raise RuntimeError("Browser window startup timeout")


def startup_tabs(driver):
    # A previous build omitted the last visible tab from allTabs. Navigating
    # immediately via Marionette could load Home in Zen's hidden placeholder.
    # Check the DOM independently and never record the contents of a tab.
    driver.set_context("chrome")
    result = driver.execute_script("""
        const visible = gZenWorkspaces.tabboxChildren.filter(node =>
            node.tagName === "tab" && !node.hidden && !node.hasAttribute("zen-empty-tab"));
        const known = new Set(gBrowser.tabContainer.allTabs);
        return {
            visible: visible.length,
            unlisted: visible.filter(t => !known.has(t)).length,
            selectedVisible: visible.includes(gBrowser.selectedTab),
            selectedInternal: gBrowser.selectedTab.hasAttribute("zen-empty-tab"),
            home: ["about:home", "about:newtab"].includes(gBrowser.selectedBrowser.currentURI.spec),
        };
    """)
    driver.set_context("content")
    return result


def sample(profile, run, control_url):
    (profile / "MarionetteActivePort").unlink(missing_ok=True)
    argv = [BIN, "-headless", "-no-remote", "-profile", str(profile), "-marionette"]
    started = time.monotonic()
    proc = subprocess.Popen(argv, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            start_new_session=True, env=test_environment())
    driver = None
    try:
        driver = connect(proc, profile)
        if NATURAL:
            wait_for_window(driver)
        else:
            driver.set_context("content")
            driver.navigate(PAGE)
            driver.execute_async_script("""
                const done = arguments[0];
                if (document.readyState === "complete") done();
                else addEventListener("load", () => done(), { once: true });
            """)
        startup = time.monotonic() - started
        _, startup_pss, startup_cpu = proc_stats(proc.pid)
        time.sleep(SETTLE_SECONDS)
        _, _, cpu_start = proc_stats(proc.pid)
        idle_start = time.monotonic()
        time.sleep(IDLE_SECONDS)
        rss_idle, pss_idle, cpu_end = proc_stats(proc.pid)
        idle_cpu = cpu_percent(cpu_start, cpu_end, time.monotonic() - idle_start)
        selection = startup_tabs(driver) if NATURAL else None

        markup = "<main>" + "".join(
            f"<article><h2>Umbral test {i}</h2><p>Static repeatable local content.</p></article>"
            for i in range(200)
        ) + "</main>"
        nav = []
        _, _, nav_cpu_start = proc_stats(proc.pid)
        nav_start = time.monotonic()
        for _ in range(3):
            uri = "data:text/html;charset=utf-8," + quote(markup)
            t = time.monotonic()
            driver.navigate(uri)
            nav.append(time.monotonic() - t)
        rss_nav, pss_nav, nav_cpu_end = proc_stats(proc.pid)
        nav_cpu = cpu_percent(nav_cpu_start, nav_cpu_end, time.monotonic() - nav_start)

        # Only after all timing samples. A status badge alone proves neither
        # request blocking nor that an innocent image was successfully loaded.
        extension = addon(driver)
        status = driver.execute_script("""
          return {
            version: Services.appinfo.version, buildID: Services.appinfo.appBuildID,
            strict: Services.prefs.getStringPref("browser.contentblocking.category") === "strict",
            fingerprinting: Services.prefs.getBoolPref("privacy.fingerprintingProtection"),
            ai: Services.prefs.getBoolPref("umbral.ai.enabled", false),
            usageReporting: Services.prefs.getBoolPref("datareporting.usage.uploadEnabled", false),
            sidebar: !!window.gUmbralLocalAISidebar,
            modules: ["UmbralAIHistoryService", "UmbralLocalAI", "UmbralRelease"].filter(
              name => Cu.isESModuleLoaded("chrome://browser/content/" + name + ".sys.mjs")
            ),
          };
        """)
        network = visit(driver, control_url)
        errors = extension_errors(driver)
        return {
            "run": run, "startup_cpu_s": round(sum(startup_cpu.values()), 3),
            "startup_pss_mib": round(startup_pss / 1048576, 1),
            STARTUP_METRIC: round(startup, 3), "idle_rss_mib": round(rss_idle / 1048576, 1),
            **({"startupTabs": selection} if NATURAL else {}),
            "idle_pss_mib": round(pss_idle / 1048576, 1), "idle_cpu_percent_one_core": idle_cpu,
            "navigation_cpu_percent_one_core": nav_cpu, "nav_data_page_s": [round(x, 3) for x in nav],
            "nav_rss_mib": round(rss_nav / 1048576, 1), "nav_pss_mib": round(pss_nav / 1048576, 1),
            "browser": status, "uBlock": {**extension, **network, "storageErrors": len(errors)},
            "valid": bool(network["blocked"] and not errors and status["strict"]
                          and status["fingerprinting"] and not status["ai"] and not status["usageReporting"]),
        }
    finally:
        try:
            if driver:
                driver.set_context("chrome")
                driver.execute_script("Services.tm.dispatchToMainThread(() => Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit))")
                proc.wait(timeout=20)
                if proc.returncode:
                    raise RuntimeError(f"Browser shutdown failed: {proc.returncode}")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def main():
    if REPEATS <= 0 or IDLE_SECONDS <= 0 or SETTLE_SECONDS < 0:
        raise ValueError("Invalid benchmark parameters")
    results = []
    # Close each clone before preparing the next one. Large filter caches
    # should not accumulate in the temporary filesystem between samples.
    with control_server() as url:
        for _ in range(1 if REUSE else REPEATS):
            with tempfile.TemporaryDirectory(prefix="umbral-perf-measure-") as directory:
                profile = Path(directory)
                initialize(profile)
                for _ in range(REPEATS if REUSE else 1):
                    results.append(sample(profile, len(results) + 1, url))
    valid = [item for item in results if item["valid"]]
    median = {}
    if valid:
        for name in (STARTUP_METRIC, "startup_cpu_s", "startup_pss_mib",
                     "idle_pss_mib", "idle_rss_mib", "idle_cpu_percent_one_core",
                     "nav_pss_mib", "nav_rss_mib", "navigation_cpu_percent_one_core"):
            median[name] = statistics.median(x[name] for x in valid)
        median["nav_data_page_s"] = statistics.median(statistics.mean(x["nav_data_page_s"]) for x in valid)
    print(json.dumps({
        "binary": BIN, "repeats": REPEATS, "valid": len(valid),
        "conditions": {"headless": True, "profile": "copy of settled fixture" if TEMPLATE else "fresh",
                       "samePath": REUSE, "page": None if NATURAL else PAGE, "naturalStartup": NATURAL,
                       "settleSeconds": SETTLE_SECONDS, "idleSeconds": IDLE_SECONDS},
        "runs": results, "median": median,
    }, indent=2))
    if len(valid) != len(results):
        raise SystemExit("Some runs failed protection checks and are excluded from the median")
    if NATURAL and any(not r["startupTabs"]["selectedVisible"] or r["startupTabs"]["unlisted"] for r in results):
        raise SystemExit("Natural startup did not select and track the visible tabs in every run")


if __name__ == "__main__":
    main()
