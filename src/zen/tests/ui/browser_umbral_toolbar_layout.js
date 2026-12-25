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
  Assert.equal(
    back.nextSibling.nextSibling.id,
    "stop-reload-button",
    "Reload follows Forward"
  );
  Assert.equal(
    urlbar.previousSibling.id,
    "stop-reload-button",
    "Reload precedes the address"
  );
  Assert.equal(target.lastChild, menu, "The menu returns to the end");
  Assert.equal(
    menu.previousSibling.id,
    "unified-extensions-button",
    "Extensions precede the menu"
  );

  const observer = new MutationObserver(() => {});
  observer.observe(target, { childList: true });
  observer.observe(document.getElementById("nav-bar").parentNode, {
    childList: true,
  });
  gUmbralBrowserChrome.place();
  const moves = observer.takeRecords();
  observer.disconnect();
  Assert.equal(
    moves.length,
    0,
    "Repeating layout leaves placed widgets attached"
  );

  const barRect = wrapper.getBoundingClientRect();
  const browserRect = browser.getBoundingClientRect();
  const sidebarRect = sidebar.getBoundingClientRect();
  const navRect = document.getElementById("nav-bar").getBoundingClientRect();
  Assert.greater(barRect.width, 0, "The toolbar has a visible width");
  Assert.lessOrEqual(
    Math.abs(barRect.width - browserRect.width),
    1,
    "The toolbar spans the browser width"
  );
  Assert.lessOrEqual(
    barRect.bottom,
    sidebarRect.top + 1,
    "The sidebar begins below the toolbar"
  );
  const sidebarSurface = document
    .getElementById("titlebar")
    .getBoundingClientRect();
  Assert.greaterOrEqual(
    sidebarSurface.top - barRect.bottom,
    5,
    "The sidebar surface has breathing room beneath the toolbar"
  );
  Assert.greater(
    navRect.width,
    sidebarRect.width,
    "The navigation row extends across the window"
  );
  Assert.lessOrEqual(
    Math.abs(navRect.left - barRect.left),
    1,
    "The navigation row reaches the window edge"
  );
  Assert.lessOrEqual(
    Math.abs(navRect.right - barRect.right),
    1,
    "The navigation row uses the full width"
  );
  const contentRect = document
    .getElementById("zen-tabbox-wrapper")
    .getBoundingClientRect();
  Assert.lessOrEqual(
    Math.abs(contentRect.right - browserRect.right),
    1,
    "The content reaches the window edge"
  );
  const outerColor = getComputedStyle(outer).backgroundColor;
  Assert.ok(
    !outerColor.includes(" / ") && !outerColor.startsWith("rgba("),
    `The browser backdrop is opaque: ${outerColor}`
  );
  Assert.equal(
    getComputedStyle(document.getElementById("nav-bar")).backdropFilter,
    "none",
    "The toolbar does not blur the background"
  );

  await SpecialPowers.pushPrefEnv({ set: [["umbral.urlbar.autohide", true]] });
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:blank"
  );
  await TestUtils.waitForCondition(
    () =>
      root.hasAttribute("umbral-urlbar-autohide") &&
      !root.hasAttribute("umbral-on-home")
  );
  Assert.equal(
    getComputedStyle(wrapper).position,
    "absolute",
    "Auto-hidden toolbar overlays the browser"
  );
  BrowserTestUtils.removeTab(tab);
  await SpecialPowers.popPrefEnv();

  const compact = root.getAttribute("zen-compact-mode");
  const single = root.getAttribute("zen-single-toolbar");
  await SpecialPowers.pushPrefEnv({
    set: [
      ["zen.view.compact.hide-tabbar", true],
      ["zen.view.compact.hide-toolbar", false],
    ],
  });
  try {
    root.setAttribute("zen-compact-mode", "true");
    sidebar.setAttribute("zen-has-hover", "true");
    gUmbralBrowserChrome.place();
    await TestUtils.waitForCondition(
      () => getComputedStyle(sidebar).position === "fixed",
      "Compact sidebar is floating"
    );
    const toolbarBottom = wrapper.getBoundingClientRect().bottom;
    const compactTop = sidebar.getBoundingClientRect().top;
    Assert.lessOrEqual(
      Math.abs(compactTop - toolbarBottom),
      1,
      "The revealed compact sidebar starts below the full-width toolbar"
    );
    const compactSurfaceTop = document
      .getElementById("titlebar")
      .getBoundingClientRect().top;
    Assert.greaterOrEqual(
      compactSurfaceTop - toolbarBottom,
      5,
      "The compact sidebar surface is spaced below the toolbar"
    );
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
  await SpecialPowers.pushPrefEnv({
    set: [["zen.view.compact.hide-toolbar", true]],
  });
  try {
    root.setAttribute("zen-compact-mode", "true");
    root.setAttribute("zen-single-toolbar", "false");
    gUmbralBrowserChrome.place();
    Assert.equal(
      wrapper.parentElement.id,
      "zen-appcontent-wrapper",
      "Zen compact mode regains its toolbar layout"
    );
  } finally {
    for (const [name, value] of [
      ["zen-compact-mode", compact],
      ["zen-single-toolbar", single],
    ]) {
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

add_task(async function test_window_buttons_stay_on_the_navigation_bar() {
  const root = document.documentElement;
  const nav = document.getElementById("nav-bar");
  const controls = gZenVerticalTabsManager.actualWindowButtons;
  // Some desktops draw their own buttons. Keep every initially visible
  // button clickable across side and layout changes.
  const buttons = Array.from(
    controls.querySelectorAll(".titlebar-button")
  ).filter(button => button.getBoundingClientRect().width);
  for (const expanded of [true, false]) {
    let previousWidth;
    for (const right of [false, true]) {
      await SpecialPowers.pushPrefEnv({
        set: [
          ["zen.tabs.vertical.right-side", right],
          ["zen.view.sidebar-expanded", expanded],
          ["zen.view.use-single-toolbar", expanded],
          ["umbral.urlbar.autohide", false],
        ],
      });
      try {
        await TestUtils.waitForCondition(
          () =>
            root.hasAttribute("zen-right-side") === right &&
            root.hasAttribute("zen-sidebar-expanded") === expanded,
          "The sidebar has moved to the selected side and size"
        );
        Assert.equal(
          controls.parentElement,
          nav,
          "The window buttons stay in the visible navigation row"
        );
        const sidebar = gNavToolbox.getBoundingClientRect();
        if (previousWidth !== undefined) {
          Assert.equal(
            sidebar.width,
            previousWidth,
            "Moving the sidebar keeps its width"
          );
        }
        previousWidth = sidebar.width;
        Assert.lessOrEqual(
          Math.abs(
            sidebar.top -
              nav
                .closest("#zen-appcontent-navbar-wrapper")
                .getBoundingClientRect().bottom
          ),
          1,
          "The sidebar does not reserve a second row for window controls"
        );
        for (const button of buttons) {
          const { x, y, width, height } = button.getBoundingClientRect();
          Assert.greater(width, 0, "A window button stays visible");
          Assert.greater(height, 0, "A rendered window button has a hit area");
          Assert.ok(
            button.contains(
              document.elementFromPoint(x + width / 2, y + height / 2)
            ),
            "The center of each window button is clickable"
          );
        }
      } finally {
        await SpecialPowers.popPrefEnv();
      }
    }
  }
});

add_task(async function test_homepage_is_visible() {
  const tab = await BrowserTestUtils.openNewForegroundTab(
    gBrowser,
    "about:home"
  );
  try {
    const browser = tab.linkedBrowser;
    const page = await SpecialPowers.spawn(browser, [], () => ({
      title: content.document.title,
      logo: !!content.document.querySelector(".logo"),
      background: content.getComputedStyle(content.document.body)
        .backgroundImage,
    }));
    await SpecialPowers.spawn(browser, [], async () => {
      const doc = content.document;
      await doc.l10n.ready;
      const label = doc.querySelector(
        "[data-l10n-id='umbral-home-shortcut-cancel']"
      );
      const original = label.textContent;
      Assert.ok(original, "Home has a translated shortcut label");
      label.textContent = "stale";
      Services.obs.notifyObservers(null, "intl:l10n-sources-changed");
      await ContentTaskUtils.waitForCondition(
        () => label.textContent === original,
        "A registry change without a window subject refreshes Home"
      );
    });
    Assert.ok(page.logo, `The Umbral homepage renders (title: ${page.title})`);
    Assert.notEqual(
      page.background,
      "none",
      "The homepage keeps its background"
    );
    Assert.greater(
      browser.getBoundingClientRect().height,
      0,
      "The homepage browser has a visible area"
    );
  } finally {
    BrowserTestUtils.removeTab(tab);
  }
});

add_task(async function test_all_tabs_are_tracked_in_both_layouts() {
  for (const above of [true, false]) {
    await SpecialPowers.pushPrefEnv({
      set: [["zen.view.show-newtab-button-top", above]],
    });
    const created = [];
    try {
      for (let i = 0; i < 2; i++) {
        created.push(
          await BrowserTestUtils.openNewForegroundTab(gBrowser, "about:blank")
        );
      }
      gBrowser.tabContainer._invalidateCachedTabs();
      const tracked = gBrowser.tabContainer.allTabs;
      const visible = gZenWorkspaces.tabboxChildren.filter(
        node =>
          node.tagName === "tab" &&
          !node.hidden &&
          !node.hasAttribute("zen-empty-tab")
      );
      Assert.ok(
        created.every(tab => tracked.includes(tab)),
        "Both new tabs are tracked"
      );
      Assert.ok(
        visible.length >= 2 && visible.every(tab => tracked.includes(tab)),
        "Every visible tab has an entry, including tabs created before this test"
      );
      Assert.ok(
        !tracked.some(tab => tab.id === "tabbrowser-arrowscrollbox-periphery"),
        "The control itself is not a tab"
      );
      for (const tab of visible) {
        if (tab !== gBrowser.selectedTab) {
          await BrowserTestUtils.switchTab(gBrowser, tab);
        }
        Assert.equal(
          gBrowser.selectedTab,
          tab,
          "Can select each visible tab in order"
        );
      }
    } finally {
      for (const tab of created.reverse()) BrowserTestUtils.removeTab(tab);
      await SpecialPowers.popPrefEnv();
    }
  }
});
