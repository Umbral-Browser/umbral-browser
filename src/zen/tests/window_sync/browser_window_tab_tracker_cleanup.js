/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

const { ExtensionParent } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionParent.sys.mjs"
);

add_task(
  async function test_inactive_workspace_tab_ids_removed_on_window_close() {
    await SpecialPowers.pushPrefEnv({
      set: [["zen.window-sync.enabled", false]],
    });
    let win;
    let workspace;

    try {
      await ExtensionParent.apiManager.lazyInit();
      win = await BrowserTestUtils.openNewBrowserWindow();
      await win.gZenWorkspaces.promiseInitialized;
      const tracker = ExtensionParent.apiManager.global.tabTracker;
      const tab = BrowserTestUtils.addTab(
        win.gBrowser,
        "https://example.com/",
        {
          skipAnimation: true,
        }
      );
      const id = tracker.getId(tab);
      workspace =
        await win.gZenWorkspaces.createAndSaveWorkspace("Tracker test");
      Assert.ok(
        !win.gBrowser.tabs.includes(tab),
        "The tab's workspace is inactive"
      );
      Assert.ok(
        win.gZenWorkspaces.allStoredTabs.includes(tab),
        "The inactive tab is still stored in the window"
      );

      const { sinon } = ChromeUtils.importESModule(
        "resource://testing-common/Sinon.sys.mjs"
      );
      const assignments = sinon.spy(tracker, "setId");
      try {
        await BrowserTestUtils.closeWindow(win);
        Assert.ok(
          !assignments.threw(),
          "Late load notifications do not assign an ID to a closed tab"
        );
      } finally {
        assignments.restore();
      }
      Assert.equal(
        tracker.getTab(id, null),
        null,
        "The closed tab ID is removed"
      );
    } finally {
      if (win && !win.closed) {
        await BrowserTestUtils.closeWindow(win);
      }
      if (
        workspace &&
        gZenWorkspaces
          .getWorkspaces()
          .some(space => space.uuid === workspace.uuid)
      ) {
        await gZenWorkspaces.removeWorkspace(workspace.uuid);
      }
      await SpecialPowers.popPrefEnv();
    }
  }
);

add_task(async function test_restore_tab_in_inactive_workspace() {
  const { SessionStore } = ChromeUtils.importESModule(
    "moz-src:///browser/components/sessionstore/SessionStore.sys.mjs"
  );
  await SpecialPowers.pushPrefEnv({
    set: [["zen.window-sync.enabled", false]],
  });
  let win;
  let other;
  try {
    win = await BrowserTestUtils.openNewBrowserWindow();
    const spaces = win.gZenWorkspaces;
    await spaces.promiseInitialized;
    const original = spaces.getActiveWorkspaceFromCache();
    const tabs = win.gBrowser;
    for (let i = 0; i < 4; i++) {
      BrowserTestUtils.addTab(tabs, "https://example.com/" + i, {
        createLazyBrowser: true,
        skipAnimation: true,
      });
    }
    const target = tabs.tabs.at(-1);
    const originalIndex = target.index;
    const state = JSON.parse(SessionStore.getTabState(target));
    const updatedURL = "https://example.com/updated";
    state.entries = [{ url: updatedURL, title: "Updated" }];
    state.index = 1;

    other = await spaces.createAndSaveWorkspace("Refresh test");
    const active = await BrowserTestUtils.openNewForegroundTab(
      tabs,
      "https://example.com/visible"
    );
    const activeURL = active.linkedBrowser.currentURI.spec;
    Assert.ok(
      !tabs.tabs.includes(target) && spaces.allStoredTabs.includes(target),
      "The tab being refreshed belongs to another workspace"
    );
    Assert.greater(
      originalIndex,
      tabs.tabs.length,
      "The old index is out of range"
    );

    SessionStore.setTabState(target, state);
    Assert.equal(
      tabs.selectedTab,
      active,
      "Refreshing keeps the current tab selected"
    );
    Assert.equal(active.linkedBrowser.currentURI.spec, activeURL);
    await spaces.changeWorkspace(original);
    Assert.ok(
      tabs.tabs.includes(target),
      "The original workspace still owns its tab"
    );
    tabs.selectedTab = target;
    await TestUtils.waitForCondition(
      () =>
        tabs.selectedTab === target &&
        target.linkedPanel &&
        target.linkedBrowser.currentURI.spec === updatedURL,
      "The inactive tab restores its updated navigation"
    );
    Assert.equal(active.linkedBrowser.currentURI.spec, activeURL);
  } finally {
    if (win && !win.closed) {
      await BrowserTestUtils.closeWindow(win);
    }
    if (
      other &&
      gZenWorkspaces.getWorkspaces().some(s => s.uuid === other.uuid)
    ) {
      await gZenWorkspaces.removeWorkspace(other.uuid);
    }
    await SpecialPowers.popPrefEnv();
  }
});
