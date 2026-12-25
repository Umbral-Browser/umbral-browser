# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import base64
import http.server
import json
import os
import shutil
import threading
import time
from pathlib import Path

import umbral_fixture
from umbral_fixture import close, marionette
from umbral_fixture import profile as PROFILE

ENDPOINT_REQUESTS = []
DISCONNECTED = []
LATE_RELEASE = threading.Event()
LATE_FINISHED = threading.Event()
SWITCH_RELEASE = threading.Event()
SWITCH_FINISHED = threading.Event()

# Leave onboarding unset so the first decision persists across launches.
(PROFILE / "user.js").write_text(umbral_fixture.COMMON_PREFS + 'user_pref("umbral.ai.enabled", false);\n')


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        ENDPOINT_REQUESTS.append({"path": self.path, "body": body, "auth": self.headers.get("Authorization")})
        if self.headers.get("Authorization") != "Bearer temporary-test-secret":
            self.send_response(401)
            self.end_headers()
            return
        latest = body["messages"][-1]["content"]
        if latest in ("late", "switch"):
            release = LATE_RELEASE if latest == "late" else SWITCH_RELEASE
            finished = LATE_FINISHED if latest == "late" else SWITCH_FINISHED
            # Continue producing the answer regardless of client cancellation.
            if not release.wait(15):
                finished.set()
                return
            data = b'{"choices":[{"message":{"content":"late reply"}}]}'
            try:
                self.send_response(200)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                pass
            finally:
                finished.set()
            return
        if latest == "slow":
            self.send_response(200)
            self.end_headers()
            try:
                self.wfile.write(b'{"choices":[')
                self.wfile.flush()
                for _ in range(100):
                    time.sleep(0.1)
                    self.wfile.write(b" ")
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError):
                DISCONNECTED.append(True)
            return
        data = json.dumps({"choices": [{"message": {"content": "Local reply: " + latest}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args):
        pass


server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()


def launch():
    return umbral_fixture.launch(gui=True, socket_timeout=30)


def wait_js(driver, script, timeout=25):
    return umbral_fixture.wait_js(driver, script, timeout, during_navigation=True)


def click(driver, selector):
    driver.execute_script("document.querySelector(arguments[0]).click()", [selector])


def open_history(driver):
    if not driver.execute_script('return document.getElementById("umbral-ai-history-menu").open'):
        click(driver, "#umbral-ai-history-menu summary")
    wait_js(driver, 'document.getElementById("umbral-ai-history-menu").open && document.getElementById("umbral-ai-history-select").checkVisibility()')


def select_history(driver, conversation_id):
    open_history(driver)
    driver.execute_script('const s=document.getElementById("umbral-ai-history-select");s.value=arguments[0];s.dispatchEvent(new Event("change",{bubbles:true}))', [conversation_id])


def open_history_settings(driver):
    driver.set_context("content")
    driver.navigate("about:preferences#umbralAI")
    wait_js(driver, 'document.getElementById("umbralAISettings").checkVisibility() && !!gUmbralAISettings.initialized')
    assert driver.execute_script('return document.getElementById("umbralAIHistoryPolicy").checkVisibility()')
    if os.environ.get("UMBRAL_HISTORY_SETTINGS_SCREENSHOT"):
        driver.execute_script('document.getElementById("umbralAIHistoryHeading").scrollIntoView({block:"start"})')
        Path(os.environ["UMBRAL_HISTORY_SETTINGS_SCREENSHOT"]).write_bytes(base64.b64decode(driver.screenshot()))


def open_window(driver, private):
    driver.set_context("chrome")
    old = set(driver.chrome_window_handles)
    driver.execute_script("OpenBrowserWindow({private: arguments[0]})", [private])
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        added = set(driver.chrome_window_handles) - old
        if added:
            handle = added.pop()
            driver.switch_to_window(handle, focus=False)
            driver.set_context("chrome")
            wait_js(driver, "!!window.gUmbralLocalAISidebar")
            return handle
        time.sleep(0.1)
    raise RuntimeError("New browser chrome window was not exposed to Marionette")


proc = driver = None
try:
    proc, driver = launch()
    initial_handle = driver.current_window_handle
    driver.set_context("chrome")
    initial_chrome_handle = driver.current_chrome_window_handle
    wait_js(driver, 'document.getElementById("zen-welcome-start-button")')
    assert driver.execute_script('return Services.prefs.getBoolPref("umbral.ai.enabled", false)') is False
    assert driver.execute_script('return !window.gUmbralLocalAISidebar && !document.getElementById("umbral-ai-history-menu")')
    click(driver, "#zen-welcome-start-button")
    wait_js(driver, 'document.querySelector(".zen-welcome-page[page=search]")')
    click(driver, "#zen-welcome-page-buttons button")
    wait_js(driver, 'document.querySelector(".zen-welcome-page[page=theme]")')
    click(driver, "#zen-welcome-page-buttons button")
    wait_js(driver, 'document.querySelector(".zen-welcome-page[page=finish]")')
    wait_js(driver, 'document.getElementById("zen-welcome-ai-not-now")')
    wait_js(driver, 'document.getElementById("zen-welcome-ai-not-now").checked')
    assert not driver.execute_script('return document.getElementById("zen-welcome-release-check").checked')
    click(driver, "#zen-welcome-release-check")
    wait_js(driver, 'Services.prefs.getBoolPref("umbral.releases.enabled",false)')
    click(driver, "#zen-welcome-release-check")
    wait_js(driver, '!Services.prefs.getBoolPref("umbral.releases.enabled",false)')
    if os.environ.get("UMBRAL_VISUAL_DIR"):
        wait_js(driver, 'getComputedStyle(document.getElementById("zen-welcome")).opacity === "1" && getComputedStyle(document.querySelector(".zen-welcome-page[page=finish]")).opacity === "1"')
        driver.execute_script('document.getElementById("zen-welcome-release-check").scrollIntoView({block:"center"})')
        Path(os.environ["UMBRAL_VISUAL_DIR"], "welcome-finish.png").write_bytes(base64.b64decode(driver.screenshot()))
    assert not ENDPOINT_REQUESTS, "Welcome caused local-server traffic"
    click(driver, "#zen-welcome-ai-enable")
    wait_js(driver, 'Services.prefs.getBoolPref("umbral.ai.enabled", false)')
    assert not ENDPOINT_REQUESTS, "Enabling AI caused local-server traffic"
    click(driver, "#zen-welcome-ai-not-now")
    wait_js(driver, '!Services.prefs.getBoolPref("umbral.ai.enabled", false)')
    click(driver, "#zen-welcome-page-buttons button:last-child")
    wait_js(driver, '!document.getElementById("zen-welcome")')
    umbral_fixture.check_ublock_action(driver)
    new_handles = set(driver.window_handles)
    driver.switch_to_window((new_handles - {initial_handle}).pop(), focus=False)

    driver.set_context("content")
    driver.navigate("about:preferences#umbralAI")
    wait_js(driver, 'document.getElementById("umbralAISettings").checkVisibility() && !!gUmbralAISettings.initialized')
    endpoint = f"http://127.0.0.1:{server.server_port}/v1"
    driver.execute_script('''
      document.getElementById("umbralAIEndpoint").value=arguments[0];
      document.getElementById("umbralAIModel").value="controlled-model";
      document.getElementById("umbralAIKey").value="temporary-test-secret";
      document.getElementById("umbralAIEnabled").checked=true;
      gUmbralAISettings.saveConfiguration();
    ''', [endpoint])
    wait_js(driver, 'document.getElementById("umbralAIConfigStatus").dataset.l10nId === "umbral-ai-config-saved"')
    assert not ENDPOINT_REQUESTS, "Saving settings caused local-server traffic"

    driver.set_context("chrome")
    wait_js(driver, 'window.gUmbralLocalAISidebar && !document.getElementById("umbral-ai-sidebar-toggle").hidden')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-toggle").getAttribute("aria-label") === "Toggle local AI panel"')
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar").getAttribute("role")') == "region"
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-splitter").getAttribute("role")') == "separator"
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-clear").getAttribute("aria-label")') == "Delete conversation"
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar").parentElement.id') == "zen-tabbox-wrapper"
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar").collapsed')
    if os.environ.get("UMBRAL_HISTORY_SCREENSHOT"):
        Path(os.environ["UMBRAL_HISTORY_SCREENSHOT"]).write_bytes(base64.b64decode(driver.screenshot()))
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-toggle").getAttribute("aria-expanded")') == "true"
    assert not driver.execute_script('return document.getElementById("umbral-ai-history-menu").open')
    open_history(driver)
    if os.environ.get("UMBRAL_HISTORY_MENU_SCREENSHOT"):
        Path(os.environ["UMBRAL_HISTORY_MENU_SCREENSHOT"]).write_bytes(base64.b64decode(driver.screenshot()))
    driver.find_element("css selector", "#umbral-ai-history-menu summary").send_keys("\ue00c")
    wait_js(driver, '!document.getElementById("umbral-ai-history-menu").open')
    open_history(driver)
    driver.find_element("css selector", "#umbral-ai-sidebar-prompt").click()
    wait_js(driver, '!document.getElementById("umbral-ai-history-menu").open')
    assert not ENDPOINT_REQUESTS, "Opening the panel caused local-server traffic"
    panel = driver.find_element("css selector", "#umbral-ai-sidebar")
    splitter = driver.find_element("css selector", "#umbral-ai-sidebar-splitter")
    before_width = driver.execute_script("return arguments[0].getBoundingClientRect().width", [panel])
    marionette.ActionSequence(driver, "pointer", "ai-panel-resize", {"pointerType": "mouse"}).pointer_move(0, 0, origin=splitter).pointer_down().pointer_move(-48, 0, origin="pointer").pointer_up().perform()
    time.sleep(0.3)
    after_width = driver.execute_script("return arguments[0].getBoundingClientRect().width", [panel])
    if after_width == before_width:
        # The panel may already be at its maximum width; try shrinking it.
        marionette.ActionSequence(driver, "pointer", "ai-panel-resize-other", {"pointerType": "mouse"}).pointer_move(0, 0, origin=splitter).pointer_down().pointer_move(48, 0, origin="pointer").pointer_up().perform()
        time.sleep(0.3)
        after_width = driver.execute_script("return arguments[0].getBoundingClientRect().width", [panel])
    assert after_width != before_width, f"Panel did not resize: {before_width} -> {after_width}"

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="Only manually submitted text";
      input.dispatchEvent(new Event("input", {bubbles:true}));
    ''')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-send").disabled')
    composing_prevented = driver.execute_script('''
      const e=new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true,cancelable:true});
      document.getElementById("umbral-ai-sidebar-prompt").dispatchEvent(e); return e.defaultPrevented;
    ''')
    assert composing_prevented is False and not ENDPOINT_REQUESTS, "IME composition sent a message"
    prompt_element = driver.find_element("css selector", "#umbral-ai-sidebar-prompt")
    prompt_element.click()
    driver.execute_script('const p=document.getElementById("umbral-ai-sidebar-prompt");p.setSelectionRange(p.value.length,p.value.length)')
    marionette.ActionSequence(driver, "key", "ai-newline").key_down("\ue008").key_down("\ue007").key_up("\ue007").key_up("\ue008").perform()
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-prompt").value.endsWith("\\n")')
    assert not ENDPOINT_REQUESTS, "Shift+Enter sent a message"
    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="Only manually submitted text"; input.dispatchEvent(new Event("input",{bubbles:true}));
    ''')
    prompt_element.send_keys("\ue007")
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Local reply: Only manually submitted text")')
    wait_js(driver, '!document.getElementById("umbral-ai-waiting")')
    assert len(ENDPOINT_REQUESTS) == 1
    assert ENDPOINT_REQUESTS[0]["path"] == "/v1/chat/completions"
    assert ENDPOINT_REQUESTS[0]["body"]["messages"] == [{"role": "user", "content": "Only manually submitted text"}]
    assert ENDPOINT_REQUESTS[0]["auth"] == "Bearer temporary-test-secret"
    assert "about:preferences" not in json.dumps(ENDPOINT_REQUESTS[0]["body"])

    click(driver, "#umbral-ai-sidebar-close")
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar").collapsed')
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-toggle").getAttribute("aria-expanded")') == "false"
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar").collapsed')
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Only manually submitted text")')
    first_id = driver.execute_script('return document.getElementById("umbral-ai-history-select").value')
    assert first_id
    open_history(driver)
    click(driver, "#umbral-ai-history-new")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").value && document.getElementById("umbral-ai-history-select").value !== arguments[0]'.replace('arguments[0]', json.dumps(first_id)))
    second_id = driver.execute_script('return document.getElementById("umbral-ai-history-select").value')
    added = driver.execute_async_script('''
      const done=arguments[arguments.length-1], id=arguments[0];
      const manager=ChromeUtils.importESModule("chrome://browser/content/UmbralAIHistoryService.sys.mjs").historyManager();
      manager.normal().then(store=>store.append(id,0,{role:"user",content:"Second conversation"})).then(done, error=>done(String(error)));
    ''', [second_id])
    assert added is True
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Second conversation")')
    select_history(driver, first_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Only manually submitted text")')
    click(driver, "#umbral-ai-sidebar-clear")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-conversation").textContent')
    select_history(driver, second_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Second conversation")')
    open_history(driver)
    wait_js(driver, '!document.getElementById("umbral-ai-history-delete-all").disabled && document.getElementById("umbral-ai-history-select").options.length > 1')
    click(driver, "#umbral-ai-history-delete-all")
    wait_js(driver, 'document.getElementById("umbral-ai-history-confirm").checkVisibility()')
    click(driver, "#umbral-ai-history-keep")
    assert driver.execute_script('return document.getElementById("umbral-ai-history-select").options.length > 1')
    click(driver, "#umbral-ai-history-delete-all")
    click(driver, "#umbral-ai-history-confirm")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length === 1')
    assert not (PROFILE / "umbral-ai-history.json").exists(), "session history reached disk"

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="Window one"; input.dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Local reply: Window one")')
    original_handle = driver.current_window_handle
    regular_handle = open_window(driver, False)
    assert not driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent')
    assert driver.execute_script('return !PrivateBrowsingUtils.isWindowPrivate(window)')
    private_handle = open_window(driver, True)
    assert not driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent')
    assert driver.execute_script('return PrivateBrowsingUtils.isWindowPrivate(window)')
    click(driver, "#umbral-ai-sidebar-toggle")
    open_history(driver)
    click(driver, "#umbral-ai-history-new")
    wait_js(driver, '!!document.getElementById("umbral-ai-history-select").value')
    private_id = driver.execute_script('return document.getElementById("umbral-ai-history-select").value')
    private_added = driver.execute_async_script('''
      const done=arguments[arguments.length-1], id=arguments[0];
      const m=ChromeUtils.importESModule("chrome://browser/content/UmbralAIHistoryService.sys.mjs").historyManager();
      m.private().append(id,0,{role:"user",content:"Private only"}).then(done,error=>done(String(error)));
    ''', [private_id])
    assert private_added is True
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Private only")')
    assert not (PROFILE / "umbral-ai-history.json").exists(), "private history reached disk"
    driver.execute_script("window.close()")
    driver.switch_to_window(regular_handle, focus=False)
    driver.set_context("chrome")
    private_cleared = driver.execute_async_script('''
      const done=arguments[0];
      const m=ChromeUtils.importESModule("chrome://browser/content/UmbralAIHistoryService.sys.mjs").historyManager();
      const deadline=Date.now()+10000;
      (async function poll(){
        if (!(await m.private().snapshot()).length) return done(true);
        if(Date.now()>deadline) return done(false);
        setTimeout(poll,50);
      })().catch(error=>done(String(error)));
    ''')
    assert private_cleared is True, "last private window did not clear its history"
    driver.execute_script("window.close()")
    driver.switch_to_window(initial_chrome_handle, focus=False)
    driver.set_context("chrome")
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Window one")')
    assert len(ENDPOINT_REQUESTS) == 2
    assert ENDPOINT_REQUESTS[1]["body"]["messages"][-1]["content"] == "Window one"

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="late"; input.dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    deadline = time.monotonic() + 10
    while len(ENDPOINT_REQUESTS) < 3 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(ENDPOINT_REQUESTS) == 3
    assert ENDPOINT_REQUESTS[2]["body"]["messages"][-1]["content"] == "late"
    click(driver, "#umbral-ai-sidebar-clear")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-conversation").textContent')
    LATE_RELEASE.set()
    assert LATE_FINISHED.wait(10), "Server did not finish its late response"
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-cancelled"')
    assert not driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent')

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="Window one"; input.dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Local reply: Window one")')

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="slow"; input.dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-pending"')
    wait_js(driver, '!!document.getElementById("umbral-ai-waiting")')
    assert driver.execute_script('return document.getElementById("umbral-ai-sidebar-send").disabled && !document.getElementById("umbral-ai-sidebar-cancel").hidden')
    if os.environ.get("UMBRAL_WAIT_SCREENSHOT"):
        Path(os.environ["UMBRAL_WAIT_SCREENSHOT"]).write_bytes(base64.b64decode(driver.screenshot()))
    deadline = time.monotonic() + 10
    while len(ENDPOINT_REQUESTS) < 5 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(ENDPOINT_REQUESTS) == 5
    prevented_while_pending = driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="must not send"; input.dispatchEvent(new Event("input",{bubbles:true}));
      const e=new KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true});
      input.dispatchEvent(e); return e.defaultPrevented;
    ''')
    assert prevented_while_pending and len(ENDPOINT_REQUESTS) == 5, "Enter sent a duplicate while waiting"
    assert ENDPOINT_REQUESTS[4]["body"]["messages"] == [
        {"role": "user", "content": "Window one"},
        {"role": "assistant", "content": "Local reply: Window one"},
        {"role": "user", "content": "slow"},
    ]
    click(driver, "#umbral-ai-sidebar-clear")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-conversation").textContent')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-cancelled"')
    wait_js(driver, '!document.getElementById("umbral-ai-waiting")')
    deadline = time.monotonic() + 5
    while len(DISCONNECTED) < 1 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(DISCONNECTED) == 1, "Clearing left the local request socket open"
    assert not driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent')

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="slow"; input.dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-pending"')
    deadline = time.monotonic() + 10
    while len(ENDPOINT_REQUESTS) < 6 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(ENDPOINT_REQUESTS) == 6
    click(driver, "#umbral-ai-sidebar-cancel")
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-cancelled"')
    wait_js(driver, '!document.getElementById("umbral-ai-waiting")')
    deadline = time.monotonic() + 5
    while len(DISCONNECTED) < 2 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(DISCONNECTED) == 2, "Cancel left the local request socket open"

    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="slow"; input.dispatchEvent(new Event("input", {bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-pending"')
    deadline = time.monotonic() + 10
    while len(ENDPOINT_REQUESTS) < 7 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(ENDPOINT_REQUESTS) == 7
    driver.set_context("content")
    driver.navigate("about:preferences#umbralAI")
    wait_js(driver, 'document.getElementById("umbralAISettings").checkVisibility() && !!gUmbralAISettings.initialized')
    driver.execute_script('document.getElementById("umbralAIEnabled").checked=false;document.getElementById("umbralAIEnabled").dispatchEvent(new Event("command",{bubbles:true}))')
    driver.set_context("chrome")
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar").collapsed && document.getElementById("umbral-ai-sidebar-toggle").hidden')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-status").dataset.l10nId === "umbral-ai-request-cancelled"')
    deadline = time.monotonic() + 5
    while len(DISCONNECTED) < 3 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(DISCONNECTED) == 3, "Disabling left the active local request open"
    credentials = driver.execute_async_script('const done=arguments[0];Services.logins.searchLoginsAsync({origin:"chrome://umbral-ai",httpRealm:"Umbral local AI"}).then(v=>done(v.map(x=>x.password)))')
    assert credentials == ["temporary-test-secret"], "Disabling AI removed the saved credential"
    assert len(ENDPOINT_REQUESTS) == 7, "Settings/window operations sent an automatic request"

    # Exercise history through the actual sidebar and restart the same
    # temporary profile. Only fixture text is placed in its history file.
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",true)')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "#umbral-ai-sidebar-toggle")
    open_history(driver)
    wait_js(driver, '!document.getElementById("umbral-ai-history-delete-all").disabled && document.getElementById("umbral-ai-history-select").options.length > 1')
    click(driver, "#umbral-ai-history-delete-all")
    wait_js(driver, 'document.getElementById("umbral-ai-history-confirm").checkVisibility()')
    click(driver, "#umbral-ai-history-keep")
    assert driver.execute_script('return document.getElementById("umbral-ai-history-select").options.length > 1')
    click(driver, "#umbral-ai-history-delete-all")
    click(driver, "#umbral-ai-history-confirm")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length === 1')
    open_history(driver)
    click(driver, "#umbral-ai-history-new")
    wait_js(driver, '!!document.getElementById("umbral-ai-history-select").value')
    saved_id = driver.execute_script('return document.getElementById("umbral-ai-history-select").value')
    assert driver.execute_async_script('''
      const done=arguments[arguments.length-1], id=arguments[0];
      const m=ChromeUtils.importESModule("chrome://browser/content/UmbralAIHistoryService.sys.mjs").historyManager();
      m.normal().then(s=>s.append(id,0,{role:"user",content:"Retention fixture"})).then(done,e=>done(String(e)));
    ''', [saved_id]) is True
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Retention fixture")')
    history_file = PROFILE / "umbral-ai-history.json"
    assert not history_file.exists(), "default session mode wrote history"
    open_history(driver)
    click(driver, "#umbral-ai-history-new")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").value && document.getElementById("umbral-ai-history-select").value !== ' + json.dumps(saved_id))
    other_id = driver.execute_script('return document.getElementById("umbral-ai-history-select").value')
    assert driver.execute_async_script('''
      const done=arguments[arguments.length-1], id=arguments[0];
      const m=ChromeUtils.importESModule("chrome://browser/content/UmbralAIHistoryService.sys.mjs").historyManager();
      m.normal().then(s=>s.append(id,0,{role:"user",content:"Other conversation"})).then(done,e=>done(String(e)));
    ''', [other_id]) is True
    select_history(driver, saved_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Retention fixture")')
    driver.execute_script('''
      const input=document.getElementById("umbral-ai-sidebar-prompt");
      input.value="switch"; input.dispatchEvent(new Event("input",{bubbles:true}));
      document.getElementById("umbral-ai-sidebar-form").requestSubmit();
    ''')
    deadline = time.monotonic() + 10
    while len(ENDPOINT_REQUESTS) < 8 and time.monotonic() < deadline:
        time.sleep(0.05)
    assert len(ENDPOINT_REQUESTS) == 8
    select_history(driver, other_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Other conversation")')
    SWITCH_RELEASE.set()
    assert SWITCH_FINISHED.wait(10), "server did not complete switched request"
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-cancel").hidden')
    assert "late reply" not in driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent')
    select_history(driver, saved_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Retention fixture")')
    assert "late reply" not in driver.execute_script('return document.getElementById("umbral-ai-sidebar-conversation").textContent')
    open_history_settings(driver)
    driver.execute_script('document.getElementById("umbralAIHistoryPolicy").value="forever"')
    # A directory at the destination forces the atomic replacement to fail.
    history_file.mkdir()
    (history_file / "fixture").write_text("temporary test fixture")
    click(driver, "#umbralAIHistorySave")
    wait_js(driver, 'document.getElementById("umbralAIHistoryStatus").dataset.l10nId === "umbral-ai-history-error"')
    assert driver.execute_script('return Services.prefs.getStringPref("umbral.ai.history.mode","session")') == "session"
    (history_file / "fixture").unlink()
    history_file.rmdir()
    click(driver, "#umbralAIHistorySave")
    wait_js(driver, 'Services.prefs.getStringPref("umbral.ai.history.mode","") === "forever"')
    assert "Retention fixture" in history_file.read_text()
    committed = history_file.read_text()
    history_file.unlink()
    history_file.mkdir()
    (history_file / "fixture").write_text("temporary test fixture")
    driver.execute_script('document.getElementById("umbralAIHistoryPolicy").value="session"')
    click(driver, "#umbralAIHistorySave")
    wait_js(driver, 'document.getElementById("umbralAIHistoryStatus").dataset.l10nId === "umbral-ai-history-error"')
    assert driver.execute_script('return Services.prefs.getStringPref("umbral.ai.history.mode","")') == "forever"
    (history_file / "fixture").unlink()
    history_file.rmdir()
    history_file.write_text(committed)
    driver.set_context("chrome")
    normal_handle = driver.current_chrome_window_handle
    other_window = open_window(driver, False)
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length > 1')
    select_history(driver, saved_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Retention fixture")')
    click(driver, "#umbral-ai-sidebar-clear")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-conversation").textContent')
    driver.execute_script("window.close()")
    driver.switch_to_window(normal_handle, focus=False)
    driver.set_context("chrome")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-conversation").textContent')
    assert "Retention fixture" not in history_file.read_text(), "another window restored deleted history"
    open_history(driver)
    click(driver, "#umbral-ai-history-new")
    wait_js(driver, '!!document.getElementById("umbral-ai-history-select").value')
    saved_id = driver.execute_script('return document.getElementById("umbral-ai-history-select").value')
    assert driver.execute_async_script('''
      const done=arguments[arguments.length-1], id=arguments[0];
      const m=ChromeUtils.importESModule("chrome://browser/content/UmbralAIHistoryService.sys.mjs").historyManager();
      m.normal().then(s=>s.append(id,0,{role:"user",content:"Retention fixture"})).then(done,e=>done(String(e)));
    ''', [saved_id]) is True
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Retention fixture")')
    close(proc, driver)
    proc = driver = None
    proc, driver = launch()
    driver.set_context("chrome")
    wait_js(driver, 'window.gBrowserInit?.delayedStartupFinished')
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",true)')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length > 1')
    select_history(driver, saved_id)
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Retention fixture")')
    open_history_settings(driver)
    driver.execute_script('const p=document.getElementById("umbralAIHistoryPolicy");p.value="days";p.dispatchEvent(new Event("change",{bubbles:true}));document.getElementById("umbralAIHistoryDays").value="0"')
    assert driver.execute_script('return document.getElementById("umbralAIHistoryDays").checkVisibility()')
    click(driver, "#umbralAIHistorySave")
    wait_js(driver, 'document.getElementById("umbralAIHistoryStatus").dataset.l10nId === "umbral-ai-history-invalid-days"')
    assert driver.execute_script('return Services.prefs.getStringPref("umbral.ai.history.mode","")') == "forever"
    driver.execute_script('document.getElementById("umbralAIHistoryDays").value="1"')
    click(driver, "#umbralAIHistorySave")
    wait_js(driver, 'Services.prefs.getStringPref("umbral.ai.history.mode","") === "days"')
    driver.set_context("chrome")
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",false)')
    close(proc, driver)
    proc = driver = None
    saved = json.loads(history_file.read_text())
    for record in saved["conversations"]:
        record["updated"] = int((time.time() - 172800) * 1000)
    history_file.write_text(json.dumps(saved))
    proc, driver = launch()
    driver.set_context("chrome")
    wait_js(driver, 'window.gBrowserInit?.delayedStartupFinished')
    deadline = time.monotonic() + 30
    while json.loads(history_file.read_text())["conversations"] and time.monotonic() < deadline:
        time.sleep(0.1)
    assert not json.loads(history_file.read_text())["conversations"], "expiry required opening the sidebar"
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",true)')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length === 1')
    assert json.loads(history_file.read_text())["conversations"] == [], "expired history remained"
    open_history_settings(driver)
    driver.execute_script('document.getElementById("umbralAIHistoryPolicy").value="session"')
    click(driver, "#umbralAIHistorySave")
    wait_js(driver, 'Services.prefs.getStringPref("umbral.ai.history.mode","") === "session"')
    assert not history_file.exists(), "switching to session mode left a history file"
    driver.set_context("chrome")
    open_history(driver)
    click(driver, "#umbral-ai-history-new")
    wait_js(driver, '!!document.getElementById("umbral-ai-history-select").value')
    close(proc, driver)
    proc = driver = None
    proc, driver = launch()
    driver.set_context("chrome")
    wait_js(driver, 'window.gBrowserInit?.delayedStartupFinished')
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",true)')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length === 1')
    assert not history_file.exists(), "session history survived restart"
    driver.execute_script('Services.prefs.setStringPref("umbral.ai.history.mode","forever")')
    close(proc, driver)
    proc = driver = None
    history_file.write_text("{invalid fixture")
    proc, driver = launch()
    driver.set_context("chrome")
    wait_js(driver, 'window.gBrowserInit?.delayedStartupFinished')
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",true)')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-status").dataset.l10nId === "umbral-ai-history-error"')
    assert history_file.read_text() == "{invalid fixture", "corrupt file was overwritten"
    close(proc, driver)
    proc = driver = None
    recovery_data = {"version": 1, "conversations": [{"id": "recovery-fixture", "updated": int(time.time() * 1000), "revision": 1, "messages": [{"role": "user", "content": "Committed fixture"}]}]}
    history_file.write_text(json.dumps(recovery_data))
    temporary_file = PROFILE / "umbral-ai-history.tmp"
    temporary_file.write_text('{"version":1,"conversations":[')
    proc, driver = launch()
    driver.set_context("chrome")
    wait_js(driver, 'window.gBrowserInit?.delayedStartupFinished')
    driver.execute_script('Services.prefs.setBoolPref("umbral.ai.enabled",true)')
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "#umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-status").dataset.l10nId === "umbral-ai-history-interrupted"')
    assert temporary_file.exists() and json.loads(history_file.read_text()) == recovery_data
    click(driver, "#umbral-ai-history-recover")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length === 2')
    assert not temporary_file.exists() and json.loads(history_file.read_text()) == recovery_data
    print(json.dumps({
        "result": "PASS",
        "welcome_default_off_and_not_now": True,
        "enable_save_open_no_traffic": True,
        "manual_send_only": True,
        "enter_sends_shift_enter_newline_and_ime_safe": True,
        "visible_waiting_indicator": True,
        "right_sidebar_resize_and_toggle": True,
        "hide_preserves_clear_erases": True,
        "per_window_and_private_conversations": True,
        "cancel_closes_request": True,
        "clear_cancels_request_and_erases_conversation": True,
        "server_continues_after_clear": True,
        "previous_messages_sent_as_context": True,
        "disable_closes_panel_and_retains_credentials": True,
        "history_retention_and_restart": True,
        "private_session_closed": True,
        "switch_rejects_late_reply": True,
        "cross_window_delete": True,
        "history_storage_errors_and_recovery": True,
        "local_requests": len(ENDPOINT_REQUESTS),
    }))
finally:
    try:
        if proc and driver:
            close(proc, driver)
    finally:
        server.shutdown()
        server.server_close()
        shutil.rmtree(PROFILE, ignore_errors=True)
