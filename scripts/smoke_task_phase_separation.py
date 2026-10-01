#!/usr/bin/env python3
"""Disposable real app/helper/watcher smoke; substitute only raw Pi transport."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time

REPO = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scratch", type=Path, required=True)
    parser.add_argument("--instance", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--bridge-port", type=int, required=True)
    args = parser.parse_args()
    scratch = args.scratch.resolve(strict=True)
    if not args.instance.isalnum():
        parser.error("instance must be a fresh alphanumeric scratch child")
    fixture = scratch / (args.instance + "fixture")
    run = scratch / args.instance
    log = scratch / (args.instance + "-controller.log")
    if fixture.exists() or run.exists() or log.exists():
        parser.error("Refusing existing smoke artifacts; use a fresh instance and retain previous evidence")
    environment = dict(os.environ, PIVAN_DEV_BRIDGE_PORT=str(args.bridge_port))
    environment.pop("BASH_ENV", None)
    environment.pop("ENV", None)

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
                raise RuntimeError(f"Fixture error retained at {fixture / 'errors.jsonl'}")
            path = fixture / "stage.json"
            if path.exists() and json.loads(path.read_text()).get("stage") == expected:
                return
            time.sleep(.1)
        raise RuntimeError(f"Fixture stage {expected} not reached within 20s")

    launched = False
    result = {"fixture": str(fixture), "runDir": str(run), "log": str(log)}
    try:
        execute([sys.executable, str(REPO / "tools/pivan-harness/tests/fixtures/task_evidence_rpc_driver.py"),
                 "--prepare", str(fixture), "--explicit-phase"], timeout=60)
        execute([str(REPO / "scripts/launch_dev_smoke.sh"), "start", "--scratch", str(scratch),
                 "--workspace", str(fixture / "workspace"), "--instance", args.instance,
                 "--port", str(args.port), "--hmr-port", str(args.port + 1), "--bridge-port", str(args.bridge_port),
                 "--timeout", "180", "--rpc-fixture", "task-evidence", "--source-harness"], timeout=240)
        launched = True
        about = bridge("get-about-info")
        (run / "phase-about.json").write_text(json.dumps(about, indent=2))
        bridge("wait-for-selector", '.kanban-card button[title^="Start one AI"]', 10000)
        bridge("click-selector", '.kanban-card button[title^="Start one AI"]')
        bridge("wait-for-selector", '[aria-label="Kanban start task confirmation"]', 5000)
        bridge("click-selector", '[aria-label="Kanban start task confirmation"] button.active-toggle')
        stage("phase-working")
        bridge("dispatch", json.dumps({"type": "uiPrefs/cockpitRailPanelSet", "payload": "details"}))
        grid = ".kanban-detail-status-grid"
        bridge("wait-for-text", "Working", 5000, grid)
        bridge("assert-text", "QA", grid)
        bridge("assert-text", "Connected", grid)
        shots = run / "tmp/screenshots"
        bridge("capture-self", shots / "phase-working.png", grid)
        (fixture / "release-phase-working").touch()
        stage("phase-blocked")
        bridge("wait-for-text", "Blocked", 5000, grid)
        bridge("assert-text", "QA", grid)
        bridge("assert-text", "Connected", grid)
        bridge("assert-text", "running", grid)
        bridge("capture-self", shots / "phase-blocked.png", grid)
        (fixture / "release-phase-blocked").touch()
        stage("phase-return")
        bridge("wait-for-text", "Working", 5000, grid)
        bridge("assert-text", "QA", grid)
        (fixture / "release-phase-return").touch()
        bridge("wait-for-text", "Not connected in this app", 15000, grid)
        bridge("assert-text", "QA", grid)
        bridge("capture-self", shots / "phase-disconnected.png", grid)
        # The real user board gesture, not a fabricated watcher/navigation event.
        bridge("click-selector", 'button[aria-label="Open Kanban board"]')
        bridge("wait-for-selector", ".kanban-card", 5000)
        bridge("capture-self", shots / "phase-board.png")
        complete = json.loads((fixture / "phase-separation-complete.json").read_text())
        workers = (fixture / "workers.jsonl").read_text().splitlines()
        if len(workers) != 1:
            raise RuntimeError("Smoke must have exactly one provider-free worker")
        metadata = json.loads((Path((fixture / "task-path").read_text()) / "kanban.json").read_text())
        if metadata["currentLane"] != "QA" or metadata["schemaVersion"] != 3:
            raise RuntimeError("Native settlement changed explicit saved phase/profile")
        receipt = json.loads((run / "receipt.json").read_text())
        selection = receipt.get("harness")
        if not selection or Path(selection["checkout"]).resolve() != REPO:
            raise RuntimeError("Source harness selection receipt missing/foreign")
        marker = Path(selection["invocationMarker"])
        dispatch = json.loads(marker.read_text())
        if dispatch.get("kind") != "app" or dispatch.get("parentPid") != receipt["appPid"]:
            raise RuntimeError("Source dispatch marker is not correlated with the actual native app")
        (run / "phase-source-dispatch.json").write_bytes(marker.read_bytes())
        result.update(result="passed", screenshots=str(shots), provider="raw Pi fixture only", workerCount=1,
                      proof=complete, savedPhase=metadata["currentLane"])
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        result.update(result="failed", error=str(error))
    finally:
        # Startup failures may still own a supervisor; the approved stop helper
        # owns cleanup decisions, never stored PID guesses or broad process kills.
        if launched or (run / "receipt.json").exists():
            try:
                execute([str(REPO / "scripts/launch_dev_smoke.sh"), "stop", "--run-dir", str(run)], timeout=30)
                result["cleanup"] = "owned process group stopped"
            except (OSError, RuntimeError, subprocess.SubprocessError) as error:
                result.update(result="failed", cleanup=str(error))
        (scratch / (args.instance + "-result.json")).write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result))
    return 0 if result["result"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
