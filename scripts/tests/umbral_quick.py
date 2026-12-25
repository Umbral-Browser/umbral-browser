# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Fast checks for every PR. No installed browser, API keys or external services."""
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TESTS = Path(__file__).resolve().parent
NODE_TESTS = (
    "umbral_ai_history_core",
    "umbral_ai_history_limits",
    "umbral_ai_history_model",
    "umbral_ai_history_service",
    "umbral_ai_history_storage",
    "umbral_ai_late_reply",
    "umbral_local_models",
    "umbral_releases",
)
PYTHON_TESTS = ("umbral_package", "umbral_updates", "umbral_managed_updates")


def message_ids(path):
    ids = Counter(re.findall(
        r"^(?:umbral-|zen-welcome-release-)[a-zA-Z0-9_-]+(?=\s*=)",
        path.read_text(encoding="utf-8"), re.MULTILINE,
    ))
    duplicates = [name for name, count in ids.items() if count > 1]
    if duplicates or not ids:
        raise ValueError(f"{path}: missing catalog or duplicate IDs {duplicates}")
    return set(ids)


def check_translations():
    catalogs = {}
    for lang in ("en-US", "es-ES"):
        path = ROOT / "locales" / lang / "browser/browser"
        homepage = path / "umbralHome.ftl"
        packaged_homepage = ROOT / "src/browser/extensions/newtab/prerendered/l10n" / lang / "browser/umbralHome.ftl"
        welcome = (path if lang == "en-US" else path.parent) / "zen-welcome.ftl"
        if homepage.read_bytes() != packaged_homepage.read_bytes():
            raise ValueError(f"Stale Home translation in {packaged_homepage}")
        catalogs[lang] = {
            file.name: message_ids(file)
            for file in (path / "preferences/zen-preferences.ftl", homepage, welcome,
                         path / "zen-about.ftl", path / "zen-settings.ftl")
        }
    for file, english in catalogs["en-US"].items():
        difference = english ^ catalogs["es-ES"][file]
        if difference:
            raise ValueError(f"Umbral message IDs differ in {file}: {sorted(difference)}")
    print("Umbral translations (en-US, es-ES): PASS", flush=True)


def run(*command):
    print("Running", *command, flush=True)
    subprocess.run(command, cwd=ROOT, check=True, timeout=120)


if __name__ == "__main__":
    os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
    run(sys.executable, ROOT / "scripts/umbral_version.py")
    check_translations()
    for test in NODE_TESTS:
        run("node", TESTS / (test + ".mjs"))
    for test in PYTHON_TESTS:
        run(sys.executable, TESTS / (test + ".py"))
    print("All quick checks passed")
