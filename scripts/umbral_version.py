# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""One stable Umbral version for local builds and both package workflows."""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REPO = "Umbral-Browser/umbral-browser"
BRANDS = ("release", "unofficial")


def stable(value):
    if not isinstance(value, str) or not re.fullmatch(r"(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}", value):
        raise ValueError(f"Expected a stable version such as 1.0.4, got {value!r}")
    if tuple(map(int, value.split("."))) < (1, 0, 4):
        raise ValueError("Versions before 1.0.4 are reserved for legacy builds")
    return value


def project_version(root=ROOT, *, expected=None, tag=None, update=None):
    files = ("surfer.json", "package.json", "package-lock.json")
    text = [(root / name).read_text(encoding="utf-8") for name in files]
    config, package, lock = objects = list(map(json.loads, text))
    entries = [config["brands"][key]["release"] for key in BRANDS]
    for entry in entries:
        if entry["github"]["repo"] != REPO:
            raise ValueError("Unexpected Umbral release repository")
    if update is not None:
        version = stable(update)
        for entry in entries:
            entry["displayVersion"] = version
        package["version"] = lock["version"] = lock["packages"][""]["version"] = version
    version = stable(entries[0]["displayVersion"])
    versions = [entry["displayVersion"] for entry in entries]
    versions.extend([package["version"], lock["version"], lock["packages"][""]["version"]])
    if set(versions) != {version}:
        raise ValueError(f"Version mismatch {versions}. Use scripts/umbral_version.py --set X.Y.Z")
    if expected and expected != version:
        raise ValueError(f"Requested version {expected!r} differs from {version}")
    if tag and tag != "v" + version:
        raise ValueError(f"Expected tag v{version}, got {tag!r}")
    if update is not None:
        for name, old, obj in zip(files, text, objects):
            content = json.dumps(obj, indent=2, ensure_ascii=False)
            if old.endswith("\n"):
                content += "\n"
            if old != content:
                (root / name).write_text(content, encoding="utf-8")
    return version


def check_import(root=ROOT):
    """Catch the Surfer import prompt before an unattended build can exit as a success."""
    patch_count = sum(1 for path in (root / "src").rglob("*.patch") if path.is_file())
    record = root / ".surfer" / "patchCount"
    imported = record.read_text().strip() if record.is_file() else "0"
    if imported != str(patch_count):
        raise ValueError(f"{imported} imported patches, {patch_count} in src. Run npm run import before building.")


def check_engine(engine, version):
    for name in ("version.txt", "version_display.txt"):
        path = engine / "browser/config" / name
        actual = path.read_text().strip()
        if actual != version:
            raise ValueError(f"{path} contains {actual!r}, expected {version}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--set", dest="update", metavar="X.Y.Z", help="Update the two brands and npm metadata")
    parser.add_argument("--expect", help="Reject conflicting manual workflow inputs")
    parser.add_argument("--tag", help="Require a matching vX.Y.Z tag")
    parser.add_argument("--engine", type=Path, help="Check both generated Gecko version files")
    parser.add_argument("--check-import", action="store_true", help="Check the patch count before a non-interactive build")
    args = parser.parse_args()
    version = project_version(expected=args.expect, tag=args.tag, update=args.update)
    if args.check_import and not sys.stdin.isatty():
        check_import()
    if args.engine:
        check_engine(args.engine, version)
    print(version)


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError) as error:
        sys.exit(f"Umbral version check failed: {error}")
