# Umbral version page

The locally packaged `src/zen/common/umbral-version.html`, CSS and script present Umbral after a browser milestone update. `prefs/zen/updates.yaml` points the startup override and release-note links to that page, and `src/zen/common/jar.inc.mn` packages its files. The browser's URL formatter supplies `%VERSION%`; the page displays it as text. No network request is needed to show the page.

When preparing a release, update the page copy if there are specific changes to announce. The startup override follows Firefox's existing milestone and session-restore behavior; it is not shown on every launch. The version is the browser application version, which may reflect the upstream base version.

