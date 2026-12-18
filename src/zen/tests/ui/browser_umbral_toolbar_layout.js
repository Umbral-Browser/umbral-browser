/* Any copyright is dedicated to the Public Domain.
 * http://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_full_width_toolbar_layout() {
  await SpecialPowers.pushPrefEnv({ set: [["umbral.urlbar.autohide", false]] });
  const root = document.documentElement;
  const outer = document.getElementById("zen-main-app-wrapper");
  const browser = document.getElementById("browser");
  const wrapper = document.getElementById("zen-appcontent-navbar-wrapper");
  const sidebar = document.getElementById("navigator-toolbox");
  await TestUtils.waitForCondition(() => wrapper.parentElement === outer);
  const target = document.getElementById("nav-bar-customization-target");
  const back = document.getElementById("back-button");
  const menu = document.getElementById("PanelUI-button");
  const urlbar = document.getElementById("urlbar-container");
  target.appendChild(back);
  target.insertBefore(menu, urlbar);
  gUmbralBrowserChrome.place();
  Assert.equal(back.nextSibling.id, "forward-button", "Back precedes Forward");
  Assert.equal(back.nextSibling.nextSibling.id, "stop-reload-button", "Reload follows Forward");
  Assert.equal(urlbar.previousSibling.id, "stop-reload-button", "Reload precedes the address");
  Assert.equal(target.lastChild, menu, "The menu returns to the end");
  Assert.equal(menu.previousSibling.id, "unified-extensions-button", "Extensions precede the menu");

  const observer = new MutationObserver(() => {});
  observer.observe(target, { childList: true });
  observer.observe(document.getElementById("nav-bar").parentNode, { childList: true });
  gUmbralBrowserChrome.place();
  const moves = observer.takeRecords();
  observer.disconnect();
  Assert.equal(moves.length, 0, "Repeating layout leaves placed widgets attached");

  const barRect = wrapper.getBoundingClientRect();
  const browserRect = browser.getBoundingClientRect();
  const sidebarRect = sidebar.getBoundingClientRect();
  const navRect = document.getElementById("nav-bar").getBoundingClientRect();
  Assert.greater(barRect.width, 0, "The toolbar has a visible width");
  Assert.lessOrEqual(Math.abs(barRect.width - browserRect.width), 1, "The toolbar spans the browser width");
  Assert.lessOrEqual(barRect.bottom, sidebarRect.top + 1, "The sidebar begins below the toolbar");
  const sidebarSurface = document.getElementById("titlebar").getBoundingClientRect();
  Assert.greaterOrEqual(sidebarSurface.top - barRect.bottom, 5, "The sidebar surface has breathing room beneath the toolbar");
  Assert.greater(navRect.width, sidebarRect.width, "The navigation row extends across the window");
  Assert.lessOrEqual(Math.abs(navRect.left - barRect.left), 1, "The navigation row reaches the window edge");
  Assert.lessOrEqual(Math.abs(navRect.right - barRect.right), 1, "The navigation row uses the full width");
  const contentRect = document.getElementById("zen-tabbox-wrapper").getBoundingClientRect();
  Assert.lessOrEqual(Math.abs(contentRect.right - browserRect.right), 1, "The content reaches the window edge");
  const outerColor = getComputedStyle(outer).backgroundColor;
  Assert.ok(!outerColor.includes(" / ") && !outerColor.startsWith("rgba("), `The browser backdrop is opaque: ${outerColor}`);
  Assert.equal(getComputedStyle(document.getElementById("nav-bar")).backdropFilter, "none", "The toolbar does not blur the background");

  await SpecialPowers.pushPrefEnv({ set: [["umbral.urlbar.autohide", true]] });
  const tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:blank");
  await TestUtils.waitForCondition(() => root.hasAttribute("umbral-urlbar-autohide") && !root.hasAttribute("umbral-on-home"));
  Assert.equal(getComputedStyle(wrapper).position, "absolute", "Auto-hidden toolbar overlays the browser");
  BrowserTestUtils.removeTab(tab);
  await SpecialPowers.popPrefEnv();

  const compact = root.getAttribute("zen-compact-mode");
  const single = root.getAttribute("zen-single-toolbar");
  await SpecialPowers.pushPrefEnv({ set: [["zen.view.compact.hide-tabbar", true], ["zen.view.compact.hide-toolbar", false]] });
  try {
    root.setAttribute("zen-compact-mode", "true");
    sidebar.setAttribute("zen-has-hover", "true");
    gUmbralBrowserChrome.place();
    await TestUtils.waitForCondition(() => getComputedStyle(sidebar).position === "fixed", "Compact sidebar is floating");
    const toolbarBottom = wrapper.getBoundingClientRect().bottom;
    const compactTop = sidebar.getBoundingClientRect().top;
    Assert.lessOrEqual(Math.abs(compactTop - toolbarBottom), 1, "The revealed compact sidebar starts below the full-width toolbar");
    const compactSurfaceTop = document.getElementById("titlebar").getBoundingClientRect().top;
    Assert.greaterOrEqual(compactSurfaceTop - toolbarBottom, 5, "The compact sidebar surface is spaced below the toolbar");
  } finally {
    sidebar.removeAttribute("zen-has-hover");
    if (compact === null) {
      root.removeAttribute("zen-compact-mode");
    } else {
      root.setAttribute("zen-compact-mode", compact);
    }
    await SpecialPowers.popPrefEnv();
    gUmbralBrowserChrome.place();
  }
  await SpecialPowers.pushPrefEnv({ set: [["zen.view.compact.hide-toolbar", true]] });
  try {
    root.setAttribute("zen-compact-mode", "true");
    root.setAttribute("zen-single-toolbar", "false");
    gUmbralBrowserChrome.place();
    Assert.equal(wrapper.parentElement.id, "zen-appcontent-wrapper", "Zen compact mode regains its toolbar layout");
  } finally {
    for (const [name, value] of [["zen-compact-mode", compact], ["zen-single-toolbar", single]]) {
      if (value === null) {
        root.removeAttribute(name);
      } else {
        root.setAttribute(name, value);
      }
    }
    await SpecialPowers.popPrefEnv();
    gUmbralBrowserChrome.place();
  }
  await SpecialPowers.popPrefEnv();
});

add_task(async function test_homepage_is_visible() {
  const tab = await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:home");
  const browser = tab.linkedBrowser;
  const page = await SpecialPowers.spawn(browser, [], () => ({
    title: content.document.title,
    logo: !!content.document.querySelector(".logo"),
    background: content.getComputedStyle(content.document.body).backgroundImage,
  }));
  Assert.ok(page.logo, `The Umbral homepage renders (title: ${page.title})`);
  Assert.notEqual(page.background, "none", "The homepage keeps its background");
  Assert.greater(browser.getBoundingClientRect().height, 0, "The homepage browser has a visible area");
  BrowserTestUtils.removeTab(tab);
});

add_task(async function test_tabs_are_tracked_with_controls_above_folders() {
  await SpecialPowers.pushPrefEnv({ set: [["zen.view.show-newtab-button-top", true]] });
  const first = await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:blank");
  const second = await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:blank");
  try {
    gBrowser.tabContainer._invalidateCachedTabs();
    Assert.ok(gBrowser.tabContainer.allTabs.includes(first), "First new tab is tracked");
    Assert.ok(gBrowser.tabContainer.allTabs.includes(second), "Last new tab is tracked");
    await BrowserTestUtils.switchTab(gBrowser, first);
    await BrowserTestUtils.switchTab(gBrowser, second);
    Assert.equal(gBrowser.selectedTab, second, "Last tab can be selected");
  } finally {
    BrowserTestUtils.removeTab(second);
    BrowserTestUtils.removeTab(first);
    await SpecialPowers.popPrefEnv();
  }
});
