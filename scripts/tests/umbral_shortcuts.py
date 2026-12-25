# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

import base64
import json
import os
import shutil
import tempfile
from pathlib import Path

from umbral_fixture import (
    check_ublock_action,
    close,
    launch,
    open_window,
    profile,
    wait_js,
)


def click(driver, selector):
    driver.find_element("css selector", selector).click()


def fill(driver, name, url):
    driver.execute_script(
        'document.getElementById("umbral-shortcut-name").value=arguments[0];document.getElementById("umbral-shortcut-url").value=arguments[1];document.getElementById("umbral-shortcut-form").requestSubmit()',
        [name, url],
    )


def action(driver, index, name):
    summary = f'.shortcut[data-index="{index}"] summary'
    click(driver, summary)
    click(driver, f'.shortcut[data-index="{index}"] [data-shortcut-action="{name}"]')


def check_toolbar_overflow(driver):
    """Add test buttons in the temporary profile and resize in both directions."""
    driver.set_context("chrome")
    all_visible = """!document.getElementById("nav-bar").hasAttribute("overflowing") &&
        document.querySelectorAll('#nav-bar-customization-target > [id^="umbral-toolbar-test-"]').length === 16"""
    driver.set_window_rect(width=1280, height=810)
    try:
        driver.execute_script("""
            const {CustomizableUI: ui} = ChromeUtils.importESModule(
              "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
            );
            // Let the browser place each widget. Moving it here would mask placement failures.
            for (let i = 0; i < 16; ++i) {
                const id = "umbral-toolbar-test-" + i;
                ui.createWidget({id, label: "Test " + i, type: "button", defaultArea: ui.AREA_NAVBAR});
                ui.addWidgetToArea(id, ui.AREA_NAVBAR);
                const button = ui.getWidget(id).forWindow(window).node;
                button.style.setProperty("min-width", "42px", "important");
            }
        """)
        wait_js(driver, all_visible)
        for width in (700, 500, 860):
            driver.set_window_rect(width=width, height=810)
            wait_js(
                driver,
                """(() => {
                const byId = id => document.getElementById(id);
                const bar = byId("urlbar").getBoundingClientRect();
                const menu = byId("nav-bar-overflow-button").getBoundingClientRect();
                return byId("nav-bar").hasAttribute("overflowing") &&
                  byId("widget-overflow-list").querySelector('[id^="umbral-toolbar-test-"]') &&
                  bar.width >= Math.min(120, innerWidth / 5) - 1 &&
                  menu.width >= 16 && menu.right <= innerWidth;
            })()""",
            )
            check_ublock_action(driver)
        driver.set_window_rect(width=1280, height=810)
        wait_js(driver, all_visible)
    finally:
        driver.execute_script("""
            const {CustomizableUI: ui} = ChromeUtils.importESModule(
              "moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs"
            );
            for (let i = 0; i < 16; ++i) {
                ui.destroyWidget("umbral-toolbar-test-" + i);
            }
        """)
    check_ublock_action(driver)


log = Path(os.environ.setdefault("UMBRAL_TEST_LOG", str(profile / "browser.log")))
log_start = log.stat().st_size if log.is_file() else 0
proc, driver = launch()
try:
    driver.set_context("content")
    driver.navigate("about:home")
    wait_js(driver, '!!document.getElementById("umbral-shortcuts-add")')
    assert (
        driver.execute_script('return document.querySelectorAll(".shortcut[data-index]").length')
        == 0
    )
    click(driver, "#umbral-shortcuts-add")
    fill(driver, "Docs", "https://example.com/docs")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===1')
    click(driver, "#umbral-shortcuts-add")
    fill(driver, "Local", "http://127.0.0.1:8080/start")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===2')
    action(driver, 0, "edit")
    fill(driver, "Guide", "https://example.com/guide?q=a%20b")
    wait_js(
        driver,
        'document.querySelectorAll(".shortcut[data-index] a")[0].textContent.includes("Guide")',
    )
    action(driver, 1, "move-up")
    wait_js(
        driver,
        'document.querySelectorAll(".shortcut[data-index] a")[0].textContent.includes("Local")',
    )
    action(driver, 0, "delete")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===1')
    click(driver, "#umbral-shortcuts-add")
    fill(driver, "", "javascript:alert(1)")
    wait_js(
        driver,
        'document.getElementById("umbral-shortcut-name").getAttribute("aria-invalid")==="true" && document.getElementById("umbral-shortcut-url").getAttribute("aria-invalid")==="true"',
    )
    assert driver.execute_script("return document.activeElement.id") == "umbral-shortcut-name"
    click(driver, "#umbral-shortcut-cancel")

    # Open both dialogs from the same snapshot in separate browser windows.
    first = driver.current_window_handle
    check_ublock_action(driver)
    second = open_window(driver)
    check_ublock_action(driver)
    # The button can recover on the next tab event. Check its first paint too.
    with log.open("rb") as stream:
        stream.seek(log_start)
        assert b"node.documentGlobal.gBrowser is undefined" not in stream.read()
    driver.set_context("content")
    driver.switch_to_window(second)
    driver.navigate("about:home")
    wait_js(
        driver, 'document.querySelector(".shortcut[data-index] a")?.textContent.includes("Guide")'
    )
    click(driver, "#umbral-shortcuts-add")
    driver.switch_to_window(first)
    click(driver, "#umbral-shortcuts-add")
    fill(driver, "Alpha", "https://example.com/alpha")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===2')
    driver.switch_to_window(second)
    fill(driver, "Bravo", "https://example.com/bravo")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===3')
    action(driver, 1, "edit")
    driver.switch_to_window(first)
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===3')
    action(driver, 1, "edit")
    fill(driver, "Alpha 2", "https://example.com/alpha2")
    wait_js(
        driver,
        'document.querySelectorAll(".shortcut[data-index] a")[1].textContent.includes("Alpha 2")',
    )
    driver.switch_to_window(second)
    fill(driver, "Stale", "https://example.com/stale")
    wait_js(
        driver,
        'document.getElementById("umbral-shortcut-error").dataset.l10nId === "umbral-home-shortcut-conflict"',
    )
    click(driver, "#umbral-shortcut-cancel")
    action(driver, 2, "move-up")
    wait_js(
        driver,
        'document.querySelectorAll(".shortcut[data-index] a")[1].textContent.includes("Bravo")',
    )
    driver.switch_to_window(first)
    wait_js(
        driver,
        'document.querySelectorAll(".shortcut[data-index] a")[1].textContent.includes("Bravo")',
    )
    action(driver, 2, "edit")
    driver.switch_to_window(second)
    action(driver, 2, "delete")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===2')
    driver.switch_to_window(first)
    fill(driver, "Deleted", "https://example.com/deleted")
    wait_js(
        driver,
        'document.getElementById("umbral-shortcut-error").dataset.l10nId === "umbral-home-shortcut-conflict"',
    )
    click(driver, "#umbral-shortcut-cancel")
    action(driver, 1, "delete")
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===1')
    driver.switch_to_window(second)
    wait_js(driver, 'document.querySelectorAll(".shortcut[data-index]").length===1')
    driver.close()
    driver.switch_to_window(first)
finally:
    close(proc, driver)
proc, driver = launch()
try:
    driver.set_context("content")
    driver.navigate("about:home")
    wait_js(
        driver, 'document.querySelector(".shortcut[data-index] a")?.textContent.includes("Guide")'
    )
    summary = driver.find_element("css selector", ".shortcut summary")
    driver.execute_script('document.querySelector(".shortcut summary").focus()')
    summary.send_keys("\ue007")
    wait_js(driver, 'document.querySelector(".shortcut details").open')
    summary.send_keys("\ue00c")
    wait_js(driver, '!document.querySelector(".shortcut details").open')
    output = Path(
        os.environ.get("UMBRAL_VISUAL_DIR") or tempfile.mkdtemp(prefix="umbral-shortcuts-visual-")
    )
    output.mkdir(exist_ok=True, parents=True)
    cases = [
        ("empty", [], 1100),
        (
            "several",
            [
                {"name": n, "url": "https://example.com/" + str(i)}
                for i, n in enumerate(["Notes", "Work", "Reading", "Music", "Projects"])
            ],
            1100,
        ),
        (
            "long",
            [
                {
                    "name": "A very long shortcut name with forty characters",
                    "url": "https://example.com/long",
                }
            ],
            1100,
        ),
        (
            "narrow",
            [
                {"name": n, "url": "https://example.com/" + str(i)}
                for i, n in enumerate(["Reading and research", "Work", "Projects", "Notes"])
            ],
            360,
        ),
    ]
    for theme, mode in [("light", 1), ("dark", 0)]:
        for name, links, width in cases:
            driver.set_window_rect(width=width, height=850)
            driver.set_context("chrome")
            driver.execute_script(
                'Services.prefs.setIntPref("layout.css.prefers-color-scheme.content-override",arguments[0]);Services.prefs.setStringPref("browser.newtabpage.umbral.shortcuts",JSON.stringify(arguments[1]))',
                [mode, links],
            )
            driver.set_context("content")
            driver.navigate("about:home")
            wait_js(
                driver,
                'document.querySelectorAll(".shortcut[data-index]").length===' + str(len(links)),
            )
            assert driver.execute_script("return document.documentElement.scrollWidth<=innerWidth")
            (output / f"{name}-{theme}.png").write_bytes(base64.b64decode(driver.screenshot()))
            if name == "narrow":
                click(driver, ".shortcut summary")
                bounds = driver.execute_script(
                    'const r=document.querySelector("details[open] .shortcut-menu-actions").getBoundingClientRect();return {left:r.left,right:r.right,width:innerWidth}'
                )
                assert bounds["left"] >= 0 and bounds["right"] <= bounds["width"], bounds
                (output / f"menu-{theme}.png").write_bytes(base64.b64decode(driver.screenshot()))
    driver.find_element("css selector", "details[open] summary").send_keys("\ue00c")
    wait_js(driver, '!document.querySelector("details[open]")')
    click(driver, "#umbral-shortcuts-add")
    fill(driver, "", "bad url")
    wait_js(
        driver,
        'document.getElementById("umbral-shortcut-url").getAttribute("aria-invalid")==="true"',
    )
    wait_js(
        driver,
        'document.getElementById("umbral-shortcut-name-error").textContent.trim() && document.getElementById("umbral-shortcut-url-error").textContent.trim()',
    )
    (output / "form-errors.png").write_bytes(base64.b64decode(driver.screenshot()))
    check_toolbar_overflow(driver)
    print(
        json.dumps(
            {
                "result": "PASS",
                "crud": True,
                "toolbarOverflow": True,
                "twoWindowConflicts": True,
                "extensionButton": True,
                "restartPersistence": True,
                "keyboardMenu": True,
                "responsiveThemes": True,
                "screenshots": str(output),
            }
        )
    )
finally:
    close(proc, driver)
    shutil.rmtree(profile, ignore_errors=True)
