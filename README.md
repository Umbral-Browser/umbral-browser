<div align="center">
  <picture>
    <source srcset="design/branding/logo-dark.png" media="(prefers-color-scheme: dark)">
    <img src="design/branding/logo-light.png" alt="Umbral" width="144">
  </picture>

  <h1>Umbral Browser</h1>

  <p>A focused, customizable browser built on Zen Browser and Firefox, with privacy-minded defaults for everyday browsing.</p>

  <p>
    <a href="LICENSE"><img alt="MPL 2.0 license" src="https://img.shields.io/badge/license-MPL--2.0-blue.svg"></a>
    <a href="https://github.com/Umbral-Browser/umbral-browser/issues">Issues and feedback</a>
  </p>
</div>

Umbral is an independent browser project. It brings a quieter, compact interface to the Firefox platform while keeping familiar browser features and room to shape your setup. Privacy protections can reduce some tracking; they do not make browsing anonymous.

## What’s here

- **An Umbral homepage** with a compact top address bar, bookmarks, and a clear view of browser protection status.
- **Spaces and containers** for separating browsing contexts. New tabs inherit the active tab’s container, or the last-used container in that space when there is no usable active tab.
- **uBlock Origin** distributed as the original AMO-signed extension, with its own settings, lists, and controls. Firefox installs the bundled copy for new profiles; an existing uBlock Origin installation is preserved.
- **Firefox Enhanced Tracking Protection (ETP) Strict** as the default for new profiles, with Firefox’s per-site controls and compatibility exceptions.
- **General telemetry and the separate usage ping** are disabled and locked. Remote Settings, extension updates and filter lists can still use the network.
- **Home privacy summary** with accumulated Firefox tracking protection records from the current profile and other registered profiles. Choose just the current profile in Settings. Private browsing is excluded. The separate uBlock Origin indicator reports whether the extension is enabled.
- **Site-specific ad spacing** for pages that still reserve space after filtering. Add an exact hostname under Settings → Versions and Home, then reload the page. Remove the site to turn it off.
- **Optional local assistant** with a reviewable page or selection draft, a local model picker for Ollama and manual configuration for compatible local servers. Normal chats stay in memory by default. You can choose a retention period or keep them until deletion. Saved chats are unencrypted in your profile. Private sessions use a separate memory-only history.
- **Optional stable version notices** at setup and in Settings. If enabled, Umbral checks GitHub once a day while running, then shows a dismissible link for a newer stable version. It never downloads or installs a browser update automatically.
- **DuckDuckGo** as the default search engine, with an option to add and choose a SearXNG instance you trust. Umbral does not choose or contact an instance for you.

## Development status

Linux x86_64 has a Flatpak test build. The Windows x86_64 test workflow produces an installer on demand. See [test builds and version checks](docs/test-builds.md) for the contents, validation and limits of each artifact. The [validation notes](docs/umbral-features-validation.md) describe how to reproduce feature and performance tests.

## Build from source

These commands follow the scripts in [`package.json`](package.json). From a fresh checkout with Node.js and the project’s build prerequisites available:

```sh
npm ci
npm run test:quick
npm run init
npm run build
```

`npm run init` downloads the pinned browser base, imports the project sources and service data, and bootstraps the build environment. After a full build, `npm run build:ui` refreshes interface resources while preserving the engine build ID. Reimport changed patches and manifests first. Use a full build when changing the version or compiled sources.

The generated browser tree lives in `engine/`. Persistent Umbral sources live in `src/`, `prefs/`, `configs/`, `locales/`, and `surfer.json`. Patches under `src/**/*.patch` are applied when the engine is generated. Keep changes in those persistent sources so they survive regeneration.

For the exact ETP metric definitions and privacy boundaries, see [the homepage privacy-data notes](src/browser/extensions/newtab/umbral-privacy-data.md). For project conduct, see the [Code of Conduct](CODE_OF_CONDUCT.md).

## Credits and licenses

Umbral builds on the open-source work of the [Zen Browser project](https://github.com/zen-browser/desktop) and [Mozilla Firefox](https://www.mozilla.org/firefox/). This repository’s license is [Mozilla Public License 2.0](LICENSE). Mozilla, Firefox, Zen Browser, and their marks remain the property of their respective owners.

The bundled [uBlock Origin](https://github.com/gorhill/uBlock) extension is redistributed unmodified and retains its upstream signature, author attribution to Raymond Hill and contributors, and **GNU GPL-3.0-only** license. Its included license and bundle details are documented in [`src/browser/app/distribution/README.md`](src/browser/app/distribution/README.md). Other components retain their own source notices and licenses.
