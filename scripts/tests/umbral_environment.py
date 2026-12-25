# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""One disposable browser home for all launches in a test process."""
import json
import os
import shutil
import tempfile
from pathlib import Path

_home = tempfile.TemporaryDirectory(prefix="umbral-test-home-")


FIXTURE_FILE = "umbral-benchmark-fixture.json"


def copy_benchmark_fixture(source, destination):
    """Reuse only an isolated and previously verified test profile."""
    marker = json.loads((Path(source) / FIXTURE_FILE).read_text())
    if (marker.get("stable") is not True or marker.get("ai") is not False or
            marker.get("etp") != "strict" or marker.get("fpp") is not True or
            marker.get("networkBlocking") is not True):
        raise ValueError("Use a settled test fixture with working protection and the assistant disabled")
    shutil.copytree(source, destination, dirs_exist_ok=True, ignore=shutil.ignore_patterns(
        "lock", ".parentlock", "MarionetteActivePort", FIXTURE_FILE))
    return marker


def test_environment():
    env = os.environ.copy()
    # Keep the display socket, but isolate the profile registry, caches,
    # settings, crash state and test registrations from the desktop user.
    for name in ("HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME",
                 "APPDATA", "LOCALAPPDATA"):
        path = Path(_home.name) / name
        path.mkdir(mode=0o700, exist_ok=True)
        env[name] = str(path)
    env.update(MOZ_REMOTE_ALLOW_SYSTEM_ACCESS="1", MOZ_CRASHREPORTER_DISABLE="1")
    return env
