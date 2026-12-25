#!/bin/sh
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# Keep upstream translations and Git configuration out of the user's checkout.
# This script is invoked by both sh and bash in the build workflows.
set -eu
cd "${ZEN_L10N_CURR_DIR:-$(dirname "$0")/..}"
test -d engine/browser/locales
revision=$(tr -d '\r\n' < build/firefox-cache/l10n-last-commit-hash)
printf '%s\n' "$revision" | grep -Eq '^[0-9a-f]{40}$'
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -c init.defaultBranch=main init -q "$work"
git -C "$work" fetch --no-tags --depth=1 https://github.com/mozilla-l10n/firefox-l10n.git "$revision"
test "$(git -C "$work" rev-parse FETCH_HEAD)" = "$revision"
git -C "$work" checkout --quiet --detach FETCH_HEAD

python3 - "$work" <<'PY'
from pathlib import Path
import shutil
import sys
sys.path.insert(0, "scripts")
from copy_language_pack import get_language_code

upstream = Path(sys.argv[1])
for lang in Path("locales/supported-languages").read_text().split():
    code = get_language_code(lang)
    dest = Path("engine/browser/locales") / code
    print(f"Preparing {code}")
    shutil.copytree(upstream / code, dest, dirs_exist_ok=True)
    # Copy project translations last. Never erase the source catalogs.
    shutil.copytree(Path("locales") / lang, dest, dirs_exist_ok=True)
PY
python3 scripts/update_en_US_packs.py
