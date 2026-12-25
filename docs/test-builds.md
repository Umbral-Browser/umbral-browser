# Umbral test builds

## Choose the application version

Use a unique three-part stable Umbral version for every future stable package.
The checked-in version is a local development candidate until its owner
explicitly publishes it. The Firefox base and extension versions are independent.

```sh
# Only when preparing a different version, substitute the desired X.Y.Z.
python3 scripts/umbral_version.py --set X.Y.Z
npm run version:check
npm run test:quick
```

The version tool updates the release and unofficial brands in `surfer.json`,
`package.json` and both root entries in `package-lock.json`. Review the changes
together. An optional manual build input must match the repository. A stable
tag must be `vX.Y.Z` and also match. Check it with
`python3 scripts/umbral_version.py --tag vX.Y.Z`. Rebuild after a version change.
The generated `browser/config/version*.txt`, package `application.ini`, both
application version constants and running browser must agree. The version
page uses the running browser's own version.

Some old builds report `1.0.0` or `1.26b` despite different publication
labels. The comparison recognizes the verified Linux v1.0.3 build only when
the OS, version, build ID and full source revision match. It leaves ambiguous
legacy builds to manual review. Those installed builds cannot acquire the
new notice feature until replaced. Nothing here changes published artifacts.

The package includes the `DisableAppUpdate` policy and a locked empty update
URL. Firefox may therefore show a managed-browser message in Settings. You
can inspect the active policies at `about:policies`. This bundled policy
only concerns the application updater. Extension updates remain enabled.
The optional GitHub check links to a stable version after consent.

## Refresh a development build

First run `npm run build` for the application version you intend to test.
After a patch, catalog or manifest change, run `npm run import` again.
For interface-only work, `npm run build:ui -- --jobs 3` uses Mach's selected
object directory and preserves the existing build ID. A standalone
`mach build faster` can give both INI files a fresh ID without relinking
Gecko. If the previous version or native ID differs, use a full build.

Verify the result with
`python3 scripts/tests/umbral_package_startup.py /absolute/path/to/zen`.
The argument can also point to `zen.exe` on Windows. The check opens Home
in an isolated profile, verifies the PNG dimensions, and compares the
launcher and platform IDs the browser recorded with the two package INI
files. Run it before trusting metadata from a partial build.

## Download the Linux Flatpak from GitHub Actions

**Umbral checks** runs the fast suite on pull requests and pushes to `main`
and `stable`. **Umbral Flatpak** runs for changes outside documentation on
those branches, tags starting with `v`, or a manual dispatch. The Windows
installer build remains manual. Neither test workflow publishes a release.

The inherited Twilight workflow is manual in this tree. Its former scheduled
trigger has been removed. The stable and Twilight workflows default to
`create_release: false`. Updating the release tag or publishing update
manifests requires that input to be explicitly enabled. The inherited signing
and deployment steps refer to upstream infrastructure and have not been
validated for Umbral. Use the test workflows for local candidates.

Open **Actions → Umbral Flatpak**, select the run for your commit, and download
`umbral-linux-x86_64-flatpak` under **Artifacts**. Extract the ZIP to get
`umbral-linux-x86_64.flatpak`. The artifact expires after seven days.
The workflow has read-only repository permissions and creates no release.
Windows builds remain manual.

The packages are built from the checked-out Umbral sources and work independently of the source repository and `engine/` build directory. The Linux archive still relies on the host system’s supported shared libraries.

## Linux x86_64: build, package, install

Start with an initialized checkout and a working Firefox toolchain.
For reproducible validation use a separate build directory with an empty
`dist/`. The packaging scripts regenerate files there. Keep earlier packages
elsewhere. Reapply the project catalogs after fetching the pinned translations.

From the repository root:

```sh
npm run import
bash scripts/download-language-packs.sh
SURFER_PLATFORM=linux SURFER_COMPAT=x86_64 MOZ_PURGE_CACHES=1 npm run build
SURFER_PLATFORM=linux SURFER_COMPAT=x86_64 npm run package
ls -lh dist/zen-*.tar.xz
```

`npm run import` applies the persistent sources and patches to the existing generated engine tree. Unattended builds stop if Surfer’s recorded patch count differs from the current source count. Changed patch contents can keep the same count, so rerun the import whenever you edit patches. `npm run build` compiles them, reusing valid build outputs. `npm run package` creates the compressed Linux archive under `dist/`; the exact archive name includes the application version and locale.

Verify the generated versions, final archive, both `omni.ja` files, English
and Spanish resources, extension hash and signature files, architecture,
updater policy and startup with an isolated profile.

```sh
python3 scripts/umbral_version.py --engine engine
archive_file="$(find dist -maxdepth 1 -type f -name 'zen-*.tar.xz' -print -quit)"
test -n "$archive_file"
python3 scripts/verify_umbral_package.py "$archive_file" --platform linux
stage="$(mktemp -d)"
tar -xJf "$archive_file" -C "$stage"
python3 scripts/tests/umbral_package_startup.py "$stage/zen/zen"
```

The last command checks a headless capture of Home and the version that
the running application wrote in a disposable profile.

To install the newest archive into `~/.local/opt/umbral`, back up any earlier app directory, install the application icon, and create a desktop launcher with a dedicated Umbral profile:

```sh
set -euo pipefail

archive_file="$(find dist -maxdepth 1 -type f -name 'zen-*.tar.xz' -printf '%T@ %p\n' | sort -nr | sed -n '1s/^[^ ]* //p')"
test -n "$archive_file"
stage_dir="$(mktemp -d)"
trap 'rm -rf "$stage_dir"' EXIT
tar -xJf "$archive_file" -C "$stage_dir"
app_binary="$(find "$stage_dir" -type f -name zen -perm -u+x -print -quit)"
test -n "$app_binary"
package_root="$(dirname "$app_binary")"

install_dir="$HOME/.local/opt/umbral"
if [ -e "$install_dir" ]; then
  backup_dir="${install_dir}.backup.$(date +%Y%m%d-%H%M%S)"
  mv "$install_dir" "$backup_dir"
  printf 'Previous app files backed up to %s\n' "$backup_dir"
fi
mkdir -p "$install_dir"
cp -a "$package_root"/. "$install_dir"/

profile_dir="$HOME/.local/share/umbral-test-profile"
mkdir -p "$profile_dir"
install -Dm644 \
  "$install_dir/browser/chrome/icons/default/default128.png" \
  "$HOME/.local/share/icons/hicolor/128x128/apps/umbral.png"
mkdir -p "$HOME/.local/share/applications"
cat > "$HOME/.local/share/applications/umbral.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Umbral Browser
Comment=Browse with Umbral
Exec="$install_dir/zen" -profile "$profile_dir" %u
Icon=umbral
Terminal=false
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;
EOF
```

Open **Umbral Browser** from the desktop application menu. It launches with `~/.local/share/umbral-test-profile`, separate from Firefox and Zen profiles. To run it from a terminal instead:

```sh
"$HOME/.local/opt/umbral/zen" \
  -profile "$HOME/.local/share/umbral-test-profile"
```

The executable is named `zen` by the inherited build configuration; its product name and packaged application icon are Umbral.

## Linux x86_64: direct Flatpak test bundle

The Flatpak uses the separate application ID `io.github.martin08abm.umbralbrowser`. Flatpak keeps its writable app data below `~/.var/app/io.github.martin08abm.umbralbrowser`; the launcher also selects a profile under that app’s private data directory. It does not read or reuse Zen or Firefox profiles. This local test channel wraps the already-built Linux archive, including Umbral’s homepage, SearXNG setup, ETP settings and statistics, and the original signed uBlock Origin XPI. The archive and bundle can be generated from the same build, so `.tar.xz` remains available as the host-integrated alternative. This is a direct binary-packaging workflow, not a Flathub submission manifest.

Install Flatpak from your Linux distribution. The optional `appstreamcli compose`
tool adds a software catalog with the same version as the browser.
The Linux workflow installs AppStream and its compose component. The separate
manifest-based sandbox test helper also uses `flatpak-builder`. Configure the Flathub remote and install the SDK, runtime, and Firefox BaseApp used by Zen’s manifest:

```sh
flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak install --user flathub org.freedesktop.Sdk//25.08 org.freedesktop.Platform//25.08 org.mozilla.firefox.BaseApp//25.08
```

Then build the current sources from the repository root:

```sh
npm run import
bash scripts/download-language-packs.sh
SURFER_PLATFORM=linux SURFER_COMPAT=x86_64 MOZ_PURGE_CACHES=1 npm run build
SURFER_PLATFORM=linux SURFER_COMPAT=x86_64 npm run package
archive_file="$(find dist -maxdepth 1 -type f -name 'zen-*.tar.xz' -printf '%T@ %p\n' | sort -nr | sed -n '1s/^[^ ]* //p')"
test -n "$archive_file"
bash scripts/build-flatpak.sh "$archive_file"
```

The helper validates the archive and extracted application before exporting
a local Flatpak repository and the `dist/umbral-linux-x86_64.flatpak` bundle.
Installing the bundle under its usual application ID can replace an existing
installation. Use a separate test account or installation for isolation.

On another computer, install the required runtime and BaseApp, then the local bundle:

```sh
flatpak remote-add --user --if-not-exists flathub https://flathub.org/repo/flathub.flatpakrepo
flatpak install --user flathub org.freedesktop.Platform//25.08 org.mozilla.firefox.BaseApp//25.08
flatpak install --user dist/umbral-linux-x86_64.flatpak
```

Launch Umbral from the desktop menu or with `flatpak run io.github.martin08abm.umbralbrowser`. Uninstall the application while preserving its profile and settings with:

```sh
flatpak uninstall --user io.github.martin08abm.umbralbrowser
```

To also erase only Umbral’s private Flatpak data, including its profile, add `--delete-data` to that uninstall command.

The manifest grants network access, audio, Wayland and fallback X11 sockets, all device nodes under `/dev`, and write access to `xdg-download`. The device grant is needed for Firefox’s Linux WebAuthn implementation: its [`authenticator-rs` backend](https://github.com/mozilla/authenticator-rs) discovers FIDO authenticators through udev and opens `/dev/hidraw*` nodes ([Mozilla’s Linux dependency note](https://bugzilla.mozilla.org/show_bug.cgi?id=1434277)). Flatpak’s [`--device=usb`](https://docs.flatpak.org/en/latest/flatpak-command-reference.html) exposes only `/dev/bus/usb`, not `/dev/hidraw`; the Flatpak device permission that covers hidraw is `--device=all`. This grants access to every device node under `/dev` (except `/dev/shm`), so it is broader than access to USB bus nodes alone. The user’s udev permissions still apply. A successful build verifies the declared package permission; authentication with a physical security key remains a separate runtime check.

The manifest does not grant broad home-directory access. Like [Zen’s manifest](https://github.com/zen-browser/desktop/blob/dev/build/flatpak/app.zen_browser.zen.yml.template), it includes `--allow=devel`; [Flatpak documents](https://docs.flatpak.org/en/latest/flatpak-command-reference.html) that this allows additional syscalls such as `ptrace()` and `perf_event_open()`. That is a security tradeoff, and this build has not shown that the permission is necessary. The Firefox content-process sandbox and whether Umbral can run without this permission still need runtime verification. [Flatpak portals](https://docs.flatpak.org/en/latest/sandbox-permissions.html#portals) are the intended route for file selection and grant access to chosen files; GTK can use them transparently, but the Firefox file picker has not yet been checked on GNOME/KDE portals. Downloads, Wayland/X11 selection, GPU acceleration, audio, and portal file access have not been exercised in this package.

uBlock Origin remains its original signed extension. The package contains its signed XPI; Firefox AddonManager remains responsible for extension updates and needs network access. Update behavior in Flatpak has not yet been tested. Extensions that rely on a host-side native messaging application, including some password-manager integrations, may not work: the sandbox cannot freely launch or inspect arbitrary host programs. Such integration requires a Flatpak-aware native host and explicit, narrowly scoped permissions; this manifest does not add those permissions.

The package copies the browser distribution and its existing notices unchanged. The project remains MPL-2.0; Mozilla/Firefox and Zen notices remain with their components, and uBlock Origin retains its upstream GPL-3.0-only license and attribution in the signed XPI. Flatpak metadata identifies the app license as MPL-2.0. Package build and physical-key runtime status are reported separately for each regenerated artifact.

## Historical Flathub proposal for the Firefox 158.0.1 base

Flathub’s current requirements say source-available applications must be built from source, all build dependencies must be declared as fetchable sources, and the build runs without network access. Submission PRs must not contain precompiled binaries; new submissions target the stable repository, and the manifest must use the newest hosted runtime. See [Flathub’s requirements](https://docs.flathub.org/docs/for-app-authors/requirements) and [submission checks](https://docs.flathub.org/docs/for-app-authors/submission).

The direct test bundle uses `dist/zen-*.tar.xz` and is unsuitable for a
Flathub submission. The [local source-build proposal](../packaging/flathub-proposal/io.github.martin08abm.umbralbrowser.yml)
from November 2026 used an older public Umbral revision, the Firefox 158.0.1
source archive and the 26.08 runtime and BaseApp. The local 1.0.4 test build
uses [Firefox 162.0](engine-source-bases.md). The old manifest cannot
reproduce this build.

The archive checksum in the proposal came from Surfer’s retained source
archive. A Flathub builder has yet to fetch it. For a future submission,
match the Umbral revision, the Mozilla source archive and its checksum to
the selected base in `surfer.json`. Check the supported runtimes again.
The offline build still needs a complete list of bootstrap toolchains and
npm, Cargo, Python and Mozilla dependencies. Review how to handle the
bundled AMO-signed uBlock Origin XPI under Flathub’s source requirements.

Before any submission, establish a stable release, build and test the manifest with Flathub’s builder and linter, ensure the manifest is at the repository root, check both Flathub architectures, and review permissions. In particular, `--device=all` is needed for the current Firefox hidraw WebAuthn path but exposes all `/dev` device nodes, and `--allow=devel` is another broad permission to justify or remove. Flathub’s policy also requires a stable submission and a human-managed review; this preparation does not publish or submit anything.

## Windows x86_64 installer

1. Run **Manual Windows x86_64 test build** on the desired commit. Leave the version check empty or enter its exact stable version.
2. Wait for packaging and the Windows start-up check. Download the `umbral-windows-x86_64-installer` Actions artifact within three days.
3. Extract the artifact ZIP once. The result is `umbral-windows-x86_64-installer.exe`. The browser ZIP is an internal intermediate file.
4. Test the installer in a disposable Windows account or VM. This test artifact is unsigned. Respect any Windows or administrator restrictions on execution.

The build runs on Ubuntu using the pinned Windows toolchain. It validates
both the internal ZIP and the installer’s extracted `core` directory. A
second job on `windows-latest` extracts that same EXE with 7-Zip, checks
the packaged resources, then starts `core/zen.exe` headlessly with a fresh
temporary profile. It verifies the recorded version and the Home screenshot.
Both jobs exercise the English and Spanish UI, settings, concurrent Home edits,
history limits on restart, session restore and network blocking. They use the
matching Marionette client
from the engine checkout. The separate `umbral-test-driver` artifact expires
after one day and is only needed by the Windows job. The tests restore a
pinned tab, check both sidebar layouts, and verify the ad and control requests
when a page opens at launch and again after startup. They use disposable profiles and never invoke the installer
wizard. For a release candidate, separately check clean installation, upgrade
from an older Windows build, a signed extension update and uninstall on Windows.

## Runner resources and artifact lifetime

The Linux build and Windows cross-build use `ubuntu-24.04` runners.
They free disk space before checkout. The Flatpak build disables PGO and LTO
and removes the object directory after packaging to leave room for the Flatpak SDK.
The Windows artifact expires after three days.

Standard runners are free for public repositories. A job can still fail if it runs
out of disk space or exceeds GitHub’s six-hour limit.

Runner labels and limits: [GitHub-hosted runner specifications](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), [Actions limits and storage](https://docs.github.com/en/actions/reference/limits).
