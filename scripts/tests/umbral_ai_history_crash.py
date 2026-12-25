"""Kill an isolated xpcshell while its history temporary file is being written."""
import json
import os
import signal
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BIN = ROOT / "engine/obj-x86_64-pc-linux-gnu/dist/bin"
original = {"version": 1, "conversations": [{"id": "committed", "updated": 1, "revision": 0, "messages": []}]}
with tempfile.TemporaryDirectory(prefix="umbral-history-", dir="/tmp") as name:
    root = Path(name)
    for subdir in ("config", "cache", "data", "state"):
        (root / subdir).mkdir()
    target = root / "history.json"
    temporary = root / "history.tmp"
    target.write_text(json.dumps(original))
    env = os.environ.copy()
    env.update({
        "UMBRAL_SRC_DIR": str(ROOT / "src/zen/common/modules"),
        "UMBRAL_HISTORY_TEST_DIR": str(root),
        "LD_LIBRARY_PATH": str(BIN),
        "XDG_CONFIG_HOME": str(root / "config"),
        "XDG_CACHE_HOME": str(root / "cache"),
        "XDG_DATA_HOME": str(root / "data"),
        "XDG_STATE_HOME": str(root / "state"),
    })
    proc = subprocess.Popen([str(BIN / "xpcshell"), "-f", str(ROOT / "scripts/tests/umbral_ai_history_crash_writer.js")], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    deadline = time.monotonic() + 30
    observed = False
    try:
        while time.monotonic() < deadline and proc.poll() is None:
            if temporary.exists() and temporary.stat().st_size:
                os.kill(proc.pid, signal.SIGSTOP)
                if temporary.exists():
                    observed = True
                break
            time.sleep(0.0005)
    except ProcessLookupError:
        pass
    finally:
        if proc.poll() is None:
            proc.kill()
        stdout, stderr = proc.communicate(timeout=10)
    if not observed or not temporary.exists():
        raise RuntimeError(f"Did not intercept an active temporary write: {stdout!r} {stderr!r}")
    if json.loads(target.read_text()) != original:
        raise AssertionError("Interrupted write changed the committed history")
    print("PASS: killed xpcshell during temporary write; committed history remained intact")
