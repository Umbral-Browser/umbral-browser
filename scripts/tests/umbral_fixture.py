# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


"""Shared launcher for Marionette tests with isolated desktop and profile data."""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from umbral_environment import test_environment

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "engine/testing/marionette/client"))
sys.path.extend(str(path) for path in (ROOT / "engine/testing/mozbase").iterdir() if path.is_dir())
sys.path.insert(0, str(ROOT / "engine/python/mozterm"))
# Both hosts use the matching client that ships in the engine checkout.
for package in ("distro", "redo"):
    sys.path.insert(0, str(ROOT / "engine/third_party/python" / package))
from marionette_driver import errors, marionette

BIN = Path(os.environ.get("UMBRAL_TEST_BINARY", ROOT / "engine/obj-x86_64-pc-linux-gnu/dist/bin/zen"))
_profile_directory = tempfile.TemporaryDirectory(prefix="umbral-feature-test-")
profile = Path(_profile_directory.name)
COMMON_PREFS = (
    'user_pref("remote.prefs.recommended", false);\n'
    'user_pref("marionette.port", 0);\n'
    'user_pref("browser.shell.checkDefaultBrowser", false);\n'
    'user_pref("browser.startup.homepage", "about:home");\n'
    'user_pref("browser.startup.page", 1);\n'
)
(profile / "user.js").write_text(COMMON_PREFS + 'user_pref("zen.welcome-screen.seen", true);\n')


def _stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()


def launch(*, url=None, delay=0, binary=BIN, profile=profile, gui=False, socket_timeout=None):
    port_file = profile / "MarionetteActivePort"
    port_file.unlink(missing_ok=True)
    args = [str(binary), "-no-remote", "-profile", str(profile), "-marionette"]
    env = test_environment()
    if gui or os.environ.get("UMBRAL_TEST_GUI"):
        env.pop("MOZ_HEADLESS", None)
        if not env.get("WAYLAND_DISPLAY") and not env.get("DISPLAY") and shutil.which("xvfb-run"):
            args = ["xvfb-run", "-a", *args]
    else:
        args.insert(1, "-headless")
    if url:
        args.append(url)
    with open(os.environ.get("UMBRAL_TEST_LOG") or os.devnull, "ab") as log:
        proc = subprocess.Popen(
            args, stdout=log, stderr=subprocess.STDOUT, start_new_session=os.name == "posix", env=env
        )
    started = False
    last_error = None
    try:
        if delay:
            time.sleep(delay)
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise RuntimeError(f"Browser exit {proc.returncode}") from last_error
            try:
                port = int(port_file.read_text().strip())
                driver = marionette.Marionette(host="127.0.0.1", port=port, socket_timeout=socket_timeout)
                driver.start_session()
                started = True
                return proc, driver
            except (OSError, ValueError, errors.MarionetteException) as error:
                # The port file can be visible before the socket is ready.
                last_error = error
                time.sleep(0.25)
        raise RuntimeError("Marionette unavailable") from last_error
    finally:
        if not started:
            _stop(proc)


def open_window(driver, private=False):
    driver.set_context("chrome")
    before = set(driver.chrome_window_handles)
    driver.execute_script("OpenBrowserWindow({private: arguments[0]})", [private])
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        added = set(driver.chrome_window_handles) - before
        if added:
            handle = added.pop()
            driver.switch_to_window(handle)
            driver.set_context("chrome")
            wait_js(driver, "window.gBrowserInit?.delayedStartupFinished && window.gZenStartup?.isReady")
            # Zen may replace the startup placeholder after opening the window.
            driver.switch_to_window(handle, focus=False)
            driver.set_context("content")
            return driver.current_window_handle
        time.sleep(0.1)
    raise RuntimeError("New browser window did not open")


def close(proc, driver):
    try:
        driver.set_context("chrome")
        driver.execute_script(
            "Services.tm.dispatchToMainThread(() => Services.startup.quit(Ci.nsIAppStartup.eAttemptQuit))"
        )
        if proc.wait(timeout=20) != 0:
            raise RuntimeError(f"Test browser shutdown failed with status {proc.returncode}")
    finally:
        _stop(proc)


def wait_js(driver, script, timeout=20, *, during_navigation=False):
    end = time.monotonic() + timeout
    last_error = None
    while time.monotonic() < end:
        try:
            value = driver.execute_script("return (" + script + ")")
            if value:
                return value
        except errors.JavascriptException as error:
            if not during_navigation:
                raise
            last_error = error
        time.sleep(0.05)
    raise RuntimeError("Condition timed out: " + script) from last_error


def check_ublock_action(driver):
    """Check that the toolbar action has a clickable target in this window."""
    driver.set_context("chrome")
    wait_js(driver, """(() => {
        const button = document.querySelector('.webextension-browser-action[data-extensionid="uBlock0@raymondhill.net"]');
        if (!button?.dataset.l10nId || !button.getAttribute("style") ||
            !button.querySelector(".unified-extensions-item-message-default")?.dataset.l10nId ||
            button.closest("#urlbar-container") || !button.closest("#nav-bar")) {
            return false;
        }
        const {x, y, width, height} = button.getBoundingClientRect();
        return width >= 16 && height >= 16 &&
          button.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    })()""")
