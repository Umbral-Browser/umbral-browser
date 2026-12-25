# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Measure Home on a temporary profile, with synthetic registered profiles only."""
import json
import os
import shutil
import sqlite3
import time
from pathlib import Path

import psutil
from umbral_blocking import HOST, addon, control_server, extension_errors, visit
from umbral_environment import copy_benchmark_fixture
from umbral_fixture import close, launch, profile, wait_js

LEGACY = os.environ.get("UMBRAL_BENCH_LEGACY") == "1"
ROUNDS = int(os.environ.get("UMBRAL_HOME_ROUNDS", "3"))
TEMPLATE = os.environ.get("UMBRAL_BENCH_TEMPLATE")
SETTLE = float(os.environ.get("UMBRAL_PERF_SETTLE", "10"))


def snapshot(pid):
    root = psutil.Process(pid)
    sample = {}
    for p in [root] + root.children(recursive=True):
        try:
            t = p.cpu_times()
            sample[(p.pid, p.create_time())] = (t.user + t.system, p.memory_full_info().pss)
        except psutil.NoSuchProcess:
            continue
    return sample


def phase(driver, pid, name, operation):
    before = snapshot(pid)
    start = time.monotonic()
    operation()
    elapsed = time.monotonic() - start
    after = snapshot(pid)
    cpu = sum(after[p][0] - before[p][0] if p in before else after[p][0] for p in after)
    return {
        "phase": name, "seconds": round(elapsed, 3), "cpuSeconds": round(cpu, 3),
        "pssMiB": round(sum(m[1] for m in after.values()) / 1048576, 1),
        "calls": driver.execute_script("return window.umbralHomeTest.calls"),
    }


def create_tabs(driver):
    driver.execute_script("""
        const bench = window.umbralHomeTest;
        bench.calls = 0;
        bench.tabs = Array.from({length: 10}, () => gBrowser.addTrustedTab(
          "about:home", {skipAnimation: true, inBackground: true}
        ));
    """)
    wait_js(driver, """window.umbralHomeTest.tabs.every(tab =>
        tab.linkedBrowser.currentURI.spec === "about:home" &&
        !tab.linkedBrowser.webProgress.isLoadingDocument
    )""")
    time.sleep(0.65)


def select_tabs(driver):
    for i in range(10):
        driver.execute_script("gBrowser.selectedTab = window.umbralHomeTest.tabs[arguments[0]]", [i])
        wait_js(driver, f"""gBrowser.selectedTab === window.umbralHomeTest.tabs[{i}] &&
          gBrowser.selectedBrowser.browsingContext.isActive &&
          gBrowser.selectedBrowser.currentURI.spec === "about:home" """)
        time.sleep(0.15)
    time.sleep(0.3)


def exercise(driver, pid):
    driver.set_context("content")
    driver.navigate("about:blank")
    driver.set_context("chrome")
    wait_js(driver, "window.gZenStartup?.isReady")
    time.sleep(SETTLE)
    modules = driver.execute_script("""
      const { PrivacyMetricsService: service } = ChromeUtils.importESModule(
        "moz-src:///browser/components/protections/PrivacyMetricsService.sys.mjs"
      );
      const bench = window.umbralHomeTest = {
        service, original: service.getHomepageStats, selected: gBrowser.selectedTab,
        calls: 0, tabs: []
      };
      service.getHomepageStats = function(...args) {
        bench.calls++;
        return bench.original.apply(this, args);
      };
      return {
        version: Services.appinfo.version, buildID: Services.appinfo.appBuildID,
        strict: Services.prefs.getStringPref("browser.contentblocking.category") === "strict",
        fingerprinting: Services.prefs.getBoolPref("privacy.fingerprintingProtection"),
        sidebar: !!window.gUmbralLocalAISidebar,
        ai: Services.prefs.getBoolPref("umbral.ai.enabled", false),
        usageReporting: Services.prefs.getBoolPref("datareporting.usage.uploadEnabled", false),
        lazy: ["UmbralAIHistoryService", "UmbralLocalAI", "UmbralRelease"].filter(
          name => Cu.isESModuleLoaded("chrome://browser/content/" + name + ".sys.mjs")
        ),
      };
    """)
    assert not modules["usageReporting"], modules
    assert modules["strict"] and modules["fingerprinting"] and not modules["ai"], modules
    if not LEGACY:
        assert not modules["sidebar"] and not modules["ai"] and not modules["lazy"], modules
    rounds = []
    try:
        for _ in range(ROUNDS):
            values = [phase(driver, pid, "baseline", lambda: None)]
            values += [
                phase(driver, pid, "hidden", lambda: create_tabs(driver)),
                phase(driver, pid, "first", lambda: select_tabs(driver)),
                phase(driver, pid, "revisit", lambda: select_tabs(driver)),
            ]
            if not LEGACY:
                assert [v["calls"] for v in values[1:]] == [0, 10, 20], values
            driver.execute_script("""
                const bench = window.umbralHomeTest;
                gBrowser.selectedTab = bench.selected;
                for (const tab of bench.tabs) gBrowser.removeTab(tab, { animate: false });
                bench.tabs = [];
                bench.calls = 0;
            """)
            time.sleep(0.45)
            rounds.append(values)
    finally:
        driver.set_context("chrome")
        driver.execute_script("""
          const bench = window.umbralHomeTest;
          bench.service.getHomepageStats = bench.original;
          delete window.umbralHomeTest;
        """)
    return {"startup": modules, "rounds": rounds}


def databases(driver):
    """Match the earlier dataset. The registry belongs to an isolated test HOME."""
    driver.set_context("chrome")
    actual = driver.execute_script('return Services.dirsvc.get("ProfD", Ci.nsIFile).path')
    assert Path(actual) == profile and profile.name.startswith("umbral-feature-test-")
    roots = []
    for i in range(5):
        path = profile / f"synthetic-{i}"
        path.mkdir()
        roots.append(str(path))
        db = sqlite3.connect(path / "protections.sqlite")
        try:
            db.execute("CREATE TABLE events (id INTEGER PRIMARY KEY, type INTEGER NOT NULL, count INTEGER NOT NULL, timestamp DATE)")
            db.executemany("INSERT INTO events(type, count, timestamp) VALUES(?, ?, date('2025-01-01', ? || ' days'))",
                           ((kind, kind, day) for kind in range(1, 7) for day in range(365)))
            db.commit()
        finally:
            db.close()
    result = driver.execute_async_script("""
        const [roots, done] = arguments;
        const { PrivacyMetricsService: service } = ChromeUtils.importESModule(
          "moz-src:///browser/components/protections/PrivacyMetricsService.sys.mjs"
        );
        const registry = Cc["@mozilla.org/toolkit/profile-service;1"].getService(
          Ci.nsIToolkitProfileService
        );
        const profiles = [];
        const measure = async (count, read) => {
          const start = ChromeUtils.now();
          const values = await Promise.all(Array.from({ length: count }, () => read()));
          if (values.some(v => !v || v.trackers !== values[0].trackers)) {
            throw new Error("Missing or inconsistent totals");
          }
          return { ms: +(ChromeUtils.now() - start).toFixed(3), result: values[0] };
        };
        (async () => {
          const rows = [];
          try {
            for (const n of [0, 1, 3, 5]) {
              while (profiles.length < n) {
                const f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
                f.initWithPath(roots[profiles.length]);
                profiles.push(registry.createProfile(f, "umbral-" + profiles.length, "tests"));
              }
              const rounds = [];
              for (let i = 0; i < 5; i++) {
                const distinct = await measure(10, () => service._readHomepageStats(true));
                const shared = await measure(10, () => service.getHomepageStats());
                const current = await measure(10, () => service.getHomepageStats(false));
                if (JSON.stringify(distinct.result) !== JSON.stringify(shared.result) ||
                    shared.result.trackers - current.result.trackers !== 365 * n) {
                  throw new Error("Unexpected tracker count: " + JSON.stringify({distinct, shared, current}));
                }
                if (i) rounds.push({ separate: distinct.ms, shared: shared.ms, current: current.ms });
              }
              rows.push({ profiles: n, rounds });
            }
            return rows;
          } finally {
            for (const p of profiles) p.remove(false);
          }
        })().then(done, error => done({ error: String(error) }));
    """, [roots])
    assert isinstance(result, list), result
    return result


def main():
    if ROUNDS <= 0 or SETTLE < 0:
        raise ValueError("Invalid benchmark parameters")
    if TEMPLATE:
        copy_benchmark_fixture(TEMPLATE, profile)
    with (profile / "user.js").open("a") as out:
        out.write('user_pref("datareporting.usage.uploadEnabled", false);\n')
        out.write(f'user_pref("network.dns.localDomains","{HOST}");\n')
    with control_server() as url:
        proc, driver = launch()
        try:
            results = exercise(driver, proc.pid)
            results["conditions"] = {"settleSeconds": SETTLE, "settledTemplate": bool(TEMPLATE)}
            if not LEGACY:
                results["databases"] = databases(driver)
            results["uBlock"] = {**addon(driver), **visit(driver, url)}
            results["uBlock"]["errors"] = extension_errors(driver)
            print(json.dumps(results), flush=True)
            assert results["uBlock"]["blocked"] and not results["uBlock"]["errors"]
        finally:
            close(proc, driver)


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(profile, ignore_errors=True)
