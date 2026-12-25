# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.


"""Count Glean submissions on loopback with default settings and a reused profile.

Use the engine's test receiver override. Never record request bodies, identifiers
or headers. The final positive control uses a synthetic data deletion request.
This test covers Glean, not other browser or extension traffic.
"""
import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

from umbral_fixture import BIN, ROOT, close, launch, profile

REPORTING = [
    "datareporting.policy.dataSubmissionEnabled",
    "datareporting.healthreport.uploadEnabled",
    "datareporting.usage.uploadEnabled",
    "toolkit.telemetry.enabled",
    "toolkit.telemetry.unified",
]


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        self.server.requests.append("GET")
        self.send_error(404)

    def do_POST(self):
        path = self.path.split("?", 1)[0].split("/")
        known = ("usage-reporting", "usage-deletion-request")
        kind = path[3] if len(path) > 3 and path[1] == "submit" and path[3] in known else "other"
        self.server.requests.append(kind)
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self.send_response(self.server.response)
        self.end_headers()


def queue_usage_reports():
    # Earlier versions can leave a usage ping on disk after an offline exit.
    # Glean can start uploading these before desktop reporting has initialized.
    directory = profile / "datareporting/glean/pending_pings"
    directory.mkdir(parents=True, exist_ok=True)
    queued = []
    for metadata in ("", json.dumps({"ping_name": "usage-reporting"})):
        item = directory / str(uuid4())
        item.write_bytes(f"/submit/firefox-desktop/usage-reporting/1/{item.name}\n{{}}\n{metadata}".encode())
        queued.append(item)
    return queued


def exercise_guard(driver, server):
    # Model the race deterministically. Submit at the Glean layer as if an old
    # ping was already enabled before startup finished. The native uploader
    # must consult the locked pref, while still allowing an explicit deletion.
    submitted = driver.execute_script("""
        const prefs = Services.prefs;
        if (prefs.getIntPref("telemetry.fog.test.localhost_port") !== arguments[0] ||
            !prefs.prefIsLocked("datareporting.usage.uploadEnabled") ||
            prefs.getBoolPref("datareporting.usage.uploadEnabled")) {
          throw new Error("Missing test receiver or privacy lock");
        }
        const { usageReporting, usageDeletionRequest } = window.GleanPings;
        const submitted = [];
        usageReporting.testBeforeNextSubmit(() => submitted.push("usage"));
        usageDeletionRequest.testBeforeNextSubmit(() => submitted.push("deletion"));
        try {
          usageReporting.setEnabled(true);
          usageReporting.submit("active");
          usageDeletionRequest.submit("set_upload_enabled");
        } finally {
          usageReporting.setEnabled(false);
        }
        return submitted;
    """, [server.server_port])
    assert submitted == ["usage", "deletion"], submitted
    deadline = time.monotonic() + 15
    while "usage-deletion-request" not in server.requests and time.monotonic() < deadline:
        time.sleep(0.1)


def run_once(server, binary, mode):
    start = len(server.requests)
    proc, driver = launch(binary=binary)
    try:
        driver.set_context("chrome")
        port, settings, version, build = driver.execute_script("""
            const prefs = Services.prefs;
            return [prefs.getIntPref("telemetry.fog.test.localhost_port"),
              arguments[0].map(name => [prefs.getBoolPref(name), prefs.prefIsLocked(name)]),
              Services.appinfo.version, Services.appinfo.appBuildID];
        """, [REPORTING])
        assert port == server.server_port, "Glean receiver override is missing"
        if mode == "native-guard":
            exercise_guard(driver, server)
        elif mode == "legacy":
            deadline = time.monotonic() + 15
            while not server.requests and time.monotonic() < deadline:
                time.sleep(0.1)
        time.sleep(2.5)
    finally:
        close(proc, driver)
    result = {
        "case": mode,
        "version": version,
        "build": build,
        "unexpectedPrefs": [name for name, state in zip(REPORTING, settings) if state != [False, True]],
        "requests": server.requests[start:],
    }
    print(json.dumps(result), flush=True)
    return result


def check_current(server, mode):
    result = run_once(server, BIN, mode)
    assert result["version"] == json.loads((ROOT / "package.json").read_text())["version"], result
    expected = ["usage-deletion-request"] if mode == "native-guard" else []
    assert not result["unexpectedPrefs"] and result["requests"] == expected, result


def check_defaults(server):
    for mode in ("first", "restart", "existing-setting", "pending-usage"):
        queued = queue_usage_reports() if mode == "pending-usage" else []
        if mode == "existing-setting":
            # A user value carried over from a build that had a separate opt-in.
            with (profile / "user.js").open("a", encoding="utf-8") as out:
                out.write('user_pref("datareporting.usage.uploadEnabled", true);\n')
        check_current(server, mode)
        assert not any(item.exists() for item in queued), "Old reports remained in the upload queue"
    assert not server.requests
    print("PASS Glean receiver empty on four launches, including queued usage reports, five settings locked off")
    check_current(server, "native-guard")
    assert server.requests == ["usage-deletion-request"], server.requests
    print("PASS native guard discarded usage and preserved a synthetic deletion request on loopback")


def check_upgrade(server, old_binary):
    # A real offline profile can contain both a pending report and the old
    # reporting state. Always generate it here with a loopback-only receiver.
    server.response = 503
    old = run_once(server, old_binary, "legacy")
    assert set(old["requests"]) == {"usage-reporting"}, "Use an older build with usage reporting enabled"
    directory = profile / "datareporting/glean/pending_pings"
    queued = []
    for item in directory.glob("*"):
        if item.is_file():
            with item.open("rb") as stream:
                if stream.readline(512).split(b"/")[3:4] == [b"usage-reporting"]:
                    queued.append(item)
    assert queued, "The old version did not leave a pending report"
    print(f"Legacy usage reports queued after HTTP 503: {len(queued)}", flush=True)
    server.response = 200
    count = len(server.requests)
    for mode in ("upgrade", "restart"):
        check_current(server, mode)
        assert not any(item.exists() for item in queued), "Old reports remained in the upload queue"
    assert len(server.requests) == count
    print("PASS Glean receiver empty across upgrade and restart with a real queued usage report")


def main():
    with ThreadingHTTPServer(("127.0.0.1", 0), Receiver) as server:
        server.requests = []
        server.response = 200
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            with (profile / "user.js").open("a", encoding="utf-8") as out:
                out.write(f'user_pref("telemetry.fog.test.localhost_port", {server.server_port});\n')
            if os.environ.get("UMBRAL_OLD_BINARY"):
                check_upgrade(server, Path(os.environ["UMBRAL_OLD_BINARY"]))
            else:
                check_defaults(server)
        finally:
            server.shutdown()
            worker.join()


if __name__ == "__main__":
    main()
