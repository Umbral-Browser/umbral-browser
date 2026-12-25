# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Exercise Umbral-specific settings with one disposable profile and local fixtures.

UMBRAL_TEST_GUI=1 also tests onboarding. UMBRAL_TEST_OLLAMA_MODEL and
UMBRAL_TEST_GITHUB explicitly opt into two read-only service checks and one
artificial prompt to an existing local model. Neither service is needed by CI.
"""
import base64
import http.server
import json
import os
import shutil
import threading
import time
from pathlib import Path

from umbral_fixture import ROOT, close, launch, profile, wait_js

DESCRIPTOR = "/search/private/opensearch.xml?autocomplete="
UNAVAILABLE = "/offline/opensearch.xml?autocomplete="
requests = []
messages = []
PAGE = b"""<!doctype html><meta charset="utf-8"><title>Fixture</title>
<h1>Visible heading</h1><p id="quote">Before selected words after</p>
<p style="display:none">hidden secret</p><p hidden>hidden attribute</p>
<form><p>form secret</p><input value="private value"><textarea>private field</textarea></form>
<p contenteditable="true">editable secret</p><div id="long"></div>"""


class Handler(http.server.BaseHTTPRequestHandler):
    def send_data(self, data, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == UNAVAILABLE:
            requests.append(self.path)
            self.send_error(503)
        elif self.path.startswith("/search/"):
            requests.append(self.path)
            doc = f"""<?xml version="1.0" encoding="UTF-8"?>
              <OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
              <ShortName>Fixture Search</ShortName><Description>Local only</Description>
              <Url type="text/html" method="GET" template="{origin}/query?q={{searchTerms}}"/>
              </OpenSearchDescription>"""
            self.send_data(doc.encode(), "application/opensearchdescription+xml")
        elif self.path == "/page":
            self.send_data(PAGE, "text/html;charset=utf-8")
        else:
            self.send_error(404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        messages.append((self.path, body, self.headers.get("Authorization")))
        self.send_data(b'{"choices":[{"message":{"content":"Only approved content."}}]}', "application/json")

    def log_message(self, *_):
        pass


def click(driver, element):
    driver.execute_script('document.getElementById(arguments[0]).click()', [element])


def assert_status(driver, element, message, timeout=15):
    wait_js(driver, f'document.getElementById("{element}").dataset.l10nId === "{message}"', timeout)


def screenshot(driver, name):
    if os.environ.get("UMBRAL_VISUAL_DIR"):
        path = Path(os.environ["UMBRAL_VISUAL_DIR"])
        path.mkdir(parents=True, exist_ok=True)
        (path / (name + ".png")).write_bytes(base64.b64decode(driver.screenshot()))


def search(driver):
    if os.environ.get("UMBRAL_TEST_GUI"):
        driver.set_context("chrome")
        wait_js(driver, '!!document.getElementById("zen-welcome-start-button")')
        click(driver, "zen-welcome-start-button")
        wait_js(driver, '!!document.getElementById("zen-welcome-searxng-url")')
        driver.execute_script('document.getElementById("zen-welcome-searxng-url").value=arguments[0]', [origin + "/search/private/"])
        click(driver, "zen-welcome-searxng-add")
        assert_status(driver, "zen-welcome-searxng-status", "zen-welcome-searxng-http-local-confirm")
        assert not requests
        click(driver, "zen-welcome-searxng-add")
        assert_status(driver, "zen-welcome-searxng-status", "zen-welcome-searxng-added")
        assert requests == [DESCRIPTOR], requests
        for step in ["theme", "finish"]:
            driver.execute_script('document.querySelector("#zen-welcome-page-buttons button").click()')
            wait_js(driver, f'!!document.querySelector(".zen-welcome-page[page={step}]")')
        wait_js(driver, '!!document.getElementById("zen-welcome-release-check")')
        assert driver.execute_script('return !document.getElementById("zen-welcome-release-check").checked')
        driver.execute_script('document.querySelector("#zen-welcome-page-buttons button:last-child").click()')
        wait_js(driver, '!document.getElementById("zen-welcome")')
        driver.set_context("content")
        driver.switch_to_window(driver.window_handles[-1])
    for n in range(len(requests), 2):
        driver.set_context("content")
        driver.navigate("about:preferences#search")
        wait_js(driver, 'document.getElementById("umbralSearxngUrl")?.checkVisibility()')
        if n == 0:
            driver.execute_script('document.getElementById("umbralSearxngUrl").value=arguments[0]', [origin + "/search/private/"])
        else:
            wait_js(driver, 'document.getElementById("umbralSearxngUrl").value.endsWith("/search/private")')
            assert driver.execute_script('return document.getElementById("umbralSearxngUrl").value') == origin + "/search/private"
        click(driver, "umbralSearxngAdd")
        assert_status(driver, "umbralSearxngStatus", "zen-searxng-http-local-confirm")
        assert len(requests) == n
        click(driver, "umbralSearxngAdd")
        assert_status(driver, "umbralSearxngStatus", "zen-searxng-added")
        assert requests == [DESCRIPTOR] * (n + 1), requests
        driver.navigate("about:blank")
    driver.navigate("about:preferences#search")
    wait_js(driver, 'document.getElementById("umbralSearxngUrl")?.value.endsWith("/search/private")')
    driver.execute_script('document.getElementById("umbralSearxngUrl").value += "?bad=1"')
    click(driver, "umbralSearxngAdd")
    assert_status(driver, "umbralSearxngStatus", "zen-searxng-invalid-url")
    assert len(requests) == 2
    print("PASS SearXNG", requests, flush=True)


def rejected_search_update(driver):
    """The packaged browser must keep a usable engine if its replacement fails."""
    driver.set_context("chrome")
    engine_id = driver.execute_script("""
        return Services.prefs.getStringPref("umbral.search.searxng.engineId");
    """)
    assert engine_id
    driver.set_context("content")
    driver.execute_script(
        'document.getElementById("umbralSearxngUrl").value=arguments[0]', [origin + "/offline"]
    )
    click(driver, "umbralSearxngAdd")
    assert_status(driver, "umbralSearxngStatus", "zen-searxng-http-local-confirm")
    assert requests == [DESCRIPTOR, DESCRIPTOR]
    click(driver, "umbralSearxngAdd")
    assert_status(driver, "umbralSearxngStatus", "zen-searxng-error")
    # Only the rejected endpoint should be contacted. Restoring from the
    # network would lose the user's engine if the old instance is offline too.
    assert requests == [DESCRIPTOR, DESCRIPTOR, UNAVAILABLE], requests
    driver.set_context("chrome")
    assert driver.execute_script("""
        const { SearchService } = ChromeUtils.importESModule(
          "moz-src:///toolkit/components/search/SearchService.sys.mjs"
        );
        const id = Services.prefs.getStringPref("umbral.search.searxng.engineId");
        const saved = Services.prefs.getStringPref("umbral.search.searxng.openSearchUrl");
        return id === arguments[0] && saved === arguments[1] &&
          SearchService.getEngineById(id)?.name === "Fixture Search";
    """, [engine_id, origin + DESCRIPTOR])
    driver.set_context("content")
    print("PASS SearXNG preserved the original engine after HTTP 503 without retrying it", flush=True)


def versions(driver):
    version = json.loads((ROOT / "package.json").read_text())["version"]
    driver.set_context("chrome")
    wait_js(driver, "window.gBrowserInit?.delayedStartupFinished")
    runtime = driver.execute_script("""
        return [Services.appinfo.version,
          ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs").AppConstants.MOZ_APP_VERSION_DISPLAY,
          Services.prefs.getStringPref("app.update.url"), Services.prefs.prefIsLocked("app.update.url"),
          Services.prefs.getBoolPref("extensions.update.enabled"), Services.prefs.getBoolPref("umbral.releases.enabled"),
          Services.prefs.getStringPref("browser.contentblocking.category"),
          Services.prefs.getBoolPref("privacy.fingerprintingProtection"),
          Services.prefs.getBoolPref("toolkit.telemetry.enabled"),
          Services.prefs.getBoolPref("datareporting.healthreport.uploadEnabled"),
          Services.prefs.getBoolPref("datareporting.usage.uploadEnabled"),
          Services.policies.isAllowed("appUpdate")];
    """)
    assert runtime == [version, version, "", True, True, False, "strict", True, False, False, False, False], runtime
    platform, gecko, current, target = driver.execute_async_script("""
        const done = arguments[0];
        const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        const {AppConstants} = ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs");
        AddonManager.getAddonByID("uBlock0@raymondhill.net").then(addon => {
          const testURL = "https://example.invalid/%APP_VERSION%/%CURRENT_APP_VERSION%";
          done([Services.appinfo.platformVersion, AppConstants.ZEN_FIREFOX_VERSION,
            AddonManager.escapeAddonURI(addon, testURL), AddonManager.escapeAddonURI(addon, testURL, "999.0")]);
        });
    """)
    assert platform == gecko and platform != version, (platform, gecko, version)
    assert current == f"https://example.invalid/{platform}/{platform}", current
    assert target == f"https://example.invalid/999.0/{platform}", target
    driver.set_context("content")
    driver.navigate("chrome://browser/content/umbral-version.html?v=0.0.0")
    wait_js(driver, 'document.getElementById("version").textContent.trim().endsWith(' + json.dumps(version) + ')')
    wait_js(driver, 'document.querySelector("header img")?.naturalWidth === 128')
    assert driver.execute_script('return document.querySelector("header img").src') == "chrome://branding/content/icon128.png"
    assert driver.execute_script('return document.getElementById("engines").textContent') == f"Zen 1.26b · Gecko {gecko}"
    assert driver.execute_script('return document.getElementById("version-settings").href') == "about:preferences#umbral"
    driver.navigate("about:preferences#umbral")
    wait_js(driver, 'document.getElementById("umbralSettings").checkVisibility() && gUmbralSettings.initialized')
    wait_js(driver, """getComputedStyle(document.getElementById("categories").shadowRoot.querySelector(".logo"))
                        .backgroundImage.includes("chrome://branding/content/icon128.png")""")
    assert driver.execute_script('return !document.getElementById("umbralReleaseEnabled").checked && document.getElementById("umbralReleaseCheck").disabled')
    click(driver, "umbralReleaseEnabled")
    wait_js(driver, '!document.getElementById("umbralReleaseCheck").disabled')
    driver.set_context("chrome")
    assert not driver.execute_script('return Services.prefs.prefHasUserValue("umbral.releases.lastAttempt")')
    driver.execute_script("Services.io.offline = true")
    driver.set_context("content")
    click(driver, "umbralReleaseCheck")
    assert_status(driver, "umbralReleaseStatus", "umbral-release-offline")
    driver.set_context("chrome")
    driver.execute_script("Services.io.offline = false")
    assert not driver.execute_script('return Services.prefs.prefHasUserValue("umbral.releases.lastAttempt")')
    if os.environ.get("UMBRAL_TEST_GITHUB"):
        driver.set_context("content")
        click(driver, "umbralReleaseCheck")
        wait_js(driver, '["umbral-release-current","umbral-release-notice"].includes(document.getElementById("umbralReleaseStatus").dataset.l10nId)')
        print("PASS GitHub", driver.execute_script('return document.getElementById("umbralReleaseStatus").dataset.l10nId'), flush=True)
    driver.set_context("chrome")
    show = """
      const done = arguments[0], mod = ChromeUtils.importESModule("chrome://browser/content/UmbralRelease.sys.mjs");
      mod.showRelease({version:"8.0.1",url:mod.RELEASES+"/tag/v8.0.1"},new AbortController().signal)
        .then(done, error => done(String(error)));
    """
    assert driver.execute_async_script(show) is True
    notice = 'gNotificationBox.getNotificationWithValue("umbral-new-stable-release")'
    wait_js(driver, notice + '?.buttonContainer.querySelector(".notification-button")?.checkVisibility()')
    wait_js(driver, '!' + notice + '.buttonContainer.querySelector(".notification-button").disabled')
    screenshot(driver, "notification")
    driver.execute_script(notice + ".dismiss()")
    wait_js(driver, "!" + notice)
    assert driver.execute_async_script(show) is True
    wait_js(driver, '!' + notice + '.buttonContainer.querySelector(".notification-button").disabled')
    target = driver.execute_script("""
      const original = window.openTrustedLinkIn;
      let target;
      try {
        window.openTrustedLinkIn = (url, where) => { target = [url, where]; };
        gNotificationBox.getNotificationWithValue("umbral-new-stable-release").buttonContainer
          .querySelector(".notification-button").click();
      } finally { window.openTrustedLinkIn = original; }
      return target;
    """)
    assert target == ["https://github.com/Umbral-Browser/umbral-browser/releases/tag/v8.0.1", "tab"], target
    driver.set_context("content")
    click(driver, "umbralReleaseEnabled")
    click(driver, "umbralAllProfiles")
    driver.navigate("about:home")
    wait_js(driver, 'document.getElementById("umbral-home-trackers-tooltip")?.dataset.l10nId === "umbral-home-tracker-current"')
    driver.navigate("about:preferences#umbral")
    wait_js(driver, 'gUmbralSettings.initialized && !document.getElementById("umbralAllProfiles").checked')
    click(driver, "umbralAllProfiles")
    driver.navigate("about:home")
    wait_js(driver, 'document.getElementById("umbral-home-trackers-tooltip")?.dataset.l10nId === "umbral-home-tracker-tooltip"')
    print("PASS binary/version page, protections, opt-in, offline, dismiss/link and profile scope", runtime, flush=True)

def page_text(driver):
    driver.set_context("content")
    driver.navigate("about:preferences#umbralAI")
    wait_js(driver, "gUmbralAISettings.initialized")
    assert driver.execute_script('return document.getElementById("umbralOllamaCheck").disabled')
    driver.execute_script("""
      const ai = gUmbralAISettings;
      ai.endpoint.value = arguments[0] + "/old";
      ai.model.value = "fixture";
      ai.apiKey.value = "old-endpoint-only";
      ai.enabled.checked = true;
      ai.saveConfiguration();
    """, [origin])
    assert_status(driver, "umbralAIConfigStatus", "umbral-ai-config-saved")
    driver.execute_script("""
      const ai = gUmbralAISettings;
      ai.endpoint.value = arguments[0] + "/v1";
      ai.configStatus.dataset.l10nId = "umbral-ai-heading";
      ai.saveConfiguration();
    """, [origin])
    assert_status(driver, "umbralAIConfigStatus", "umbral-ai-config-saved")
    driver.navigate(origin + "/page")
    driver.execute_script("""
      const range = document.createRange(), node = document.getElementById("quote").firstChild;
      range.setStart(node, 7);
      range.setEnd(node, 21);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    """)
    driver.set_context("chrome")
    wait_js(driver, '!!window.gUmbralLocalAISidebar && !document.getElementById("umbral-ai-sidebar-toggle").hidden')
    click(driver, "umbral-ai-sidebar-toggle")
    wait_js(driver, 'document.getElementById("umbral-ai-history-select").options.length === 1')
    click(driver, "umbral-ai-add-selection")
    assert_status(driver, "umbral-ai-source-status", "umbral-ai-source-review", 5)
    prompt = 'document.getElementById("umbral-ai-sidebar-prompt")'
    assert driver.execute_script("return " + prompt + ".value") == "selected words"
    assert not messages, messages
    driver.execute_script(prompt + '.value = "Review this"')
    click(driver, "umbral-ai-add-page")
    wait_js(driver, prompt + '.value.includes("Visible heading")')
    draft = driver.execute_script("return " + prompt + ".value")
    assert draft == "Review this\n\nVisible heading Before selected words after", draft
    assert not messages, messages
    screenshot(driver, "page-review")
    driver.set_context("content")
    driver.execute_script('document.getElementById("long").textContent = "a".repeat(9000)')
    driver.set_context("chrome")
    click(driver, "umbral-ai-add-page")
    assert_status(driver, "umbral-ai-source-status", "umbral-ai-source-truncated")
    assert driver.execute_script("return " + prompt + ".value.length") == 4000
    assert not messages
    driver.execute_script(prompt + '.value = "approved: selected words";' + prompt + '.dispatchEvent(new Event("input"))')
    click(driver, "umbral-ai-sidebar-send")
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-conversation").textContent.includes("Only approved content.")')
    assert messages == [("/v1/chat/completions", {"model": "fixture",
                        "messages": [{"role": "user", "content": "approved: selected words"}]}, None)], messages
    driver.set_context("content")
    driver.navigate("about:preferences#umbralAI")
    wait_js(driver, "gUmbralAISettings.initialized")
    driver.set_context("chrome")
    click(driver, "umbral-ai-add-page")
    assert_status(driver, "umbral-ai-source-status", "umbral-ai-source-empty")
    click(driver, "umbral-ai-sidebar-clear")
    wait_js(driver, "window.gUmbralLocalAISidebar.conversation.length === 0")
    click(driver, "umbral-ai-sidebar-close")
    print("PASS draft review, selection, text limits, protected pages and credential binding", flush=True)


def ollama(driver, model):
    driver.set_context("content")
    driver.navigate("about:preferences#umbralAI")
    wait_js(driver, "gUmbralAISettings.initialized && !gUmbralAISettings.check.disabled")
    click(driver, "umbralOllamaCheck")
    assert_status(driver, "umbralOllamaStatus", "umbral-ollama-found", 10)
    names = driver.execute_script('return Array.from(gUmbralAISettings.models.options).map(o=>o.value)')
    assert model in names, "The requested local model is not installed"
    driver.execute_script("""
      const select = gUmbralAISettings.models;
      select.value = arguments[0];
      select.dispatchEvent(new Event("change"));
    """, [model])
    assert driver.execute_script('return gUmbralAISettings.endpoint.value') == "http://127.0.0.1:11434/v1"
    assert driver.execute_script('return gUmbralAISettings.model.value') == model
    click(driver, "umbralAISave")
    assert_status(driver, "umbralAIConfigStatus", "umbral-ai-config-saved")
    screenshot(driver, "ollama-models")
    driver.set_context("chrome")
    click(driver, "umbral-ai-sidebar-toggle")
    driver.execute_script("""
      const input = document.getElementById("umbral-ai-sidebar-prompt");
      input.value = "Answer with the number only. What is 6 times 7?";
      input.dispatchEvent(new Event("input"));
    """)
    start = time.monotonic()
    click(driver, "umbral-ai-sidebar-send")
    wait_js(driver, '!document.getElementById("umbral-ai-sidebar-cancel").hidden')
    wait_js(driver, 'document.getElementById("umbral-ai-sidebar-cancel").hidden', 70)
    answer = driver.execute_script('return window.gUmbralLocalAISidebar.conversation.at(-1)')
    assert answer["role"] == "assistant" and "42" in answer["content"], (
        answer, driver.execute_script('return document.getElementById("umbral-ai-sidebar-status").textContent'))
    print("PASS Ollama", model, "6 × 7 = 42", round(time.monotonic() - start, 2), "s", flush=True)


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    if os.environ.get("UMBRAL_TEST_GUI"):
        with (profile / "user.js").open("a") as out:
            out.write('user_pref("zen.welcome-screen.seen",false);\n')
    proc = driver = None
    try:
        proc, driver = launch()
        search(driver)
        rejected_search_update(driver)
        versions(driver)
        page_text(driver)
        if os.environ.get("UMBRAL_TEST_OLLAMA_MODEL"):
            ollama(driver, os.environ["UMBRAL_TEST_OLLAMA_MODEL"])
    finally:
        if driver:
            close(proc, driver)
        server.shutdown()
        server.server_close()
        shutil.rmtree(profile, ignore_errors=True)
