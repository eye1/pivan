#!/usr/bin/env python3
"""Real app/script/watcher evidence smoke with ordinary transport replacement."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time

REPO = Path(__file__).resolve().parents[1]


def wait_for_passed_evidence(bridge, context):
    # Watcher projection may show the final report before the subsequent smoke
    # observation. The generic summary prefix is not a readiness boundary.
    bridge("wait-for-text", "smoke: passed (helper-execution)", 10000, context)
    bridge("assert-text", "final-validation: passed (worker-report)", context)
    bridge("assert-text", "smoke: passed (helper-execution)", context)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch", type=Path, required=True)
    parser.add_argument("--instance", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--bridge-port", type=int, required=True)
    args = parser.parse_args()
    scratch = args.scratch.resolve(strict=True)
    if not args.instance.isalnum():
        parser.error("Fresh alphanumeric instance required")
    fixture, run = scratch / (args.instance + "fixture"), scratch / args.instance
    log = scratch / (args.instance + "-controller.log")
    if fixture.exists() or run.exists() or log.exists():
        parser.error("Retain old artifacts and select a fresh instance")
    environment = dict(os.environ, PIVAN_DEV_BRIDGE_PORT=str(args.bridge_port))
    for key in ("BASH_ENV", "ENV"):
        environment.pop(key, None)

    def execute(argv, timeout=30):
        result = subprocess.run(argv, cwd=REPO, env=environment, capture_output=True, text=True, timeout=timeout)
        with log.open("a") as stream:
            stream.write(json.dumps(argv) + "\n" + result.stdout + result.stderr + "\n")
        if result.returncode:
            raise RuntimeError(f"Command exit {result.returncode}: {argv[0]}; see {log}")
        return result.stdout

    def bridge(command, *values):
        result = json.loads(execute([str(REPO / "scripts/dev_bridge.sh"), command, *map(str, values)]))
        if not result.get("ok"):
            raise RuntimeError(f"Bridge {command} failed; see {log}")
        return result

    def stage(expected):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if (fixture / "errors.jsonl").exists():
                raise RuntimeError(f"Fixture error: {fixture / 'errors.jsonl'}")
            path = fixture / "stage.json"
            if path.exists() and json.loads(path.read_text())["stage"] == expected:
                return
            time.sleep(.1)
        raise RuntimeError(f"Stage {expected} not reached in 20s")

    result = {"fixture": str(fixture), "runDir": str(run), "log": str(log), "provider": "raw Pi fixture only"}
    try:
        execute([sys.executable, str(REPO / "tools/pivan-harness/tests/fixtures/task_evidence_rpc_driver.py"), "--prepare", str(fixture), "--durable-evidence"], 60)
        execute([str(REPO / "scripts/launch_dev_smoke.sh"), "start", "--scratch", str(scratch), "--workspace", str(fixture / "workspace"), "--instance", args.instance,
                 "--port", str(args.port), "--hmr-port", str(args.port + 1), "--bridge-port", str(args.bridge_port), "--timeout", "180", "--rpc-fixture", "task-evidence", "--source-harness"], 240)
        bridge("wait-for-selector", '.kanban-card button[title^="Start one AI"]', 10000)
        bridge("click-selector", '.kanban-card button[title^="Start one AI"]')
        bridge("wait-for-selector", '[aria-label="Kanban start task confirmation"]', 5000)
        bridge("click-selector", '[aria-label="Kanban start task confirmation"] button.active-toggle')
        stage("evidence-passed")
        bridge("dispatch", json.dumps({"type": "uiPrefs/cockpitRailPanelSet", "payload": "details"}))
        context = '[aria-label="Conditional and other-action restrictions"]'
        shots = run / "tmp/screenshots"
        wait_for_passed_evidence(bridge, context)
        bridge("capture-self", shots / "evidence-passed.png", context)
        (fixture / "release-evidence-passed").touch()
        stage("evidence-failed")
        bridge("wait-for-text", "smoke: failed", 10000, context)
        bridge("assert-text", "final-validation: passed", context)
        bridge("capture-self", shots / "evidence-smoke-failed.png", context)
        (fixture / "release-evidence-failed").touch()
        bridge("wait-for-text", "Not connected in this app", 15000, ".kanban-detail-status-grid")
        # The board resolves preserved session paths; Cockpit intentionally does not.
        # Use the real user navigation and detail gestures before ordinary Resume.
        bridge("click-selector", 'button[aria-label="Open Kanban board"]')
        bridge("wait-for-selector", ".kanban-card-main", 10000)
        bridge("click-selector", ".kanban-card-main")
        bridge("wait-for-selector", '[aria-label="Resume task run"]', 10000)
        bridge("assert-text", "Resume task run", '[aria-label="Resume task run"]')
        bridge("click-selector", '[aria-label="Resume task run"]')
        stage("evidence-resumed")
        bridge("dispatch", json.dumps({"type": "uiPrefs/cockpitRailPanelSet", "payload": "details"}))
        wait_for_passed_evidence(bridge, context)
        bridge("wait-for-text", "Connected", 10000, ".kanban-detail-status-grid")
        bridge("assert-text", "Connected", ".kanban-detail-status-grid")
        bridge("capture-self", shots / "evidence-resumed.png", context)
        bridge("capture-self", shots / "evidence-resumed-worker.png", ".kanban-detail-status-grid")
        (fixture / "release-evidence-resumed").touch()
        stage("evidence-closed")
        delivery = json.loads((fixture / "source-delivery-complete.json").read_text())
        assert delivery["nativeResume"] and delivery["failedCheckRetained"]
        assert delivery["closure"] == "closed" and delivery["cleanupReplay"] == "byte-identical"
        assert delivery["omittedPrRefused"] and delivery["completePrSet"] == [7, 8]
        assert delivery["enrolledDryRun"] == "byte-identical"
        bridge("wait-for-text", "Complete", 10000, ".task-cockpit-surface")
        disclosure = '.task-cockpit-surface details[aria-label="Lane explanation"]'
        bridge("click-selector", disclosure + " summary")
        bridge("wait-for-selector", disclosure + "[open]", 5000)
        bridge("wait-for-text", "Historical local evidence", 10000, ".task-cockpit-surface")
        bridge("capture-self", shots / "resumed-source-closed.png", ".task-cockpit-surface")
        (fixture / "release-evidence-closed").touch()
        deadline = time.monotonic() + 10
        while not (fixture / "evidence-resume-complete.json").exists() and time.monotonic() < deadline:
            time.sleep(.1)
        proof = json.loads((fixture / "evidence-resume-complete.json").read_text())
        if len((fixture / "workers.jsonl").read_text().splitlines()) != 2:
            raise RuntimeError("Expected exactly initial plus ordinary replacement worker")
        receipt = json.loads((run / "receipt.json").read_text())
        selection = receipt["harness"]
        marker = json.loads(Path(selection["invocationMarker"]).read_text())
        if Path(selection["checkout"]).resolve() != REPO or marker.get("kind") != "app" or marker.get("parentPid") != receipt["appPid"]:
            raise RuntimeError("Missing actual native-app correlated source-helper dispatch")
        (run / "evidence-source-dispatch.json").write_text(json.dumps(marker))
        fresh = json.loads((fixture / "app-created-default.json").read_text())
        if fresh["schemaVersion"] != 3 or fresh["localValidation"] != {"version": 2, "legacyFailure": None, "requirements": [], "observations": []} or not fresh["phaseDeclaredAt"]:
            raise RuntimeError("Actual fresh Start did not initialize coordinated v3/journal2")
        result.update(result="passed", screenshots=str(shots), workerCount=2, proof=proof, delivery=delivery,
                      freshDefault="actual app Start from absent metadata: v3/journal2, no fixture adoption",
                      reportCapability="Helper children have no notification channel; native Start/Resume remains real")
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        result.update(result="failed", error=str(error))
        if (run / "receipt.json").exists():
            try:
                (run / "failure-state.json").write_text(json.dumps(bridge("get-state"), indent=2))
                bridge("capture-self", run / "tmp/screenshots/failure.png")
            except (OSError, RuntimeError, subprocess.SubprocessError) as diagnostic_error:
                result["diagnosticError"] = str(diagnostic_error)
    finally:
        if (run / "receipt.json").exists():
            try:
                execute([str(REPO / "scripts/launch_dev_smoke.sh"), "stop", "--run-dir", str(run)], 30)
                result["cleanup"] = "owned group stopped"
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                result.update(result="failed", cleanup=str(error))
        (scratch / (args.instance + "-result.json")).write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result))
    return 0 if result["result"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
