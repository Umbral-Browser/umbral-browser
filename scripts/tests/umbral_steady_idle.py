# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

"""Build a benchmark fixture only after three settled samples and a blocking check."""
import argparse
import json
import shutil
from pathlib import Path

from umbral_blocking import HOST, addon, control_server, extension_errors, visit
from umbral_environment import FIXTURE_FILE, copy_benchmark_fixture
from umbral_fixture import close, launch, profile
from umbral_idle_diagnosis import measure


def run(url, fresh, settle=True, minimum=3):
    proc, driver = launch()
    try:
        driver.set_context("content")
        driver.navigate("about:home")
        driver.set_context("chrome")
        metadata = driver.execute_script("""
          return { version: Services.appinfo.version, buildID: Services.appinfo.appBuildID,
            etp: Services.prefs.getStringPref("browser.contentblocking.category"),
            ai: Services.prefs.getBoolPref("umbral.ai.enabled", false),
            usageReporting: Services.prefs.getBoolPref("datareporting.usage.uploadEnabled", false),
            fpp: Services.prefs.getBoolPref("privacy.fingerprintingProtection") };
        """)
        assert not metadata["usageReporting"], metadata
        assert metadata["etp"] == "strict" and not metadata["ai"] and metadata["fpp"], metadata
        stable = 0
        prefix = "uninterrupted-fresh-" if fresh else "uninterrupted-warm-"
        for i in range(24 if settle else 3):
            sample = measure(driver, prefix + str(i))
            stable = stable + 1 if sample["cpuPercent"] < 2 else 0
            if stable >= 3 and i + 1 >= minimum:
                break
        check = {**addon(driver), **visit(driver, url), "errors": extension_errors(driver)}
        print(json.dumps({"phase": prefix + "control", "metadata": metadata, "uBlock": check}), flush=True)
        assert check["blocked"] and not check["errors"], check
        driver.set_context("content")
        driver.navigate("about:home")
        return dict(metadata, stable=stable >= 3, networkBlocking=True, extensionVersion=check["version"])
    finally:
        close(proc, driver)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--template", type=Path, help="New directory for a verified copy")
    parser.add_argument("--from-template", type=Path, help="Settle a copied fixture after extension updates")
    parser.add_argument("--minimum-samples", type=int, default=3, metavar="N",
                        help="Measure at least N ten-second intervals before saving the fixture (3 to 24)")
    args = parser.parse_args()
    if not 3 <= args.minimum_samples <= 24:
        parser.error("--minimum-samples requires a value from 3 to 24")
    if args.from_template:
        copy_benchmark_fixture(args.from_template, profile)
    with (profile / "user.js").open("a") as out:
        out.write('user_pref("datareporting.usage.uploadEnabled", false);\n')
        out.write(f'user_pref("network.dns.localDomains","{HOST}");\n')
    with control_server() as url:
        metadata = run(url, not args.from_template, minimum=args.minimum_samples)
        if args.template:
            if not metadata["stable"]:
                raise RuntimeError("CPU did not settle. No template was created.")
            shutil.copytree(profile, args.template,
                            ignore=shutil.ignore_patterns("lock", ".parentlock", "MarionetteActivePort"))
            (args.template / FIXTURE_FILE).write_text(json.dumps(metadata))
            print(json.dumps({"template": str(args.template), "metadata": metadata}), flush=True)
        if not args.from_template:
            run(url, False, settle=False)


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(profile, ignore_errors=True)
