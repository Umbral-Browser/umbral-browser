# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Refresh browser resources without changing the identity of the linked engine."""
import configparser
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from umbral_version import ROOT, project_version


def object_directory(engine):
    # Mach resolves the active mozconfig, including custom and cross-build paths.
    with tempfile.TemporaryDirectory(prefix="umbral-build-") as directory:
        info = Path(directory) / "environment.json"
        subprocess.run(
            [sys.executable, "./mach", "environment", "--format=json", "--output", str(info)],
            cwd=engine, check=True,
        )
        return Path(json.loads(info.read_text(encoding="utf-8"))["topobjdir"])


def ui_build_id(obj, version):
    """Only reuse an ID from a completed build of the requested version."""
    files = obj / "dist/bin"
    metadata = configparser.ConfigParser(interpolation=None)
    metadata.read([files / "application.ini", files / "platform.ini"], encoding="utf-8-sig")
    build = metadata.get("App", "BuildID", fallback="")
    if (not re.fullmatch(r"[0-9]{14}", build) or
            metadata.get("App", "Version", fallback="") != version or
            metadata.get("Build", "BuildID", fallback="") != build or
            not (obj / "buildid.txt").is_file() or
            (obj / "buildid.txt").read_text(encoding="utf-8").strip() != build):
        raise ValueError(f"No matching {version} engine at {obj}. Run npm run build first.")
    # Gecko regenerates this source when the native library needs relinking.
    # An earlier "build faster" can change the INI files and buildid.txt
    # together, leaving them internally consistent but newer than libxul.
    native = obj / "toolkit/library/buildid.cpp"
    if native.is_file() and not re.search(
        rf'\bgToolkitBuildID\[\][^;]*=\s*"{build}"\s*;', native.read_text(encoding="utf-8")
    ):
        raise ValueError("The engine ID differs from the generated metadata. Run npm run build.")
    return build


def main():
    version = project_version()
    obj = object_directory(ROOT / "engine")
    build = ui_build_id(obj, version)
    # A faster build normally generates a new ID, but it does not relink
    # libxul. Keep the existing ID for the launcher and both INI files.
    subprocess.run(
        [shutil.which("surfer") or "surfer", "build", "--ui", *sys.argv[1:]],
        cwd=ROOT, env=dict(os.environ, MOZ_BUILD_DATE=build), check=True,
    )
    if ui_build_id(obj, version) != build:
        raise ValueError("The UI build changed the build ID. Run npm run build.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, configparser.Error, subprocess.CalledProcessError) as error:
        sys.exit(f"Umbral UI build failed: {error}")
