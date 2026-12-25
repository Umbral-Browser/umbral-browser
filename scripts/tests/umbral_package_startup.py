# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Start the packaged browser on its native OS with a disposable profile."""
import argparse
import configparser
import os
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from umbral_version import project_version


def check_identity(directory, version, running):
    """Catch rebuilt metadata paired with an older browser or Gecko library."""
    package = configparser.ConfigParser(interpolation=None)
    package.read([directory / "application.ini", directory / "platform.ini"], encoding="utf-8-sig")
    build = package["App"]["BuildID"]
    expected = f"{version}_{build}/{build}"
    if package["App"]["Version"] != version or package["Build"]["BuildID"] != build or running != expected:
        raise ValueError(f"Started {running}, expected {expected} in the binary and both INI files")


def start(binary):
    version = project_version()
    with tempfile.TemporaryDirectory(prefix="umbral-start-") as directory:
        root = Path(directory)
        profile = root / "profile"
        profile.mkdir()
        (profile / "user.js").write_text(
            'user_pref("zen.welcome-screen.seen", true);\n'
            'user_pref("browser.shell.checkDefaultBrowser", false);\n',
            encoding="utf-8",
        )
        capture = root / "home.png"
        env = dict(os.environ, MOZ_HEADLESS="1", MOZ_CRASHREPORTER_DISABLE="1")
        for variable in ("HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "XDG_CACHE_HOME",
                         "XDG_STATE_HOME", "APPDATA", "LOCALAPPDATA"):
            dest = root / variable
            dest.mkdir()
            env[variable] = str(dest)
        subprocess.run(
            [str(binary.resolve()), "--no-remote", "--headless", "--profile", str(profile),
             "--window-size", "1280,800", "--screenshot", str(capture), "about:home"],
            cwd=root, env=env, timeout=100, check=True,
        )
        png = capture.read_bytes()
        if (len(png) < 1024 or not png.startswith(b"\x89PNG\r\n\x1a\n") or
                struct.unpack(">II", png[16:24]) != (1280, 800)):
            raise ValueError("The browser did not produce the expected Home screenshot")
        ini = configparser.ConfigParser(interpolation=None)
        ini.read(profile / "compatibility.ini", encoding="utf-8-sig")
        running = ini["Compatibility"]["LastVersion"]
        check_identity(binary.resolve().parent, version, running)
        print(f"PASS: {running}, Home PNG {len(png)} bytes, disposable profile")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary", type=Path)
    start(parser.parse_args().binary)
