# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Test actual network blocking and opt-in site layout on a disposable profile."""

import base64
import http.server
import json
import os
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

AD = "/ads/banners/banner.jpg"
NORMAL = "/normal.jpg"
SVG = b"""<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100">
<rect rx="16" width="300" height="100" fill="#255E52"/>
<text x="150" y="58" font-family="sans-serif" text-anchor="middle" fill="white" font-size="18">Imagen de control</text></svg>"""
PAGE = b"""<!doctype html><meta charset="UTF-8"><title>Control de espacios</title>
<style>body {margin:24px auto; width: min(94%, 680px); font: 17px/1.5 sans-serif; color:#172a2a}
section {min-height:180px;background:#edf2f2} h1 {font-size:24px} img {display:block}
article {border-left:4px solid #255E52;padding: 12px 20px;margin-block:16px}
#legit {min-height:130px} #mixed {min-height:60px}</style>
<h1>Prueba local de espacios publicitarios</h1>
<section id="reserved"><div class="ad-slot">Publicidad</div><img id="ad" src="/ads/banners/banner.jpg" alt=""></section>
<article id="content">Texto entre anuncios. Este contenido debe permanecer visible.</article>
<section id="legit"><div class="ad-slot" hidden></div><img id="normal" src="/normal.jpg" alt="Control"></section>
<section id="mixed"><div class="ad-slot" hidden></div><a href="#content">Enlace al contenido</a></section>
<section id="empty"></section>
<div id="dynamic"></div>"""
HOST = "umbralcheck.test"
received = []


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        received.append(path)
        if path in [AD, NORMAL]:
            data, kind = SVG, "image/svg+xml"
        elif path == "/":
            data, kind = PAGE, "text/html;charset=utf-8"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


@contextmanager
def control_server():
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=server.serve_forever, daemon=True)
    worker.start()
    try:
        yield f"http://{HOST}:{server.server_port}/"
    finally:
        server.shutdown()
        server.server_close()
        worker.join(timeout=3)


def visit(driver, url):
    driver.set_context("content")
    received.clear()
    driver.navigate(url)
    return read_fixture(driver)


def read_fixture(driver):
    driver.set_context("content")
    deadline = time.monotonic() + 15
    while not driver.execute_script(
        'return document.getElementById("normal")?.naturalWidth === 300 && document.getElementById("ad").complete'
    ):
        if time.monotonic() > deadline:
            raise TimeoutError("The ad and control image requests did not finish")
        time.sleep(0.05)
    time.sleep(0.55)
    data = driver.execute_script("""
        const get = id => document.getElementById(id);
        const metrics = {
          ad: get("ad").naturalWidth, control: get("normal").naturalWidth,
          marker: getComputedStyle(document.querySelector("#reserved .ad-slot")).display,
        };
        for (const id of ["reserved", "legit", "content", "mixed", "empty"]) {
          metrics[id] = get(id).getBoundingClientRect().height;
        }
        return metrics;
    """)
    data.update(blocked=AD not in received and data["ad"] == 0,
                controlRequest=NORMAL in received)
    assert data["controlRequest"] and data["control"] == 300, data
    assert min(data[k] for k in ["legit", "mixed", "empty", "content"]) > 0, data
    return data


def screenshot(driver, name):
    if os.environ.get("UMBRAL_VISUAL_DIR"):
        directory = Path(os.environ["UMBRAL_VISUAL_DIR"])
        directory.mkdir(parents=True, exist_ok=True)
        (directory / (name + ".png")).write_bytes(base64.b64decode(driver.screenshot()))


def exercise(driver, url):
    from umbral_fixture import wait_js

    base = visit(driver, url)
    print("Default", json.dumps(base), flush=True)
    screenshot(driver, "slots-before")
    assert base["reserved"] == 180 and base["blocked"], base
    driver.navigate("about:preferences#umbral")
    wait_js(driver, 'document.getElementById("umbralSettings").checkVisibility() && gUmbralSettings.initialized')
    driver.execute_script("""
      const field = document.getElementById("umbralSiteHost");
      field.value = "*.test";
      document.getElementById("umbralSiteForm").requestSubmit();
    """)
    wait_js(driver, 'document.getElementById("umbralSiteStatus").dataset.l10nId === "umbral-sites-invalid"')
    driver.execute_script("""
      document.getElementById("umbralSiteHost").value = arguments[0];
      document.getElementById("umbralSiteForm").requestSubmit();
    """, [HOST])
    wait_js(driver, 'document.querySelector("#umbralSiteList li")?.textContent.includes("umbralcheck.test")')
    screenshot(driver, "umbral-settings")
    after = visit(driver, url)
    print("Opt-in", json.dumps(after), flush=True)
    screenshot(driver, "slots-after")
    assert after["blocked"] and after["reserved"] == 0, after
    assert all(after[k] == base[k] for k in ["legit", "content", "mixed", "empty"])
    driver.execute_script("""
      const slot = document.getElementById("dynamic");
      slot.style.minHeight = "100px";
      slot.innerHTML = '<ins class="adsbygoogle" data-ad-status="unfilled"></ins>';
    """)
    wait_js(driver, 'document.getElementById("dynamic").offsetHeight === 0', 5)
    driver.execute_script("document.getElementById('dynamic').append('Contenido nuevo')")
    wait_js(driver, 'document.getElementById("dynamic").offsetHeight >= 100', 5)
    driver.execute_script("document.getElementById('reserved').append('Texto legítimo')")
    wait_js(driver, 'document.getElementById("reserved").offsetHeight >= 180', 5)
    assert visit(driver, url.replace(HOST, "second.test"))["reserved"] == 180
    driver.navigate("about:preferences#umbral")
    wait_js(driver, '!!document.querySelector("#umbralSiteList button")')
    driver.execute_script('document.querySelector("#umbralSiteList button").click()')
    wait_js(driver, '!document.querySelector("#umbralSiteList button")')
    assert visit(driver, url)["reserved"] == 180


def addon(driver):
    driver.set_context("chrome")
    data = driver.execute_async_script("""
      const done = arguments[0];
      ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs")
        .AddonManager.getAddonByID("uBlock0@raymondhill.net")
        .then(a => done(a ? { enabled: a.isActive, version: a.version, signedState: a.signedState } : null));
    """)
    assert data and data["enabled"] and data["signedState"] > 0, data
    return data


def extension_errors(driver):
    driver.set_context("chrome")
    return driver.execute_script("""
        return Services.console.getMessageArray()
          .filter(m => /ExtensionStorageIDB|TransactionInactiveError|InvalidStateError.+IDB|Error while loading.*uBlock0.*manifest/.test(m.message))
          .slice(-5).map(m => [m.sourceName, m.lineNumber, m.errorMessage || m.message.slice(0,650)]);
    """)


def update_ubo(driver):
    driver.set_context("chrome")
    driver.timeout.script = 120
    status = driver.execute_async_script("""
        const done = arguments[0];
        const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        AddonManager.getAddonByID("uBlock0@raymondhill.net").then(addon => {
          let updating = false;
          addon.findUpdates({
            onUpdateAvailable(_old, install) {
              updating = true;
              install.addListener({
                onInstallPostponed() { done("staged"); },
                onInstallEnded() { done("updated"); },
                onDownloadFailed() { done("download error"); },
                onInstallFailed() { done("install error"); }
              });
              install.install().catch(e => done(String(e)));
            },
            onUpdateFinished(_old, code) {
              if (!updating) done(code === 0 ? "current" : "update error " + code);
            }
          }, AddonManager.UPDATE_WHEN_USER_REQUESTED);
        }, e => done(String(e)));
    """)
    driver.timeout.script = 30
    assert status in ("updated", "current", "staged"), status
    print("Signed extension check in isolated profile:", status, addon(driver), flush=True)
    return status


def run_checks(url, profile, destination):
    from umbral_fixture import close, launch, wait_js

    relocate = bool(os.environ.get("UMBRAL_RELOCATE"))

    with (profile / "user.js").open("a") as out:
        out.write('user_pref("network.dns.localDomains","umbralcheck.test,second.test");\n')
    results = []
    runs = int(os.environ.get("UMBRAL_BLOCK_RUNS", "1"))
    delay = os.environ.get("UMBRAL_BLOCK_STARTUP_DELAY")
    if delay is not None and (runs < 2 or float(delay) < 0):
        raise ValueError("The launch URL check needs a restart and a nonnegative attachment delay")
    for index in range(runs):
        # Pass the page at launch so that list loading and the first network
        # request race as they would when following a link from another app.
        on_start = index > 0 and delay is not None
        received.clear()
        proc, driver = launch(profile=profile, url=url if on_start else None,
                              delay=float(delay) if on_start else 0)
        try:
            wait_js(driver, 'document.readyState === "complete"')
            if index == 0:
                # The bundled signed extension initializes its filter lists
                # on first use. Later restarts are tested separately.
                time.sleep(float(os.environ.get("UMBRAL_BLOCK_FIRST_WAIT", "6")))
            else:
                time.sleep(float(os.environ.get("UMBRAL_BLOCK_WAIT", "1")))
            item = addon(driver)
            if index == 0 and (relocate or os.environ.get("UMBRAL_UBO_UPDATE")):
                previous_version = item["version"]
                status = update_ubo(driver)
                if relocate:
                    assert status == "staged", "Relocation requires a staged signed update"
                if status == "staged":
                    close(proc, driver)
                    if relocate:
                        # Remove the old location, as on a real profile migration.
                        profile = profile.rename(destination)
                    proc, driver = launch(profile=profile)
                time.sleep(4)
                item = addon(driver)
                if status == "staged":
                    assert item["version"] != previous_version, item
                    item["relocated"] = relocate
            if index == 0 and not os.environ.get("UMBRAL_BLOCK_ONLY"):
                exercise(driver, url)
            if on_start:
                item["startup"] = read_fixture(driver)
            item.update(visit(driver, url))
            item["extensionErrors"] = extension_errors(driver)
            if not item["blocked"]:
                time.sleep(5)
                item["blockedOnRetry"] = visit(driver, url)["blocked"]
                item["extensionErrors"] = extension_errors(driver)
            print(json.dumps({"run": index + 1, **item}), flush=True)
            results.append(item)
        finally:
            if proc.poll() is None:
                close(proc, driver)
    assert results and all(r["blocked"] for r in results), results
    assert all(r["startup"]["blocked"] for r in results if "startup" in r), results
    assert all(not r["extensionErrors"] for r in results), results
    print(json.dumps({"result": "PASS", "runs": len(results), "networkBlocking": True}))


def main():
    from umbral_fixture import profile

    with tempfile.TemporaryDirectory(dir=profile.parent) as temp, control_server() as url:
        run_checks(url, profile, Path(temp) / "moved-profile")


if __name__ == "__main__":
    main()
