# Local features, performance and updates

## Local 1.0.4 candidate, 24–25 December 2026

This section covers the working tree and the local test build. The public Linux
v1.0.3 package still identifies itself as 1.26b and predates these fixes.
No release was published. The earlier, dated notes below describe their own
snapshots, including intermediate implementations that have since changed.

### What changed

- **Versions and Home** in Settings controls stable version checks, the Home
  counter scope and optional site-specific ad spacing. The GitHub checkbox is
  also on the last welcome screen. It starts unchecked. With consent, a shared
  monitor waits for a normal window after startup and queries the latest stable
  release over HTTPS at most once per 24 hours automatically. A manual check
  is also available. GitHub receives the connection information. The monitor
  discards drafts, prereleases, malformed tags and mismatched links. It can show
  one dismissible notice per newer stable version. It never fetches a package.
  See [version preparation, older builds and checks](test-builds.md).
- **Usage reporting** has its own setting in this engine. It is now disabled
  and locked alongside general telemetry. The native uploader checks this
  setting again before sending a usage report left by an older build. It
  leaves explicit data deletion requests alone. A loopback test receiver counts
  unexpected requests without recording request bodies or identifiers.
  This test does not cover updates to filter lists, Remote Settings or
  other network activity.
- **Home** applies shortcut edits to individual entries and synchronizes open
  tabs. A stale change to the same entry is rejected. Legacy shortcuts retain
  their name, URL and order. Statistics load when Home becomes visible and
  refresh on return. Overlapping reads of the same scope share one result.
  The default includes registered profiles. The current-profile option also
  applies to the summary shown in private windows. Private visits are excluded.
- **Windows and toolbars** keep every tab selectable with the new-tab
  control at either end of the sidebar. Window buttons stay in the navigation
  row when the sidebar moves, collapses or switches to compact mode.
  The controls follow the desktop's preferred side and do not increase the
  minimum sidebar width. Opening another window keeps the extension actions
  beside the address field. Enabling an extension again
  preserves its original insertion point in the toolbar or the overflow menu.
  Extra buttons can overflow, preserving space for the address field.
  Bookmark changes use the live Places view. Session validation recognizes
  the fields stored for workspaces, folders, split views and pinned tabs.
  Home listens for locale source changes for the lifetime of the page.
- **SearXNG** keeps the editable instance URL separate from the OpenSearch
  descriptor across welcome, saving, reopening Settings and updating. A
  subpath is preserved. The local HTTP test requires explicit confirmation.
  Settings validates a replacement before removing the active engine. If the
  instance is unavailable, the original one remains usable without reloading
  its descriptor. An edit preserves the keyboard alias, the regular and
  private choices, and whether both types of window share a default.
- **Local AI** loads on demand. Checking Ollama requests the model list directly
  from loopback only after a click. No model is downloaded. A compatible local
  server can still be entered manually. A saved key is bound to the endpoint.
  Adding the selection or page text creates an editable draft. Review it before
  sending. The configured server receives up to 40 recent messages and 32,000
  characters total, including the new message. It can retain or forward input.
- **Chat history** defaults to memory until exit. A 1–3,650 day inactivity
  period or indefinite retention stores unencrypted JSON in the normal profile.
  A separate in-memory store disappears with the last private window. A normal
  window can expire saved conversations even with the assistant disabled. The
  hourly check runs only while timed history needs it. Policy transitions and
  expiry use the same queue. No change means no file rewrite or notification.
  The sidebar reads summaries plus the selected conversation. Deleting all
  requires confirmation. An intervening change in another window invalidates
  the confirmation. A late reply cannot recreate a deleted conversation.
- The versioned history file has a 16 MiB ceiling. There are limits of 10,000
  conversations and 10,000 messages in one conversation. Sending reserves a
  reply slot. A structurally valid legacy file within the byte limit that
  exceeds either count limit opens read-only. You can read each chat and mark
  several for deletion. Include every chat with the ⚠ symbol and enough chats
  to bring the count within the limit. You can remove a mark or cancel before
  confirming. The browser checks the remaining history and saves it in one
  operation. Malformed files and unreadably large files are left untouched.
  Interrupted writes require an explicit decision before discarding the
  temporary file.
- **Blocking and layout** retain the original signed uBlock Origin bundle.
  During startup, nested event loops could finish extension storage
  transactions between requests. The patch queues reads together and submits
  dependent writes inside the read success events. Storage failures abort the
  transaction. Tests check actual requests in addition to the extension state.
  Optional layout cleanup is restricted to exact hosts added by the user.
  Reload after changing the list. It only targets small ad containers with
  evidence of blocking, hiding or an unfilled slot. Dynamic content can restore
  the space. Site grids, unrelated empty elements, video players and uncertain
  containers may still reserve space.

### How to reproduce

Run `npm run test:quick`, `npm run typecheck` and `npm run tokens -- --check`
from the project root. The quick suite works without a browser. It includes a
deterministic reference model that compares memory, storage, notifications
and policy after each of 20,000 simulated history operations. Use a built
engine with the Mach Python environment and set `UMBRAL_TEST_BINARY` to an
absolute path to the disposable browser executable for integration tests.
The browser scripts create temporary profiles. Never point benchmark
templates at a personal profile.

| Test under `scripts/tests/` | Coverage |
| --- | --- |
| `umbral_shortcuts.py`, `umbral_passwords.py` | Concurrent changes, restart, keyboard access, extension hit testing, toolbar overflow, saving and autofill |
| `umbral_features.py` | SearXNG including a failed edit with HTTP 503, version page, offline checks, notification UI, endpoint keys, selection and page draft |
| `umbral_reporting.py` | Loopback Glean receiver on first launch, restart, a previous enabled value and queued reports |
| `umbral_locales.py` | Spanish and English settings, Home labels, counter scope, welcome consent defaults and the signed uBlock Origin action after disabling and enabling it again |
| `umbral_local_ai.py` | Graphical onboarding, manual requests, cancellation, private lifecycle, history and recovery |
| `umbral_ai_history_restart.py` | 9,999, 10,000 and 10,001 records/messages, selective recovery at 10,002 and expiration with AI disabled |
| `umbral_upgrade.py` | Optional `UMBRAL_OLD_BINARY`, restored tabs, bookmarks, a synthetic login, both control positions, shortcuts and network blocking |
| `umbral_blocking.py` | Local ad and legitimate image, dynamic content, opt-out and repeated launches |
| `umbral_release_runtime.py` | Opt-in timing, multiple windows, private mode and restart |
| `umbral_package_startup.py` | Headless Home screenshot and runtime version of the executable supplied as its argument |

On the fifth launch, the reporting test deliberately submits two synthetic
pings inside the test profile with the receiver set to loopback. The test
expects the native uploader to drop the usage report while allowing the
explicit request to delete data. No deletion request is sent to Mozilla.

For an additional reporting test, run `umbral_reporting.py` again with
`UMBRAL_OLD_BINARY` set to the absolute path of a legacy browser that generates
usage reports, such as the public Linux v1.0.3. An isolated test profile is
created with a local receiver that answers HTTP 503. The test verifies that
a report is pending after shutdown and that the new build clears it without
sending it across two launches.

The interactive welcome flow needs a graphical display and
`UMBRAL_TEST_GUI=1`. Set `UMBRAL_TEST_GITHUB=1` for the live stable-release
request, `UMBRAL_TEST_OLLAMA_MODEL` to the name of an already-installed model
for a synthetic arithmetic prompt, or `UMBRAL_UBO_UPDATE=1` for a signed
extension update in the test profile. With `UMBRAL_RELOCATE=1`, the blocking test
requires a staged signed update, moves the temporary profile before applying it
and checks the new extension version and the two image requests. It fails if no
update is available for this scenario. The release timing test requires the
GitHub option. The blocking test accepts `UMBRAL_BLOCK_RUNS` and a restart
delay in seconds via `UMBRAL_BLOCK_WAIT`. Set `UMBRAL_BLOCK_STARTUP_DELAY=20`
with at least two runs to open the control page from the command line on
each restart, wait 20 seconds before connecting Marionette, and check both
the first request and a repeated visit. Normal browser background traffic can
still occur during integration tests.

The toolbar test in `zen/tests/ui/browser_umbral_toolbar_layout.js` checks
both sidebar positions, the expanded and collapsed layouts and every tab in
the visible list. Run it with a graphical display as well as headless.
When the desktop provides its own decorations, the headless run may have
no browser-drawn caption buttons to hit-test. For rapid library toggles and
swipes, the regression test waits for the endpoint requested by the last
action, including cleanup of animation styles.

After building, run these from `engine/` to exercise the search and toolbar
changes together. The search test checks the normal and private address bars,
an edit with the same engine name, rejected descriptors, a 503 response and
removal with confirmation. Its HTTP server records attempts to re-fetch the
old descriptor.

```bash
./mach test browser/components/preferences/tests/search/browser_umbral_searxng.js \
  zen/tests/ui/browser_umbral_toolbar_layout.js
```

### Network isolation in browser tests

The desktop Mochitest runner copies distribution extensions into its test
profiles independently of `extensions.installDistroAddons`. A filter list
refresh can then trip the harness's non-local network guard. Test profiles
now omit the automatic copy of `uBlock0@raymondhill.net.xpi`. The network
guard stays enabled. This runner change affects only tests.

Run the package checks with the original extension enabled.
`umbral_locales.py` verifies the Home status, disables and re-enables the
extension in its temporary profile and checks the toolbar insertion in
both languages. `umbral_blocking.py` verifies real filtering across restarts.
The offline browser suite alone cannot establish that the extension works.

### Local performance checks on Linux

The performance scripts also turn off the separate usage ping in their
throwaway profiles, so legacy builds run under the same reporting settings.
The receiver test above checks actual defaults without this override.

Run the following from the repository root with a built engine. Set
`UMBRAL_TEST_BINARY` to an absolute path for a different build. The timing
scripts use Mach's common Python environment and process-tree PSS on Linux.

```bash
export UMBRAL_TEST_BINARY="${UMBRAL_TEST_BINARY:-$PWD/engine/obj-x86_64-pc-linux-gnu/dist/bin/zen}"
export UMBRAL_BENCH_BINARY="$UMBRAL_TEST_BINARY"
export UMBRAL_BENCH_TEMPLATE="$(mktemp -d)/fixture"
export UMBRAL_PERF_REPEATS=5 UMBRAL_PERF_SETTLE=10 UMBRAL_PERF_IDLE=10
export MOZ_HEADLESS=1
(
  set -e
  cd engine
  ./mach python --virtualenv common ../scripts/tests/umbral_steady_idle.py --template "$UMBRAL_BENCH_TEMPLATE"
  UMBRAL_HOME_ROUNDS=5 ./mach python --virtualenv common ../scripts/tests/umbral_home_benchmark.py
  UMBRAL_BENCH_REUSE=0 ./mach python --virtualenv common ../scripts/measure-umbral.py
  UMBRAL_BENCH_REUSE=1 ./mach python --virtualenv common ../scripts/measure-umbral.py
  UMBRAL_BENCH_NATURAL=1 ./mach python --virtualenv common ../scripts/measure-umbral.py
  ./mach python --virtualenv common ../scripts/tests/umbral_ai_benchmark.py
)
```

The fixture needs three consecutive ten-second intervals below 2% of one
core and a successful blocking check. Keep its temporary path for repeat
runs. Use `--from-template` and a new `--template` to settle the same
synthetic data for another binary. Compare the extension versions and
filter caches. A failed blocking check excludes a timing sample and fails
the run. Report the valid sample count with every median. The two timing
series use a fresh copy each time and restarts at a fixed path, respectively.

The natural startup control leaves the initial tab alone through the idle
measurement. Its timer stops at window readiness (`startup_to_window_s`),
so compare its idle values separately. It checks the visible tabs against
the tab list and reports whether a visible tab is selected. A selection
failure exits with an error after printing the diagnostics. In that case
`valid` counts protection checks only. The public 1.0.3 build fails
this control even when an explicit navigation to Home succeeds.

The sidebar test targets builds with deferred AI controls. It measures
the synchronous work when enabling the assistant for the first time in
a window and enabling it again. It checks that the history menu is absent
at startup and exists once after both activations. It uses eight launches
with a disposable profile and excludes the first from both medians.
It does not send a prompt or time a model response.

To test interrupted writes, run `python3 scripts/tests/umbral_ai_history_crash.py`
on the Linux development build. To measure history I/O, run the storage test
and benchmark separately with empty scratch directories.

```bash
(
  set -e
  bin="$PWD/engine/obj-x86_64-pc-linux-gnu/dist/bin"
  export LD_LIBRARY_PATH="$bin" UMBRAL_SRC_DIR="$PWD/src/zen/common/modules"
  for test in umbral_ai_history_storage_xpcshell umbral_history_benchmark; do
    export UMBRAL_HISTORY_TEST_DIR="$(mktemp -d /tmp/umbral-history-XXXXXXXX)"
    "$bin/xpcshell" -f "scripts/tests/$test.js"
  done
)
```

### Local results for build 20261225123207

The release-brand Linux and Windows x86_64 packages both identified
themselves as Umbral 1.0.4 at runtime, with Zen 1.26b and Gecko 162.0.
The import applied 318 patches to the frozen Firefox 162.0 source. All 68
files in the Windows ZIP matched the payload of the full installer.
The Linux desktop tests used an isolated Flatpak installation on virtual
Wayland and X11 displays with the content sandbox active. The Windows
tests used Wine, with software rendering and the GPU process disabled in
the graphical test profiles. Native Windows setup, graphics and desktop
integration remain unverified.

- Upgrading the public v1.0.3 Flatpak with its normal launcher preserved
  the test profile across two restarts. The three tabs, including the
  pinned one, shortcut, bookmark and synthetic login all survived.
  The Windows tests covered clean installation, replacement of an earlier
  local test installation, profile migration and removal.
- With a signed uBlock Origin update from 1.75.0 to 1.78.2, all 12 Linux
  and eight Wine launches blocked the local ad and loaded the 300-pixel
  control image. The bundled extension also passed 12 Linux and three
  installed Windows launches. We separately checked three launches with a
  relocated Linux profile and six with the first-page fixture.
- In the earlier implementation, locking the usage preference still let
  a queued usage report through on one of four upgrade trials. The native
  guard now checks the permission again at upload time. A loopback server
  returned HTTP 503 to queue reports in older builds. Across five Linux
  and three Wine migrations, no usage request reached the receiver after
  upgrade or restart. The explicit test deletion request still arrived.
- The sidebar remained 186 pixels wide in the regression case that had
  expanded to 231.5 pixels. The extra 38-pixel gap in the collapsed layout
  was removed. All 11 combinations tested across platforms could close a
  second window by clicking the window button without closing the first.
- With both search instances unavailable, the original engine, normal
  and private defaults survived a failed edit and restart. Additional tests
  covered shared and separate defaults, a selection changed during a request,
  a simulated registration error and a user-defined alias.
- The opt-in GitHub check made one request across multiple windows and
  skipped a repeated check after restart. A manual local Ollama test with
  `qwen3.5:4b` returned 42 for 6 × 7. Both features were off by default.

Some trials needed another run. A GitHub request timed out, an add-on
update check returned a download error, and Wine exceeded the connection
or shutdown timeout in two graphical checks. The same packages passed the
repeated checks without changing the limits. In 12 extra Wine GUI launches
the median shutdown time was 0.54 seconds and the maximum was 1.24 seconds.
An earlier unpacked Windows build also exited with code 5 on a first run
under Wine. The final installed build opened three times in a fresh prefix.

The nine main suites passed all 206 desktop runs. These included 22
xpcshell tests and 184 browser runs covering 111 distinct UI files. The
runner recorded 5,725 expected outcomes across tests and subtests and no
unexpected outcomes. The 11 skipped Android variants had matching desktop
coverage. An earlier headless run timed out opening the portrait panel.
A repeated test showed the copy toast intercepting the inspector click.
The test now checks and dismisses that toast and waits for the button
to be reachable. Both complete 69-file runs and 10 additional repetitions
of the toolbar test passed with the original time limit.

For 300 conversations of 40 synthetic 1,000-character messages, median
append time fell from 67.824 ms to 21.207 ms. A pass with nothing to expire
took 0.025 ms instead of 67.260 ms. Across one warm-up and seven measured
passes that check went from eight writes to zero. The active view took
0.216 ms to prepare, compared with 19.730 ms to copy the entire previous
history. The one-chat case was small enough that the old copy took less
time than building the new view (0.042 vs. 0.078 ms). These xpcshell results
compare the original working files and the revised modules using the same
engine, data and local filesystem. They exclude UI work and model inference.

In five rounds, visiting ten Home tabs twice reduced the cumulative
statistics requests from 30 to 20 in each round. The ten hidden tabs
issued no requests until selected. With five synthetic extra profiles,
ten independent reads had a median cost of 17.520 ms. Ten requests
sharing an in-flight read took 3.526 ms. Asking for only the current
profile took 0.357 ms. The latter figures use four measured sets after
one warm-up, with 365 days of data per extra profile.

On eight fresh launches of the same temporary profile, the disabled
assistant started without its controller or history menu. Discarding the
first launch, the medians for the synchronous preference change were
8.234 ms for first activation and 0.106 ms for reactivation. The menu
was created only once per window.

| Profile path | Umbral package | Valid | Home (s) | Idle PSS (MiB) | Idle CPU (%) |
| --- | --- | ---: | ---: | ---: | ---: |
| Reused | 1.0.0 local | 5/5 | 1.030 | 582.5 | 0.4 |
| Reused | 1.0.3 public | 5/5 | 1.028 | 587.9 | 0.5 |
| Reused | 1.0.4 local | 5/5 | 1.015 | 602.5 | 0.6 |
| Separate copies | 1.0.0 local | 5/5 | 1.026 | 582.2 | 0.6 |
| Separate copies | 1.0.3 public | 5/5 | 1.008 | 586.6 | 0.4 |
| Separate copies | 1.0.4 local | 5/5 | 1.021 | 603.5 | 0.3 |

Each row is the median of five headless launches on this Linux x86_64
machine using the package executables outside Flatpak. The timing ends at
a responsive Home page. PSS and single-core CPU describe a ten-second
idle observation after ten seconds to settle. The common profile was
copied and settled separately for each browser, with signed uBlock Origin
1.78.2, strict ETP, fingerprinting protection and automatic filter updates.
The tests disabled the assistant and usage reporting. Filter caches can
diverge. All accepted runs blocked the test banner, loaded its control
and showed no extension storage errors.

The startup difference vs. the public Flatpak changed sign between
series. The test build used 14.6–16.9 MiB more median idle PSS. There
was no consistent improvement in startup time or idle CPU. When preparing
the fixtures, all three versions showed a CPU burst in seconds 30–40.
For the candidate, extensions used 20.05% of a core and the browser
process used 4.66% over that interval.

The active tab matters when comparing memory. The explicit navigation
above targeted an internal tab in public 1.0.3. In a separate diagnostic
that moved the internal tab from `about:blank` to `about:home`. The test
build retained its internal blank tab and loaded Home in the visible tab.
The public run no longer had a separate web process for the blank tab.
The PSS difference in the table therefore includes the different tab
layouts.

With no navigation forced before measuring idle, the new control found
a listed, visible, selected Home tab in all five 1.0.4 runs and all five
1.0.0 runs. In all five public 1.0.3 runs it reported a missing visible
tab and an internal tab selected instead. The protection check passed in
all 15 runs. Median idle PSS was 600.6 MiB, 579.7 MiB and 583.7 MiB
respectively. The failed public selection check makes its timing unsuitable
for a like-for-like comparison.

A separate control selected a second tab on both builds, leaving
`about:home` in front, `about:newtab` in the background and the internal
tab on `about:blank`. Five independent launches per build yielded median
idle PSS of 599.3 MiB for 1.0.4 and 597.0 MiB for public 1.0.3. Median
CPU was 0.37% and 0.35% of a core. This diagnostic sampled processes
present at both ends of a ten-second interval after a ten-second wait.
The old build still omitted the background tab from its list. Treat the
small difference as an observation on this machine.

A separate diagnostic opened 12 groups of 10 Home tabs, selected each
twice, then closed each group. The test build started at 605.89 MiB PSS
on the blank control page. Thirty seconds after closing the last group
it used 603.53 MiB, before requesting a memory minimization. Weak references
to the 120 tabs, their browsers and their browsing contexts had all cleared
at the five-second check. The Home actor's tab registry returned to the
baseline count after every group. This exercise found no sustained growth
in that scenario.

The separate first-run check started with a new profile and kept automatic
updates enabled. Total CPU usage in the first three ten-second intervals
was 40.82%, 26.20% and 39.62% of a core. There was another burst at
70–80 seconds. Both network controls passed, first with bundled uBlock
Origin 1.75.0 after two minutes, then with the updated 1.78.2 after a
restart. These are individual observations, separate from the table.

<details>
<summary>Historical validation notes from November and December 2026</summary>

Results below are from Linux x86_64 temporary profiles on 3 November 2026. No personal profile, installed Umbral deployment, default-browser setting, production key, public update endpoint, commit or release was changed.

## Homepage shortcuts and passwords

The shortcuts section is centered and limited to 580 px, with a responsive grid of small cards, local glyph icons, two-line names and an Add shortcut tile. An empty list shows that tile and a short explanation. Each card has a keyboard/touch-accessible disclosure for editing, deleting and moving it. Escape closes the disclosure; context-menu activation is supported. Narrow windows use an inset action sheet. Form errors are adjacent to their fields, associated with `aria-describedby`, and focus the first invalid field. Both neutral light and dark themes retain visible focus and reduced-motion behavior. The three privacy cards remain separate and unchanged at the bottom.

Storage remains `browser.newtabpage.umbral.shortcuts`: twelve user-entered HTTP(S) links maximum, names up to 48 characters, validated again in the parent actor. Existing order and stored entries are retained. No sites are seeded; no history, suggestions or remote icon service is consulted. Homepage content retains its principal and CSP.

Password controls now have distinct scopes:

- **Use Umbral's password manager** is Firefox's existing `signon.rememberSignons` master control. Existing values are preserved. In this base disabling it affects both saving and filling.
- **Offer to save passwords** controls the new `umbral.passwords.offerToSave` preference only. Disabling it suppresses new/update doorhangers and generated-password autosaving; it neither deletes credentials nor changes the master or autofill preferences. Previously stored passwords can still fill while the manager and autofill remain enabled. Matching an unchanged stored login still records its use.
- **Autofill** remains the native `signon.autofillForms` control. Its value is not changed by either new code path. Old profiles with the master or autofill disabled are not silently enabled.

English and Spanish descriptions explain these scopes and offer optional external managers without installing extensions or contacting their services. The controls do not disable external managers.

## Local AI and cancellation

**History menu and settings update, 22 December 2026:** History selection, creation and deleting all conversations are grouped in a compact “History” disclosure over the chat; the header delete icon still deletes the current conversation. Selecting a conversation or creating/deleting history closes the disclosure. Escape closes it and restores focus; clicking outside also dismisses it. Retention and privacy are now in Settings → Local AI, rather than in the chat sidebar. The settings explain normal and private retention and validate the configurable day count. They surface storage errors and offer explicit recovery from an interrupted write. Recovery now preserves the existing shared store if it was already initialized, avoiding separate normal-window stores after recovery.

The staged Linux browser test passed with temporary profile and XDG directories. It covered opening and dismissing the disclosure with Escape and an outside click, history operations, configuration from the settings page, invalid retention values, storage failures, private sessions, restarts and cross-window deletion. The core, service, storage and late-reply tests and the interrupted-write process test also passed. Dark-theme screenshots of the menu and settings were inspected. The browser test stages the preprocessed settings fragment in an isolated copy of the development build; it is not a newly built package. The light theme, complete screen-reader review, Windows, a real model and a full release build remain untested for this update.

The older interaction notes below refer to the layout before the menu and settings move.

**Sidebar interaction update, 22 December 2026:** Enter sends a nonempty message; Shift+Enter inserts a newline. Enter is not intercepted during input-method composition, and repeated key events or a pending request cannot submit a duplicate. A translated hint is linked to the message field. The history selector at the top is labelled “Conversation history”; its entries use the beginning of each conversation's first user message. A waiting bubble with animated dots and an accessible status message appears after submission, with reduced-motion support. The Send and Cancel controls use distinct primary and secondary treatments. The waiting state does not assert that a server was started or that text is streaming: this implementation still displays the completed response only after the configured server returns it.

The expanded Linux browser test passed in a staged copy of the development build with a new temporary profile and temporary XDG directories. It used real key events for Enter and Shift+Enter, checked a composition event and prevention of duplicate submission, and observed the waiting indicator during a delayed loopback response and its removal after completion, cancellation and deletion. It also reran history persistence, private-window and cross-window checks. Initial and waiting-state screenshots were inspected in the dark theme. An initial run failed because the test itself used an incorrect JavaScript method name; it was corrected and the failed run is not counted as passed. The test uses a mock local server; Ollama inference, the light theme, complete assistive-technology testing, Windows and rebuilt release packages were not tested in this update.

**Integrated history, 21 December 2026:** The sidebar now creates, lists, selects and deletes individual conversations and can delete all conversations. Normal windows share a serialized store; private windows share a separate memory-only store which is dropped on `last-pb-context-exited`. Selecting or deleting a conversation aborts its pending request, and the store rejects an answer if its record was deleted or its revision changed. The default is memory only until browser exit. Users can choose a 1–3650 day inactivity period or indefinite storage in the sidebar. Persistent messages and replies are stored as unencrypted JSON in the profile. Expiry runs when the normal store starts and hourly while an initialized browser window remains open; it is not a background task while the browser is closed. The existing bounded request context is unchanged. The configured local server receives the selected conversation's bounded context and may retain or forward it.

The adapter writes through a temporary file and does not promote or discard a leftover temporary file on startup. It reports an interrupted write and the sidebar offers the explicit choice to discard the temporary file while preserving the committed file. Read, write and delete errors are surfaced in the sidebar. If a conversation write fails before sending, the prompt is restored for retry. The implementation and the user-facing strings are provided in English and Spanish; a full localization and accessibility review remains pending.

**Linux validation:** The expanded `umbral_local_ai.py` passed with a fresh temporary profile and temporary XDG config, cache, data and state directories. It exercised the existing AI fixture and cancellation checks, creating/selecting/deleting conversations, deleting all, the last-private-window lifecycle, a late reply after changing conversations, deletion from another normal window, persistence after browser restart, one-day expiration using an aged fixture, session-mode removal and restart, corrupt data, forced write/delete errors, and explicit interrupted-file recovery. It uses a loopback HTTP fixture, not a real model. The isolated Node tests for the core, service, storage failures and late replies passed. The xpcshell test passed with Firefox `IOUtils`; a separate Linux test killed xpcshell while its temporary file was being written and checked that the committed file remained intact. `git diff --check` and syntax checks passed. Earlier browser runs failed during development, including a resize assertion and a later shutdown that exceeded the harness's 20-second limit. A subsequent complete run passed; the cause of the intermittent shutdown delay is not established, and the failed run is not counted as passed.

The browser test used an isolated copy of the existing development `dist/bin`, with links in that copy to the changed source modules and English Fluent file. It did not rebuild the executable, mutate the local engine checkout, regenerate an installer or test a packaged release. The copies still use some links to the existing engine resources, so this is not a hermetic build. No Windows environment was available; Windows behavior, fresh package generation, exhaustive crash/power-loss testing, physical disk failures, extended concurrent-window stress, real model behavior and full assistive-technology testing remain pending. The temporary directory and file tests do not promise secure erasure from filesystem backups or snapshots.

To repeat this staged Linux test from the project root without importing into `engine`:

```sh
stage_dir="$(mktemp -d /tmp/umbral-history-stage-XXXXXX)"
test_dir="$(mktemp -d /tmp/umbral-ai-history-validation-XXXXXX)"
mkdir -p "$test_dir/config" "$test_dir/cache" "$test_dir/data" "$test_dir/state"
cp -a --reflink=auto engine/obj-x86_64-pc-linux-gnu/dist/bin "$stage_dir/bin"
for module in UmbralAIHistoryCore UmbralAIHistoryStorage UmbralAIHistoryService; do
  ln -s "$PWD/src/zen/common/modules/$module.sys.mjs" \
    "$stage_dir/bin/browser/chrome/browser/content/browser/$module.sys.mjs"
done
ln -sfn "$PWD/locales/en-US/browser/browser/preferences/zen-preferences.ftl" \
  "$stage_dir/bin/browser/localization/en-US/browser/preferences/zen-preferences.ftl"
UMBRAL_TEST_STAGE="$stage_dir" python3 - <<'PY'
import os, re
from pathlib import Path
target = Path(os.environ["UMBRAL_TEST_STAGE"]) / "bin/browser/chrome/browser/content/browser/preferences/preferences.xhtml"
source = Path("src/browser/components/preferences/zenUmbralAI.inc.xhtml").read_text()
fragment = re.search(r'<groupbox id="umbralAISettings".*?</groupbox>', source, re.S)
assert fragment
updated, count = re.subn(r'<groupbox id="umbralAISettings".*?</groupbox>', lambda _: fragment.group(), target.read_text(), count=1, flags=re.S)
assert count == 1
target.write_text(updated)
PY
cd engine
UMBRAL_TEST_BINARY="$stage_dir/bin/zen" \
  XDG_CONFIG_HOME="$test_dir/config" XDG_CACHE_HOME="$test_dir/cache" \
  XDG_DATA_HOME="$test_dir/data" XDG_STATE_HOME="$test_dir/state" \
  ./mach python --virtualenv common ../scripts/tests/umbral_local_ai.py
cd ..
node scripts/tests/umbral_ai_history_core.mjs
node scripts/tests/umbral_ai_history_service.mjs
node scripts/tests/umbral_ai_history_storage.mjs
node scripts/tests/umbral_ai_late_reply.mjs
python3 scripts/tests/umbral_ai_history_crash.py
```

The harness creates and removes its own exclusive browser profile, uses a loopback-only fake model endpoint and requests Marionette system access only for its child process. The staging and XDG directories remain under `/tmp` after the commands. A separate xpcshell test can be run with `UMBRAL_SRC_DIR` pointing at `src/zen/common/modules`, `UMBRAL_HISTORY_TEST_DIR` pointing at a fresh `/tmp/umbral-history-*` directory, the XDG paths above, and `LD_LIBRARY_PATH` pointing at the development `dist/bin`.

The following dated notes describe earlier implementations and tests; where they say that history was not integrated, they refer to those earlier snapshots.

**Current source note (19 December 2026):** The implementation has since moved to a per-window sidebar. It sends a bounded suffix of the conversation (at most 40 messages and 32,000 characters) to the configured local server on Send. Conversations currently exist only in window memory, including private windows; there are no persistent-history or retention controls yet. The server itself may retain or forward received data. Clearing a conversation aborts an outstanding request and prevents its answer from restoring the cleared content. The paragraph and results below describe the earlier implementation and tests, not validation of these later changes.

**Sidebar test update:** On Linux, the current `umbral_local_ai.py` passed with a temporary profile and temporary XDG config, cache, data and state directories. The local HTTP fixture checked that earlier messages are included in a subsequent request, and that clearing while a response is in progress empties the sidebar and closes the request socket. It also checked the existing normal/private window separation, manual cancellation and disabling AI during a request. This does not independently test the 40-message or 32,000-character limits, persistence, real model behavior or a server that ignores a disconnected client. The previous failure was caused by the harness omitting `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1`, required by the current engine for Marionette chrome access; its cleanup exception had hidden the original error. Another run hung when switching back to a window and was interrupted, so window-switch reliability remains unresolved. The harness now retains the original shutdown error as its cause and always cleans up its own server/profile.

**Later sidebar verification:** The harness switches back to the existing windows without asking Marionette to focus them, and uses a 30-second socket timeout rather than waiting indefinitely. The engine's window-switch implementation separately waits for window focus when requested; that makes focus a plausible contributor to the earlier hang, not a proven diagnosis. The modified harness passed three successive Linux runs; after adding the late-response fixture it passed three more. Each used a fresh temporary profile and temporary XDG directories. The HTTP fixture waits until the conversation is cleared, continues processing and attempts to send an answer despite cancellation; the conversation stays empty. This does not prove that the aborted HTTP response reached the UI. A separate deterministic test, `node scripts/tests/umbral_ai_late_reply.mjs`, executes the sidebar handler with a completion that ignores its abort signal and resolves after clearing. It verifies the conversation remains empty and includes a negative control that reproduces the regression when the post-await abort guard is removed. This mock is not a real browser or model test. Windows and the interrupted earlier run are not counted as passes.

**History work in progress:** `UmbralAIHistoryCore.sys.mjs` is an isolated transaction core, not packaged or connected to the sidebar. One shared instance serializes mutations and rejects stale revisions, so a deleted record cannot be recreated by a late append. It publishes changes only after the supplied persistence adapter reports success; failed saves leave the preceding in-memory state intact. It validates records before loading, has an explicit expiry operation, and can be instantiated without a persistence adapter for memory-only use. `node scripts/tests/umbral_ai_history_core.mjs` passed with a simulated adapter, including write failure, malformed data, expiry, a stale append after deletion and a separate in-memory instance. These tests do not establish actual disk persistence, retention settings, browser restart, private-window lifecycle or user-interface behavior. The core has no Firefox storage adapter, shutdown handling, retention scheduler or integration yet; the current product still keeps one conversation per window in memory. The existing browser AI test also passed once on Linux using a temporary profile and XDG directories during this work. Windows was not tested.

**Storage adapter update:** The core and new `UmbralAIHistoryStorage.sys.mjs` are now registered in the source packaging manifest, but neither is connected to the sidebar and the existing binary has not been rebuilt. The adapter uses the profile path, a versioned JSON envelope, a bounded read and `IOUtils.writeJSON` with a temporary path and flush. It propagates read, write, cleanup and deletion failures; it does not decide retention or enforce private-window isolation. A failed cleanup is reported together with the original write failure. An interrupted process can still leave the temporary file, so recovery and cleanup policy must be resolved before connecting this to real conversations. The adapter's real Firefox `IOUtils` round-trip, malformed JSON rejection and removal passed in xpcshell with a dedicated temporary directory and temporary XDG directories. `node scripts/tests/umbral_ai_history_storage.mjs` passed simulated read, write, cleanup and deletion failures; `node scripts/tests/umbral_ai_history_core.mjs` and the late-reply test also passed. The existing sidebar browser test passed once with a new temporary profile and XDG directories, but exercised the current memory-only sidebar, not this adapter. Windows, actual browser restart with saved history, interrupted writes, and the complete feature remain untested.

**Interrupted-write handling update:** The adapter now detects an existing temporary file before loading or writing and raises `UmbralHistoryInterruptedWriteError`; neither the committed file nor the temporary file is automatically replaced or removed. `discardInterrupted()` is an explicit caller action to remove only the temporary file while preserving the committed file. A user-facing recovery choice has not yet been implemented. Tests passed with simulated storage and with Firefox `IOUtils` in xpcshell: an incomplete temporary file alongside a valid committed file blocks load and save, and explicit discard preserves the committed data. The simulated-storage test also covers a temporary file with no committed file. These tests construct the leftover file directly; they do not kill a process during an actual write or validate crash durability on Linux or Windows. This adapter remains disconnected from the sidebar.

**Current browser-test result:** Two attempts using temporary profile and XDG directories timed out while Marionette switched windows and were not passes. The first requested focus immediately after welcome; after avoiding that, the second requested focus when opening another window and timed out there. After disabling focus requests in both places, a third run passed. This is one subsequent success, not proof that the intermittent issue is resolved. It tests the existing memory-only sidebar and does not validate the unintegrated history adapter.

**History service development (21 December):** The source manifest now registers `UmbralAIHistoryService.sys.mjs`. It builds on the existing core and adapter, shares a normal store, creates a separate memory-only private store, exposes session/days/forever policy transitions, and expires records on load or explicit expiry. Its singleton subscribes to `last-pb-context-exited`, but that observer has not been exercised by closing actual browser windows. Policy transitions run in the core's serialized queue; failures from storage are propagated. Initialization in session mode checks for an interrupted temporary file before removing profile history, preventing that file from causing silent loss of the committed history. The service is **not wired to the sidebar**, has no retention controls or user-facing recovery, and is not included in the existing development binary without rebuilding or staging resources. Expiry while the browser remains open also needs an integration trigger. The service test passed with simulated preferences and storage, including a simulated restart, expiry, failed writes/removals and private-store reset. The xpcshell test passed with real `IOUtils` and a temporary directory, including policy transitions, simulated manager recreation, private-store separation and interrupted-write detection; preferences and private lifecycle were simulated. The existing sidebar browser test passed once with a fresh temporary profile and temporary XDG directories; it exercises the old sidebar, not this service. Windows and the requested end-to-end browser tests remain pending.

Settings → Local AI is disabled initially. It accepts an OpenAI-compatible API **base** URL, for example `http://127.0.0.1:1234/v1`, and a model name. Only `localhost`, `127.0.0.1` and `[::1]` are accepted. Remote/LAN hosts, credentials in URLs, query strings and fragments are rejected. Saving configuration makes no request. Each Send posts the newly submitted text and model to `/chat/completions`; displayed earlier exchanges are not submitted as context. This is a stateless text exchange, not yet a conversation with model-side history. There is no automatic page extraction or action tool. Sharing page text requires reviewing and pasting it manually.

An optional key uses Firefox LoginManager (`chrome://umbral-ai`, realm `Umbral local AI`), including its encryption/primary-password handling. The reopened key field stays blank; blank preserves the key and a separate control deletes it. The key is absent from preferences and homepage content. System-module networking leaves Preferences CSP intact. Redirects are rejected, cookies and referrers omitted, input limited to 4,000 characters and output to 64 KiB/12,000 answer characters. HTTPS uses normal certificate validation.

The Cancel button aborts the request and response-body reader. Disabling the feature, closing/navigating away from Preferences, or the 60-second deadline also aborts it. A temporary preference observer exists only during a request and is removed in `finally`; there is no background polling. Cancellation prevents displaying a completed answer after an aborted body. A server may continue inference after its client disconnects: Umbral cannot guarantee cancellation of that server's model computation.

**Real model limitation:** LM Studio's CLI is present, but its server reports stopped and no functioning daemon/model installation was available. No model was downloaded or started. Actual inference, model-specific protocol behavior and server-side cancellation remain pending. The HTTP fixture tests below exercise real browser networking and transport cancellation, but return simulated model answers. The 60-second timeout and screen-reader announcements have not been separately exercised.

## Functional validation

The reproducible tests use temporary profiles, dynamic Marionette/HTTP ports, fixture credentials, and only their own browser subprocesses. `remote.prefs.recommended=false` avoids Marionette silently changing product privacy/password defaults.

- `umbral_shortcuts.py`: real card/disclosure clicks, add/edit/delete/order, invalid name and URL with field focus, keyboard Enter/Escape, persistence after normal restart, empty/several/long-name/narrow layouts, both themes and no horizontal overflow. Screenshots are written to `UMBRAL_VISUAL_DIR` or a temporary output directory.
- `umbral_passwords.py`: a saved fixture credential actually fills a local HTML form with save offers disabled; master/autofill values and stored credentials remain unchanged. The real parent doorhanger path makes zero save prompts while disabled and one when enabled. Explicit old master/autofill choices are preserved.
- `umbral_local_ai.py`: saving sends zero requests; explicit Send produces exactly the expected model/text/Authorization header; the credential survives restart. Tests cover HTTP 503, invalid authentication, oversized answers, no retries/fallbacks, manual cancellation, disabling during a response and leaving Preferences. The server observes the cancelled sockets closing. Disabled API calls fail before networking. It also checks the native and preference update URLs and the independent extension-update setting.

Run from the repository root:

```sh
cd engine
./mach python --virtualenv common ../scripts/tests/umbral_shortcuts.py
./mach python --virtualenv common ../scripts/tests/umbral_passwords.py
./mach python --virtualenv common ../scripts/tests/umbral_local_ai.py
UMBRAL_TEST_FLATPAK=1 ./mach python --virtualenv common ../scripts/tests/umbral_local_ai.py
cd ..
python3 scripts/tests/umbral_updates.py
python3 scripts/tests/umbral_managed_updates.py
```

The Flatpak variant mounts the current development binary/resources read-only inside the existing installed sandbox and passes an explicit exclusive temporary profile. The later profile-safety audit found that its outer XDG overrides were ineffective; temporary XDG isolation was not established by those earlier runs. The harness now assigns and checks those variables inside its shell, before invoking the binary; this corrected harness has not been rerun during the shell-only audit. It does **not** replace the installed app or open its profile. This tests the current code against the sandbox/runtime and host-loopback access, not the contents of a newly generated bundle. A rebuilt bundle still needs manual end-to-end testing. Native-messaging applications retain Flatpak's existing host-access limitations.

Final results: all three native browser tests pass. The same eight-request AI suite also passed inside the existing Flatpak sandbox with the current development binary and an explicit temporary profile; see the later XDG-isolation correction above. Manual cancel, preference disable and page departure close three server-observed sockets in each run. Both runtime checks report an empty embedded update URL, browser updates disabled and extension updates enabled. Homepage screenshots were visually inspected, including the translated inline errors after Fluent completed. Full assistive-technology testing, visible Spanish UI and the regenerated bundle remain pending. An earlier native password mochitest run stopped when uBO fetched a live default filter list that the harness forbids; it is not counted as passed. No harness network restriction was disabled. The targeted Marionette checks do not replace the broader native suite.

## Privacy defaults preserved

A new profile with Marionette overrides disabled reports ETP `strict`, `privacy.fingerprintingProtection=true`, and `privacy.resistFingerprinting=false`. No FPP/ETP weakening, extra list, custom UA/canvas/font/hardware randomization or global RFP setting was introduced. Site compatibility controls remain native. There is no anonymity claim. The original signed uBO XPI and its default lists are unchanged.

## CPU investigation and equivalent reference

`profiler-cli` 0.12.0 analyzed a 15.734-second first-profile capture after ten seconds of settling. Main-thread CPU was 2,192 ms in WebExtensions, 1,765 ms in the parent and only 8.6 ms in the homepage's privileged-content process. In the extension's 2,340 active samples, uBO's `compileFilters` appeared in 645, static-net `fromCompiled` in 659 and `assetCacheWrite` in 909. These are overlapping inclusive counts, **not percentages to add**. Source locations were checked against the unchanged XPI. The CLI attributed extension frames to “Form Autofill”; that display label was not used to identify the cause. Function/source evidence and temporarily disabling/re-enabling uBO in an exclusive diagnostic profile identify uBO filter/cache initialization as a substantial contributor.

The profile also recorded 78 completed network requests, including initial filter lists, Mozilla remote-settings data and media-component downloads. Thus not all parent/background CPU is attributed to uBO. Umbral chrome hooks had only three parent samples in this capture. No AI request or model process was started.

An uninterrupted new-profile run initially reached 52.33% CPU and 1,847.7 MiB PSS, then settled. Its final three ten-second windows were 0.15%, 0.13%, 0.61% CPU and approximately 590–592 MiB PSS. This observed peak and decay explains why the old five-/ten-second “idle” measurements were misleading: they included first-run work. It does not prove that every report of high CPU has this cause, particularly with other pages/extensions or a personal profile that was not inspected. No security feature or list was disabled as an optimization.

A dedicated settled fixture was then copied before **each** run. Three runs per variant used the same native engine, ETP/FPP, original uBO, fixture state, headless mode, ten seconds of settling, ten seconds of idle sampling and three identical local data-page navigations. The reference is an isolated distribution copy with only historical homepage HTML/CSS and actors restored from Umbral revision `70621a2f2720a2f661191f710269cfc4dd0656c2`. It is a resource comparison, **not a complete historical browser build**. The update-disabling policy is preserved in both.

| Median | Homepage-resource reference | Current homepage |
| --- | ---: | ---: |
| Startup through Marionette to homepage | 1.963 s | 1.283 s |
| Idle CPU, one-core equivalent | 0.5% | 0.6% |
| Sum of process PSS | 571.6 MiB | 638.9 MiB |
| Sum of process RSS | 1,225.4 MiB | 1,290.3 MiB |
| Mean of three local navigations | 43.7 ms | 39.7 ms |

This establishes low sustained idle CPU under these conditions, **not a performance improvement**. Memory is higher in this small current-homepage sample, and startup/file-cache/process variation remains relevant. A broader memory attribution and representative website benchmark are still needed before claiming a regression or improvement. RSS counts shared pages repeatedly; PSS apportions them. CPU sums all browser descendants and can exceed 100%. Very short-lived processes can be missed. Navigation CPU was also recorded, but its sub-second interval makes percentage comparisons noisy. Raw results and sanitized first-run process samples are in [validation/](validation/). Previous fresh-profile results remain there for traceability and are not sustained-idle evidence.

Reproduce without personal profiles or a modified engine:

```sh
cd engine
./mach python --virtualenv common ../scripts/tests/umbral_steady_idle.py \
  --template /tmp/umbral-settled-benchmark
UMBRAL_BENCH_TEMPLATE=/tmp/umbral-settled-benchmark UMBRAL_PERF_SETTLE=10 \
  ./mach python --virtualenv common ../scripts/measure-umbral.py
cd ..
python3 scripts/reconstruct-homepage-reference.py \
  --revision 70621a2f2720a2f661191f710269cfc4dd0656c2 \
  --output /tmp/umbral-homepage-reference
cd engine
UMBRAL_BENCH_BINARY=/tmp/umbral-homepage-reference/zen \
UMBRAL_BENCH_TEMPLATE=/tmp/umbral-settled-benchmark UMBRAL_PERF_SETTLE=10 \
  ./mach python --virtualenv common ../scripts/measure-umbral.py
./mach python --virtualenv common ../scripts/tests/umbral_capture_profile.py \
  --output /tmp/umbral-first-run-profile.json
cd ..
```

Use new output directories. The reference copy needs about 3.4 GiB. The fixture builder waits for three consecutive low-CPU windows, with a four-minute bound; an unsettled run does not produce a valid benchmark seed. The initial seed-copy attempt encountered Firefox's dangling `lock` symlink after normal shutdown; the reproducible script now excludes lock/port files and writes its validation marker only after a successful copy. No browser failure was hidden.

## Updates: implemented local route and production gaps

`DisableAppUpdate` remains installed, `app.update.url` is locked empty, and manual/details links point to the Umbral repository. Extension updates remain enabled. Importantly, this Firefox base uses **`Services.appinfo.updateURL` embedded in the launcher**, not just the preference. `src/build/application-ini-in.patch` empties that actual URL and `src/build/moz-build.patch` removes the old `.invalid` fallback. A small native launcher rebuild is required; UI compilation alone is insufficient. There is no Zen, Mozilla or pretend public update endpoint. Runtime assertions check all these properties.

### Signed download

`scripts/verify-umbral-update.py` uses the shared `scripts/umbral_update.py`. It verifies a detached Ed25519 signature over exact manifest bytes with an independently trusted public key, checks app/platform/exact source version/increasing target version, then streams and verifies SHA-256 before publishing the download. It rejects redirects, non-HTTPS outside explicit loopback tests, oversized input and existing output paths. It does not install or execute anything.

The download tests pass valid data and reject modified signatures/manifests, wrong digest/platform/source version/application ID, downgrade and malformed types. Keys exist only in the temporary fixture and are deleted afterwards.

### Explicit managed Linux archive activation

`scripts/manage-umbral-update.py` adds a **manual CLI prototype**, not a background or in-browser updater. It requires a **new, separate managed root** initialized from an already trusted, extracted standalone Umbral archive. It does not convert or overwrite an existing installation. `current` points to a retained version under `releases/`; a pinned public key belongs to that managed root. Existing profile directories are not migrated or modified.

On an explicit update it derives the installed source version/build from `application.ini`, verifies the signed download, requires `unofficial`, the exact source build and the same Firefox version, and cross-checks signed target version/build/Firefox metadata against the extracted archive. Python's maintained [`tarfile` data filter](https://docs.python.org/3/library/tarfile.html#extraction-filters), path/type/size limits and external-symlink rejection constrain extraction. It checks an executable Linux x86_64 ELF, required resource/XPI paths and the browser-update-disabling policy. It rejects use inside Flatpak and refuses activation while an executable under the managed root is running.

Candidate files/directories are flushed, the previous release is retained, and `os.replace` atomically switches the relative `current` symlink. Explicit rollback switches back. Existing output releases are not overwritten. Abandoned preparation directories do not change the active link. This is manual recovery, not automatic startup health checking or a guarantee against every filesystem/power failure. Close the managed browser before updating; the tool cannot prevent a separate launcher racing to start it.

The controlled test uses `/bin/sleep` ELF fixture applications, placeholder resources, a loopback server and ephemeral Ed25519 keys. It verifies activation, retaining/running the candidate fixture, explicit rollback, no downgrade, refusal with the managed fixture running, mismatched channel/source build/Firefox ABI/archive metadata, wrong architecture, path traversal, altered signature, interruption during a real download and an abandoned preparation directory. **No real Umbral package was installed or upgraded.** A complete actual-browser upgrade/restart test, production security review and key-rotation/revocation support remain pending.

After an independently trusted key and release artifacts exist, the intended **manual** commands are:

```sh
# --source must be an extracted standalone archive, not dist/bin symlinks.
python3 scripts/manage-umbral-update.py init \
  --source "$EXTRACTED_UMBRAL_DIRECTORY" --root "$NEW_MANAGED_DIRECTORY" \
  --public-key "$INDEPENDENTLY_TRUSTED_PUBLIC_KEY"
# Launch path becomes "$NEW_MANAGED_DIRECTORY/current/zen"; use a dedicated profile.
python3 scripts/manage-umbral-update.py update \
  --root "$NEW_MANAGED_DIRECTORY" --manifest "$SIGNED_UMBRAL_MANIFEST_URL"
python3 scripts/manage-umbral-update.py rollback --root "$NEW_MANAGED_DIRECTORY"
```

The basic signed manifest contains `appId=io.github.martin08abm.umbralbrowser`, `platform=linux-x86_64`, `fromVersion`, increasing numeric `version`, `archive` and `sha256`. Managed activation additionally requires `channel=unofficial`, `fromBuildID`, target `buildID` and `firefoxVersion`; it deliberately rejects a base-version transition. Raw 64-byte Ed25519 signatures are served at `<manifest URL>.sig`. Never retrieve the trust key from that same untrusted download. OpenSSL with Ed25519 and Python with `tarfile` extraction-filter support are required.

### Maintained updater and Flatpak remain separate

For a future browser-integrated updater, prefer Firefox's maintained [application-update/MAR infrastructure](https://firefox-source-docs.mozilla.org/toolkit/mozapps/update/docs/index.html), with **Umbral's own** embedded trust roots, release channels, update server, signing pipeline and full apply/restart/failure tests. No third-party key is reused. The current prototype does not enable MAR updates or replace that review. Production also needs protected signing credentials, trusted initial key distribution, rotation/revocation, artifact publication, server operation and rollback policy. Keep the browser update policy disabled until this is ready.

Flatpak replaces its read-only `/app` deployment through Flatpak: another user-installed bundle, or a separately operated [signed OSTree repository](https://docs.flatpak.org/en/latest/hosting-a-repository.html). The archive CLI is not used inside it. No remote was added, deployment changed, repository published or production key generated in this task.

Firefox/Zen security updates still require monitoring upstream releases, presenting the base-update scope, importing Umbral patches against that base, building and repeating functional/security checks. There was no base/dependency update here.

## Build/import and package regeneration

Two consecutive full `npm run import` runs pass with patch checks enabled. UI compilation succeeds. Rebuilding `build` and `browser/app` refreshes `application.ini`, its generated header and the launcher; it does not update Firefox. An initial subdirectory build without `--allow-subdirectory-build` was ignored by Mach and was **not** counted as that verification. The successful explicit command is below.

From the repository root:

```sh
python3 scripts/copy_language_pack.py en-US
npm run import
MOZ_PURGE_CACHES=1 npm run build:ui
(cd engine && ./mach build --allow-subdirectory-build build browser/app)
npm run package
archive_file="$(python3 -c 'from pathlib import Path; print(max(Path("dist").glob("zen-*.tar.xz"), key=lambda p: p.stat().st_mtime))')"
printf '%s\n' "$archive_file"
bash scripts/build-flatpak.sh "$archive_file"
```

Outputs are the printed `dist/zen-*.tar.xz` and `dist/umbral-linux-x86_64.flatpak`. Both need regeneration for the final resources and embedded URL change. No package was generated or installed during this task. Prerequisites and separate-profile commands are in [test-builds.md](test-builds.md).

Test the tar archive without installation:

```sh
package_dir="$(mktemp -d /tmp/umbral-package-check.XXXXXX)"
profile_dir="$(mktemp -d /tmp/umbral-profile-check.XXXXXX)"
tar -xJf "$archive_file" -C "$package_dir"
"$package_dir/zen/zen" --no-remote --profile "$profile_dir"
```

For a **newly built but uninstalled** Flatpak tree, use the checked helper. An actual shell-only probe on 3 November found that Flatpak **overwrites outer `--env=XDG_*` arguments** with the app's usual directories. The earlier command using those arguments plus `umbral-launcher` was unsafe and is superseded here. That launcher always prepends its own `-profile`; passing a second profile is not a reliable override.

```sh
bash scripts/test-flatpak-isolated.sh --check
```

This starts only a shell in the build sandbox, never the browser. It creates a marked, owned directory under `/tmp/umbral-flatpak-test.*`, checks canonical paths and rejects profile/XDG directory symlinks. It sets XDG directories and `TMPDIR` **inside** the sandbox, prints their effective values, and constructs a single explicit `--profile` argument. It bypasses `umbral-launcher`. The temporary manifest is used only for the sandbox permissions: `--run` does not download sources or build a package.

The checked probe reported:

```text
Effective profile: /tmp/umbral-flatpak-test.EEjTFL/profile
XDG_DATA_HOME: /tmp/umbral-flatpak-test.EEjTFL/data
XDG_CONFIG_HOME: /tmp/umbral-flatpak-test.EEjTFL/config
XDG_CACHE_HOME: /tmp/umbral-flatpak-test.EEjTFL/cache
TMPDIR: /tmp/umbral-flatpak-test.EEjTFL/tmp
Command: /app/umbral/zen --no-remote --profile /tmp/umbral-flatpak-test.EEjTFL/profile
```

Use the **exact `--run` command printed by your check**, for example:

```sh
bash scripts/test-flatpak-isolated.sh --run /tmp/umbral-flatpak-test.EEjTFL
```

`--run` repeats the same checks in the sandbox immediately before `exec`. Reusing that same temporary directory preserves choices for a restart test. Run `--check` without a directory to create another fresh test. The initial profile audit was shell-only; the subsequent graphical verification below did launch the browser with exclusive temporary profiles. The existing build tree still needs regeneration for the latest UI.

### Graphical-session correction

The shell-only profile check originally missed a graphics failure: `flatpak-builder --run` cleared both `DISPLAY` and `WAYLAND_DISPLAY`, even though finish permissions already declared graphics sockets. `XDG_RUNTIME_DIR` remained `/run/user/1000`; the helper did not replace it. Passing only filesystem/XDG configuration was therefore insufficient for graphical startup.

The helper now explicitly forwards the available Wayland display and enables that backend. It preserves Flatpak's runtime directory and checks that the Wayland socket is accessible. For X11 it forwards `DISPLAY` and selects the X11 socket, disabling the conflicting Wayland/fallback-X11 selection only for that run. No whole runtime directory, home directory or host filesystem permission was added; the Firefox sandbox was not disabled. `--check` now validates graphics as well as profile paths. On Wayland, an empty `DISPLAY` is expected when the fallback-X11 permission suppresses X11.

`scripts/tests/umbral_flatpak_graphics.py` successfully opened the existing packaged application graphically through the corrected helper on both Wayland and X11/XWayland in the current Wayland desktop session. The automation enabled Marionette only for these test instances, used dynamic ports and exclusive fresh profiles, asserted `moz:headless=false`, checked the effective `ProfD` and XDG locations from inside the running browser, captured and visually inspected the welcome screen, then shut down each instance normally. Both reported `security.sandbox.content.level=6` and no `MOZ_DISABLE_CONTENT_SANDBOX` setting. Native Xorg-session testing remains pending; the observed X11 run used this desktop's XWayland server. No installed profile or personal process was opened or modified.

Raw observations are in [validation/flatpak-graphics-20261103.json](validation/flatpak-graphics-20261103.json). Reproduce from the repository root:

```sh
cd engine
./mach python --virtualenv common ../scripts/tests/umbral_flatpak_graphics.py
cd ..
```

For manual use, run `--check`, then the exact `--run` command it prints. To request X11 explicitly, prefix either invocation with `MOZ_ENABLE_WAYLAND=0`. The helper change takes effect immediately and does not require rebuilding or reinstalling the Flatpak.

Check shortcuts/menu/order after restart, independent password controls, AI Cancel with your explicitly started server, the unchanged ETP cards and uBO popup. Do not reuse a Zen/Firefox profile or the installed Umbral profile.

## Persistent changes

- Homepage: `src/browser/actors/AboutNewTabChild-sys-mjs.patch`, existing parent-actor patch, `src/browser/extensions/newtab/prerendered/umbral-home-{html,css}.patch`, bundled Fluent and `locales/{en-US,es-ES}/browser/browser/umbralHome.ftl`.
- Passwords: `prefs/zen/passwords.yaml`, `src/toolkit/components/passwordmgr/LoginManagerParent-sys-mjs.patch`, Preferences `privacy-{inc-xhtml,js}.patch`, `config/passwords-autofill-mjs.patch`, registration in `zen-settings.js` and en/es Fluent.
- AI: `src/zen/common/modules/UmbralLocalAI.sys.mjs`, its `jar.inc.mn`, `prefs/zen/ai.yaml`, Preferences pane/category markup/scripts/styles and en/es Fluent.
- Updates: distribution policy/build patch, `prefs/zen/updates.yaml`, `surfer.json`, unofficial-brand preferences, `src/build/{application-ini-in,moz-build}.patch`, `scripts/{umbral_update,verify-umbral-update,manage-umbral-update}.py`. The shell-only safety audit additionally adds `scripts/test-flatpak-isolated.sh`.
- Tests, profiler capture, measurements and this document under `scripts/`, `scripts/tests/`, `docs/validation/`.

Existing welcome/branding/search/Flatpak changes were preserved. An identical duplicate newtab test-manifest patch was removed earlier in this task; its complete canonical counterpart remains. Import retries never skipped checks or regenerated the engine. When the update-host patch changed, Surfer could not reverse the previous replacement; that generated file was backed up and its single old hostname synchronized with the persistent patch before the two successful imports. No unrelated changes were discarded or staged.

</details>
