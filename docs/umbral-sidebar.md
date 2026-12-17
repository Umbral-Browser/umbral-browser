# Floating sidebar

The sidebar surface is styled in `src/zen/common/styles/umbral-browser-chrome.css`. Automatic hiding uses Zen's existing Compact Mode: right-click the toolbar, enable **Compact Mode**, and choose **Hide sidebar**. The sidebar reappears when the pointer reaches the window edge. Compact Mode settings also control whether the toolbar is hidden; select sidebar only to keep the toolbar visible.

The top toolbar spans the window above the sidebar and content, using a related inset surface with a lighter address field and a visible focus ring. Its spacing and hidden state live in the same chrome stylesheet; keep the address-bar popover and toolbar autohide rules in mind when changing it. When Zen compact mode owns toolbar hiding, the toolbar returns to Zen's content layout.

The bookmarks toolbar has a separate, subdued surface aligned with the top toolbar. Its visibility uses the native `browser.toolbars.bookmarks.visibility` setting, defaulting to `newtab`. Existing profiles are migrated once using `umbral.bookmarks.newtab-migrated`; later changes through the native toolbar controls are preserved.

The bookmarks import offer has a “Not now” action. The profile preference `umbral.bookmarks.import-dismissed` remembers the choice; the empty bookmarks row is hidden until a bookmark appears in the toolbar. Existing bookmarks and the import tool are not removed.

When automatic hiding is enabled away from the homepage, an open menu, focused control, or pointer over the toolbar keeps it visible. Hiding is retried after those interactions end, including when the preference is enabled while the toolbar is already open.

Sidebar and toolbar surfaces share the browser theme's tertiary surface, border and accent variables. The navigation row and address field use progressively contrasting mixes; focus uses the browser's focus color. This also lets private-window and theme colors propagate to the new chrome.

The toolbar, sidebar and surrounding browser background use opaque theme colors on Linux and Windows, with a brighter address field and a separator between the toolbar rows. Compact mode also uses opaque surfaces without backdrop blur.

Tabs show the native container color indicator by default, including when the container is the workspace default. Users can still hide default-container indicators through the existing Zen workspace setting (`zen.workspaces.hide-default-container-indicator`).

When the new-tab control is positioned at the top, workspace controls precede the pinned-tab section, so folders appear with the tabs instead of above those controls. Zen folders retain their existing nested-folder, tab and session-storage behavior; placing tabs in a folder pins them.
