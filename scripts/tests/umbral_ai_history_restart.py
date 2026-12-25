# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


"""Reopen real profile files around both count limits in the packaged browser."""
import json
import shutil
import time

from umbral_fixture import close, launch, profile, wait_js

HISTORY = profile / "umbral-ai-history.json"


def record(index, messages=0):
    return {"id": str(index), "updated": 100, "revision": messages,
            "messages": [{"role": "user", "content": "synthetic"}] * messages}


def start_and_test(action):
    proc, driver = launch()
    try:
        driver.set_context("chrome")
        wait_js(driver, "window.gBrowserInit?.delayedStartupFinished && window.gZenStartup?.isReady")
        driver.timeout.script = 60
        result = driver.execute_async_script("""
            const [action, done] = arguments;
            (async () => {
              const { historyManager } = ChromeUtils.importESModule(
                "chrome://browser/content/UmbralAIHistoryService.sys.mjs");
              const manager = historyManager();
              const core = await manager.normal();
              const msg = {role: "assistant", content: "boundary"};
              if (action === "fill") {
                if (!await core.append("0", 9999, msg)) throw new Error("Missing record");
                await core.create();
              }
              const state = await core.view("0");
              const summary = [state.summaries.length, state.active?.messages.length ?? 0,
                state.recoveryOnly];
              if (action === "fill" || action === "full" || action === "over") {
                for (const op of [() => core.create(),
                   () => core.append("0", state.active.revision, msg)]) {
                  try {
                    await op();
                    throw new Error("Count limit was ignored");
                  } catch (error) {
                    if (error.name !== "UmbralHistoryLimitError") throw error;
                  }
                }
              }
              if (action === "over") {
                if (state.active.messages.at(-1).content !== "synthetic")
                  throw new Error("Unrecoverable data");
                if (!await core.remove("0")) throw new Error("Delete did not resolve overflow");
              }
              return summary;
            })().then(done, error => done({error: String(error)}));
        """, [action])
        return result
    finally:
        close(proc, driver)


def recover_multiple():
    records = [record(i, 1 if i < 3 else 0) for i in range(10002)]
    for i, label in enumerate(["Keep me", "First excess chat", "Second excess chat"]):
        records[i]["messages"][0]["content"] = label
    HISTORY.write_text(json.dumps({"version": 1, "conversations": records}))
    original = HISTORY.read_bytes(), HISTORY.stat().st_mtime_ns
    proc, driver = launch()
    try:
        driver.set_context("chrome")
        wait_js(driver, "window.gBrowserInit?.delayedStartupFinished && window.gZenStartup?.isReady")
        driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled", true)')
        wait_js(driver, 'window.gUmbralLocalAISidebar && !document.getElementById("umbral-ai-sidebar-toggle").hidden')
        driver.execute_script('document.getElementById("umbral-ai-sidebar-toggle").doCommand()')
        wait_js(driver, """document.getElementById("umbral-ai-history-menu").open &&
            document.getElementById("umbral-ai-history-status").textContent.includes("2") &&
            document.getElementById("umbral-ai-history-select").options.length === 10003""", 45)
        for key in ["1", "2"]:
            driver.execute_script("""
                const selector = document.getElementById("umbral-ai-history-select");
                selector.value = arguments[0];
                selector.dispatchEvent(new Event("change"));
            """, [key])
            wait_js(driver, f"""!document.getElementById("umbral-ai-history-mark").disabled &&
                window.gUmbralLocalAISidebar.conversation[0]?.content === {json.dumps(records[int(key)]['messages'][0]['content'])}""")
            driver.execute_script('document.getElementById("umbral-ai-history-mark").click()')
            assert driver.execute_script("""
                const apply = document.getElementById("umbral-ai-history-delete-marked");
                return [apply.hidden, apply.disabled, document.getElementById("umbral-ai-history-delete-all").hidden];
            """) == [False, key == "1", True]
        driver.execute_script('document.getElementById("umbral-ai-history-mark").click()')
        assert driver.execute_script('return document.getElementById("umbral-ai-history-delete-marked").disabled')
        driver.execute_script('document.getElementById("umbral-ai-history-mark").click()')
        for action in ["keep", "confirm"]:
            driver.execute_script('document.getElementById("umbral-ai-history-delete-marked").click()')
            wait_js(driver, """!document.getElementById("umbral-ai-history-confirm").hidden &&
                document.getElementById("umbral-ai-history-warning").textContent.includes("2")""")
            assert (HISTORY.read_bytes(), HISTORY.stat().st_mtime_ns) == original
            driver.execute_script('document.getElementById("umbral-ai-history-" + arguments[0]).click()', [action])
        wait_js(driver, """!document.getElementById("umbral-ai-history-mark") &&
            !document.getElementById("umbral-ai-history-new").disabled &&
            document.getElementById("umbral-ai-history-select").options.length === 10001""", 45)
        assert json.loads(HISTORY.read_text())["conversations"] == records[:1] + records[3:]
        driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled", false)')
    finally:
        close(proc, driver)
    assert start_and_test("recovered") == [10000, 1, False]
    print("PASS 10,002, mark, undo, cancel and confirm only selected chats before restart", flush=True)


def run():
    assert profile.name.startswith("umbral-feature-test-")
    with (profile / "user.js").open("a") as out:
        out.write('user_pref("umbral.ai.history.mode", "forever");\n')
    records = [record(0, 9999)] + [record(i) for i in range(1, 9999)]
    HISTORY.write_text(json.dumps({"version": 1, "conversations": records}))
    assert start_and_test("fill") == [10000, 10000, False]
    valid = HISTORY.read_bytes()
    timestamp = HISTORY.stat().st_mtime_ns
    assert start_and_test("full") == [10000, 10000, False]
    assert HISTORY.read_bytes() == valid and HISTORY.stat().st_mtime_ns == timestamp
    print("PASS 9,999 to 10,000, no rewrite on failed appends or creates", flush=True)

    records = [record(0, 10001)] + [record(i) for i in range(1, 10001)]
    HISTORY.write_text(json.dumps({"version": 1, "conversations": records}))
    assert start_and_test("over") == [10001, 10001, True]
    assert start_and_test("recovered") == [10000, 0, False]
    assert len(json.loads(HISTORY.read_text())["conversations"]) == 10000
    print("PASS 10,001 readable, deliberate removal and restart at 10,000", flush=True)

    recover_multiple()

    # Startup alone must enforce a previously selected expiration policy.
    with (profile / "user.js").open("a") as out:
        out.write('user_pref("umbral.ai.history.mode", "days");\n')
        out.write('user_pref("umbral.ai.history.days", 1);\n')
        out.write('user_pref("umbral.ai.enabled", false);\n')
    recent = record("recent", 1)
    recent["updated"] = int(time.time() * 1000)
    HISTORY.write_text(json.dumps({"version": 1, "conversations": [record("old", 1), recent]}))
    proc, driver = launch()
    try:
        driver.set_context("chrome")
        wait_js(driver, "window.gBrowserInit?.delayedStartupFinished && window.gZenStartup?.isReady")
        deadline = time.monotonic() + 35
        while time.monotonic() < deadline:
            if json.loads(HISTORY.read_text())["conversations"] == [recent]:
                break
            time.sleep(0.1)
        else:
            raise AssertionError("Startup did not expire the old conversation")
        assert driver.execute_script('return !window.gUmbralLocalAISidebar && !Services.prefs.getBoolPref("umbral.ai.enabled")')
        print("PASS startup retention with the assistant disabled", flush=True)
    finally:
        close(proc, driver)


if __name__ == "__main__":
    try:
        run()
    finally:
        shutil.rmtree(profile, ignore_errors=True)
