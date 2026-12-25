/* Any copyright is dedicated to the Public Domain.
   https://creativecommons.org/publicdomain/zero/1.0/ */

"use strict";

add_task(async function test_Create_Folder() {
  const tab = BrowserTestUtils.addTab(gBrowser, "about:blank");
  const folder = await gZenFolders.createFolder([tab], {
    renameFolder: false,
    label: "test",
  });
  ok(folder, "Folder created successfully");
  Assert.equal(
    folder.tabs.length,
    2,
    "Folder contains the tab and the empty tab created by Zen Folders"
  );
  ok(tab.pinned, "Tab is pinned after folder creation");
  Assert.equal(folder.label, "test", "Folder label is set correctly");
  ok(!folder.collapsed, "Folder is expanded after creation");
  await removeFolder(folder);
  Assert.equal(folder.tabs.length, 0, "Folder is empty after deletion");
  ok(tab.closing, "Tab is closing after folder deletion");
});

add_task(async function test_folder_tree_below_workspace_controls() {
  await SpecialPowers.pushPrefEnv({
    set: [["zen.view.show-newtab-button-top", true]],
  });
  const space = gZenWorkspaces.activeWorkspaceElement;
  const controls = space.querySelector("#tabbrowser-arrowscrollbox-periphery");
  const tab = BrowserTestUtils.addTab(gBrowser, "about:blank");
  const folder = gZenFolders.createFolder([tab], { label: "Tree" });
  await TestUtils.waitForCondition(
    () => controls.getBoundingClientRect().height > 0
  );
  Assert.lessOrEqual(
    controls.getBoundingClientRect().bottom,
    folder.getBoundingClientRect().top + 1,
    "Workspace controls appear above the folder tree"
  );
  folder.createSubfolder();
  const subfolder = folder.querySelector("zen-folder");
  Assert.ok(subfolder, "A folder can contain a subfolder");
  const childTab = BrowserTestUtils.addTab(gBrowser, "about:blank");
  subfolder.addTabs([childTab]);
  Assert.equal(childTab.group, subfolder, "A tab can be added to a subfolder");
  Assert.ok(childTab.pinned, "A tab added to a folder is pinned");
  const saved = gZenFolders
    .storeDataForSessionStore()
    .find(item => item.id === subfolder.id);
  Assert.equal(
    saved?.parentId,
    folder.id,
    "The subfolder's parent is recorded for session restoration"
  );
  Assert.equal(
    saved?.workspaceId,
    space.id,
    "The subfolder belongs to the current workspace"
  );
  await SpecialPowers.pushPrefEnv({
    set: [["zen.view.show-newtab-button-top", false]],
  });
  Assert.equal(
    controls.parentElement,
    space.tabsContainer,
    "The existing bottom-position preference is preserved"
  );
  await SpecialPowers.popPrefEnv();
  Assert.ok(
    controls.parentElement.classList.contains("zen-workspace-controls-section"),
    "Controls return above folders when the top position is selected"
  );
  await removeFolder(subfolder);
  await removeFolder(folder);
  await SpecialPowers.popPrefEnv();
});
