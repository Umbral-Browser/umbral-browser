#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
archive_file="${1:-}"
app_id='io.github.martin08abm.umbralbrowser'
branch='stable'
runtime_version='25.08'
arch='x86_64'
build_root="$repo_root/dist/flatpak-build"
repo_dir="$repo_root/dist/flatpak-repo"
metadata_source="$repo_root/build/flatpak/metadata"

if [[ -z "$archive_file" ]]; then
  printf 'Usage: %s dist/zen-<version>.tar.xz\n' "$0" >&2
  exit 2
fi
[[ "$archive_file" = /* ]] || archive_file="$repo_root/$archive_file"
[[ -f "$archive_file" ]] || { printf 'Archive not found: %s\n' "$archive_file" >&2; exit 1; }
command -v flatpak >/dev/null
command -v python3 >/dev/null
command -v tar >/dev/null

python3 "$repo_root/scripts/verify_umbral_package.py" "$archive_file" --platform linux

rm -rf "$build_root" "$repo_dir"
flatpak build-init \
  --arch="$arch" \
  --base=org.mozilla.firefox.BaseApp \
  --base-version="$runtime_version" \
  "$build_root" "$app_id" org.freedesktop.Sdk org.freedesktop.Platform "$runtime_version"

mkdir -p "$build_root/files/umbral"
archive_root="$(mktemp -d "$repo_root/dist/flatpak-extract.XXXXXX")"
trap 'rm -rf "$archive_root"' EXIT
tar -xJf "$archive_file" -C "$archive_root"
cp -a "$archive_root/zen/." "$build_root/files/umbral/"
python3 "$repo_root/scripts/verify_umbral_package.py" "$build_root/files/umbral" --platform linux
install -Dm0755 "$metadata_source/umbral-launcher" "$build_root/files/bin/umbral-launcher"
install -Dm0644 "$metadata_source/io.github.martin08abm.umbralbrowser.desktop" \
  "$build_root/files/share/applications/io.github.martin08abm.umbralbrowser.desktop"
install -Dm0644 "$metadata_source/io.github.martin08abm.umbralbrowser.metainfo.xml" \
  "$build_root/files/share/metainfo/io.github.martin08abm.umbralbrowser.metainfo.xml"
install -Dm0644 "$metadata_source/io.github.martin08abm.umbralbrowser.png" \
  "$build_root/files/share/icons/hicolor/512x512/apps/io.github.martin08abm.umbralbrowser.png"
install -Dm0644 "$metadata_source/LICENSE" \
  "$build_root/files/share/licenses/io.github.martin08abm.umbralbrowser/LICENSE"
install -Dm0644 "$metadata_source/CREDITS.md" \
  "$build_root/files/share/doc/io.github.martin08abm.umbralbrowser/CREDITS.md"

# Give software centers the same version as the verified executable. Only
# the staged metadata is stamped. The date comes from this build's ID.
files="$build_root/files"
metainfo="$files/share/metainfo/$app_id.metainfo.xml"
python3 - "$files/umbral/application.ini" "$metainfo" <<'PY'
import configparser
from datetime import datetime
import sys
import xml.etree.ElementTree as ET

ini = configparser.ConfigParser(interpolation=None)
ini.read(sys.argv[1], encoding="utf-8-sig")
app = ini["App"]
meta = ET.parse(sys.argv[2])
releases = ET.SubElement(meta.getroot(), "releases")
kind = "development" if "unofficial" in app.get("RemotingName", "") else "stable"
date = datetime.strptime(app["BuildID"], "%Y%m%d%H%M%S").date().isoformat()
ET.SubElement(releases, "release", version=app["Version"], type=kind, date=date)
meta.write(sys.argv[2], encoding="utf-8", xml_declaration=True)
PY

if command -v appstreamcli >/dev/null && compose_help="$(appstreamcli compose --help 2>&1)"; then
  appstreamcli validate --no-net "$metainfo"
  catalog="$files/share/app-info"
  mkdir -p "$catalog/xmls" "$catalog/icons/flatpak"
  flags=()
  if [[ "$compose_help" == *--image-format* ]]; then flags+=(--image-format=png); fi
  if [[ "$compose_help" == *--no-net* ]]; then flags+=(--no-net); fi
  appstreamcli compose --prefix=/ --origin="$app_id" --components="$app_id" \
    --data-dir="$catalog/xmls" --icons-dir="$catalog/icons/flatpak" "${flags[@]}" "$files"
  test -s "$catalog/xmls/$app_id.xml.gz"
else
  printf '%s\n' 'appstreamcli compose unavailable. The package includes MetaInfo without the software catalog.' >&2
fi

flatpak build-finish \
  --command=umbral-launcher \
  --allow=devel \
  --share=ipc \
  --share=network \
  --socket=pulseaudio \
  --socket=wayland \
  --socket=fallback-x11 \
  --device=all \
  --filesystem=xdg-download:rw \
  --env=DICPATH=/usr/share/hunspell \
  --talk-name=org.a11y.Bus \
  '--talk-name=org.gtk.vfs.*' \
  --talk-name=org.freedesktop.FileManager1 \
  '--own-name=org.mozilla.zen.*' \
  '--own-name=org.mpris.MediaPlayer2.firefox.*' \
  "$build_root"
flatpak build-export --arch="$arch" --disable-sandbox "$repo_dir" "$build_root" "$branch"
bundle="$repo_root/dist/umbral-linux-x86_64.flatpak"
flatpak build-bundle \
  --arch="$arch" \
  --runtime-repo=https://flathub.org/repo/flathub.flatpakrepo \
  "$repo_dir" "$bundle" "$app_id" "$branch"
printf 'Created %s\n' "$bundle"
