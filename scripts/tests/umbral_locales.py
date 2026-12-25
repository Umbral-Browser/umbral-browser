# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


"""Exercise the actual English and Spanish UI in a multilingual package."""
import base64
import os
import shutil
import tempfile
from pathlib import Path

from umbral_fixture import COMMON_PREFS, check_ublock_action, close, launch, profile, wait_js


def screenshot(driver, name):
    destination = os.environ.get("UMBRAL_VISUAL_DIR")
    if destination:
        path = Path(destination)
        path.mkdir(parents=True, exist_ok=True)
        (path / (name + ".png")).write_bytes(base64.b64decode(driver.screenshot()))


def check(driver, selector, text):
    try:
        wait_js(driver, f"document.querySelector({selector!r})?.textContent.trim() === {text!r}")
    except RuntimeError as err:
        actual = driver.execute_script("return document.querySelector(arguments[0])?.textContent", [selector])
        raise AssertionError(f"{selector}: expected {text!r}, got {actual!r}") from err


def check_ublock_toggle(driver, locale, enabled_text):
    """Use the signed extension from the installed package in this test profile."""
    for enable in (False, True):
        driver.set_context("chrome")
        state = driver.execute_async_script("""
            const enable = arguments[0];
            const done = arguments[arguments.length - 1];
            (async () => {
                const { AddonManager } = ChromeUtils.importESModule(
                    "resource://gre/modules/AddonManager.sys.mjs"
                );
                const addon = await AddonManager.getAddonByID("uBlock0@raymondhill.net");
                if (!enable) {
                    await addon.disable();
                    return [addon.isActive, null];
                }
                const { CustomizableUI } = ChromeUtils.importESModule(
                    "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
                );
                const inserted = Promise.withResolvers();
                const listener = {
                    onWidgetAfterDOMChange(node, before, parent, removed) {
                        if (!removed && node.ownerDocument === document &&
                            node.getAttribute("data-extensionid") === addon.id) {
                            inserted.resolve(parent.id);
                        }
                    },
                };
                CustomizableUI.addListener(listener);
                try {
                    await addon.enable();
                    return [addon.isActive, await inserted.promise];
                } finally {
                    CustomizableUI.removeListener(listener);
                }
            })().then(done, error => done(String(error)));
        """, [enable])
        assert state == [enable, "nav-bar-customization-target" if enable else None], state
        if enable:
            check_ublock_action(driver)
        driver.set_context("content")
        driver.navigate("about:home")
        disabled_text = "Desactivado" if locale == "es-ES" else "Disabled"
        check(driver, "#umbral-home-ublock-status", enabled_text if enable else disabled_text)
    print("PASS", locale, "uBlock disable, restore and toolbar action", flush=True)


def wait_for_welcome_step(driver, step):
    wait_js(driver, f"""
        document.querySelector(".zen-welcome-page[page={step}]:not([exiting])") &&
        document.querySelector(".zen-welcome-text:not([exiting]) h1")?.textContent.trim() &&
        !document.querySelector("#zen-welcome [exiting]") &&
        document.getElementById("zen-welcome").getAnimations({{ subtree: true }})
          .every(animation => !animation.pending && animation.playState !== "running")
    """)


def welcome(locale, label, frequency):
    with tempfile.TemporaryDirectory(prefix="umbral-welcome-") as home:
        fresh = Path(home)
        (fresh / "user.js").write_text(COMMON_PREFS + f'user_pref("intl.locale.requested", "{locale}");\n')
        proc, driver = launch(profile=fresh, gui=True)
        try:
            driver.set_context("chrome")
            wait_js(driver, '!!document.getElementById("zen-welcome-start-button")')
            driver.execute_script('document.getElementById("zen-welcome-start-button").click()')
            for step in ("search", "theme"):
                wait_for_welcome_step(driver, step)
                driver.execute_script('document.querySelector("#zen-welcome-page-buttons button").click()')
            wait_for_welcome_step(driver, "finish")
            check(driver, '[data-l10n-id="zen-welcome-release-check"]', label)
            wait_js(driver, 'document.getElementById("zen-welcome-release-description")?.textContent.includes('
                    + repr(frequency) + ')')
            assert driver.execute_script("""
              const field = document.getElementById("zen-welcome-release-check");
              return !field.checked && field.getAttribute("aria-describedby") === "zen-welcome-release-description"
                && document.getElementById("zen-welcome-ai-not-now").checked
                && !Services.prefs.getBoolPref("umbral.releases.enabled", false)
                && !Services.prefs.getBoolPref("umbral.ai.enabled", false);
            """)
            screenshot(driver, locale + "-welcome")
            print("PASS", locale, "welcome and consent defaults", flush=True)
        finally:
            close(proc, driver)


def exercise(locale, labels):
    with (profile / "user.js").open("a") as out:
        out.write(f'user_pref("intl.locale.requested", "{locale}");\n')
    proc, driver = launch()
    try:
        driver.set_context("chrome")
        wait_js(driver, "window.gBrowserInit?.delayedStartupFinished && window.gZenStartup?.isReady")
        actual = driver.execute_script("return Services.locale.appLocaleAsBCP47")
        assert actual == locale, actual
        version = driver.execute_script("return Services.appinfo.version")
        gecko = driver.execute_script("return Services.appinfo.platformVersion")
        driver.set_context("content")
        driver.navigate("chrome://browser/content/umbral-version.html?v=0.0.0")
        check(driver, "#version", ("Versión " if locale == "es-ES" else "Version ") + version)
        check(driver, "#engines", f"Zen 1.26b · Gecko {gecko}")
        check(driver, "#features", "Novedades" if locale == "es-ES" else "What’s new")
        screenshot(driver, locale + "-version")
        driver.navigate("about:preferences#umbral")
        wait_js(driver, 'document.getElementById("umbralSettings")?.checkVisibility() && gUmbralSettings.initialized')
        check(driver, "#umbralReleaseHeading", labels[0])
        check(driver, "#umbralSitesHeading", labels[1])
        assert driver.execute_script('return !document.getElementById("umbralReleaseEnabled").checked')
        driver.execute_script('document.getElementById("umbralAllProfiles").click()')
        screenshot(driver, locale + "-privacy")
        driver.navigate("about:preferences#umbralAI")
        wait_js(driver, 'document.getElementById("umbralAISettings")?.checkVisibility() && gUmbralAISettings.initialized')
        check(driver, '#umbralAISettings [data-l10n-id="umbral-ai-heading"]', labels[2])
        check(driver, "#umbralOllamaCheck", labels[3])
        screenshot(driver, locale + "-ai")
        driver.navigate("about:home")
        check(driver, "#umbral-shortcuts-title", labels[4])
        check(driver, "#umbral-home-ublock-status", labels[5])
        check(driver, "#umbral-home-trackers-etp-label", labels[6])
        wait_js(driver, 'document.getElementById("umbral-home-trackers-tooltip").getAttribute("data-l10n-id") === '
                + repr(labels[7]))
        wait_js(driver, 'document.getElementById("umbral-home-trackers-tooltip").textContent.includes('
                + repr(labels[8]) + ')')
        screenshot(driver, locale + "-home")
        check_ublock_toggle(driver, locale, labels[5])
        print("PASS", locale, labels[7], flush=True)
    finally:
        close(proc, driver)


if __name__ == "__main__":
    try:
        if os.environ.get("UMBRAL_TEST_GUI"):
            welcome("es-ES", "Avisarme cuando haya una nueva versión estable de Umbral", "GitHub una vez al día")
            welcome("en-US", "Notify me about new stable versions of Umbral", "GitHub once a day")
        exercise("es-ES", ["Versiones estables", "Reducir huecos de anuncios", "Asistente de IA local",
                           "Comprobar Ollama", "Accesos directos", "Habilitado", "Rastreadores bloqueados",
                           "umbral-home-tracker-current", "este perfil"])
        exercise("en-US", ["Stable versions", "Reduce empty ad spaces", "Local AI assistant",
                           "Check Ollama", "Shortcuts", "Enabled", "Trackers blocked",
                           "umbral-home-tracker-tooltip", "registered profiles"])
    finally:
        shutil.rmtree(profile, ignore_errors=True)
