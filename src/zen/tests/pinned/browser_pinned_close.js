/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_Unload_NoReset_Pinned() {
  await SpecialPowers.pushPrefEnv({
    set: [["zen.pinned-tab-manager.close-shortcut-behavior", "close"]],
  });

  let resolvePromise;
  const promise = new Promise(resolve => {
    resolvePromise = resolve;
  });

  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "https://example.com/1" },
    async browser => {
      const tab = gBrowser.getTabForBrowser(browser);
      gBrowser.pinTab(tab);

      document.getElementById("cmd_close").doCommand();
      // eslint-disable-next-line mozilla/no-arbitrary-setTimeout
      setTimeout(() => {
        ok(tab.closing, "The tab should be closing after being closed");
        resolvePromise();
      }, 100);
      await promise;
    }
  );
});

add_task(async function test_unpin_while_state_is_being_flushed() {
  await BrowserTestUtils.withNewTab(
    { gBrowser, url: "https://example.com/pending-pin" },
    async browser => {
      const tab = gBrowser.getTabForBrowser(browser);
      gBrowser.pinTab(tab);
      await TestUtils.waitForCondition(
        () => tab._zenPinnedInitialState?.entry?.url,
        "The pinned tab has an initial address"
      );
      const pending = gZenWindowSync.setPinnedTabState(tab);
      gBrowser.unpinTab(tab);
      await pending;
      ok(!tab.pinned, "The tab stays unpinned");
      ok(
        !tab._zenPinnedInitialState,
        "A late flush does not recreate the pinned state"
      );
    }
  );
});
