#!/usr/bin/env python3
"""Exercise v3 durable close and approved successor via real isolated-app Start controls."""
import argparse
from functools import partial
import json
import os
from pathlib import Path
import re
import subprocess
import time

REPO = Path(__file__).resolve().parent.parent


def run_bridge(root, env, *command, required=True):
    # An unacknowledged observation may be repeated, never an action or a
    # returned assertion failure. Preserve both responses for diagnosis.
    observations = {"get-about-info", "wait-for-selector", "assert-selector"}
    for attempt in range(2):
        result = subprocess.run([str(REPO / "scripts/dev_bridge.sh"), *command], env=env,
                                text=True, capture_output=True, timeout=45)
        with (root / "bridge.jsonl").open("a") as stream:
            stream.write(json.dumps({"command": command, "code": result.returncode,
                                     "stdout": result.stdout, "stderr": result.stderr,
                                     "attempt": attempt + 1}) + "\n")
        payload = json.loads(result.stdout)
        unacknowledged = (
            payload.get("ok") is False and "result" not in payload
            and isinstance(payload.get("error"), str)
            and re.fullmatch(r"command \S+ timed out after \d+ms", payload["error"])
        )
        if result.returncode and unacknowledged and command[0] in observations and attempt == 0:
            continue
        if result.returncode and (required or not isinstance(payload.get("result"), dict)):
            raise RuntimeError(f"Bridge {command[0]} failed; inspect fixture bridge.jsonl")
        return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    workspace = root / "scenario/ws"
    assert (root / "completion-smoke").is_file()
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    tasks = [Path(p) for p in json.loads((root / "tasks.json").read_text())]
    assert all(p.is_relative_to(workspace) for p in tasks)
    env = {**os.environ, "PIVAN_DEV_BRIDGE_PORT": str(args.port)}

    bridge = partial(run_bridge, root, env)

    def rows(name):
        path = root / name
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def wait(predicate, label):
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            assert not rows("fixture-errors.jsonl"), "Inspect fixture-errors.jsonl"
            if predicate():
                return
            time.sleep(.2)
        raise RuntimeError(f"Timed out: {label}")

    about = bridge("get-about-info")["result"]["about"]
    assert about["workspaceRoot"] == str(workspace) and about["buildMode"] == "development"
    assert about["piRuntime"]["system"]["path"] == str(root / "bin/pi")

    def start(index):
        selector = f'.kanban-card:has(.kanban-card-main[title*="T{index:04d}"]) .kanban-card-actions button:last-child'
        bridge("wait-for-selector", selector, "10000")
        bridge("click-selector", selector)
        bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
        if not bridge("assert-selector", '.kanban-start-stay-choice input:checked', required=False).get("ok"):
            bridge("click-selector", '.kanban-start-stay-choice input')
        bridge("click-selector", '.kanban-start-dialog button[type="submit"]')

    ledger_path = workspace / ".pivan/task-successors/ledger.json"
    def runs():
        return json.loads(ledger_path.read_text())["runs"] if ledger_path.exists() else []

    start(1)
    wait(lambda: len(runs()) == 1 and runs()[0]["status"] == "started", "native single successor startup")
    wait(lambda: json.loads((tasks[1] / "kanban.json").read_text())["substate"] == "Complete", "successor completion")
    start(3)
    wait(lambda: any(row["retry"] == "protected-refusal" for row in rows("completion-evidence.jsonl")), "protected acknowledgment refusal")
    workers = rows("workers.jsonl")
    assert [sum(row["task"] == str(task) for row in workers) for task in tasks[:3]] == [1, 1, 1]
    assert len(workers) == 3
    assert len(runs()) == 1 and runs()[0]["status"] == "started"
    evidence = rows("completion-evidence.jsonl")
    assert len(evidence) == 2 and all(row["metadataBytes"] > 16384 and row["taskBytesUnchanged"] for row in evidence)
    assert evidence[0]["retry"] == "published-idempotently-awaiting-native-settlement"
    shots = root / "tmp/screenshots"
    shots.mkdir(parents=True, exist_ok=True)
    bridge("wait-for-text", "3 done", "10000", "#root")
    bridge("capture-self", str(shots / "completion-board.png"))
    bridge("click-selector", 'button[aria-label="AI Sessions (⌘4)"]')
    session = '.pi-session-tab-button[title*="T0001"]'
    bridge("wait-for-selector", session, "10000")
    bridge("click-selector", session)
    bridge("wait-for-selector", ".task-cockpit-surface", "10000")
    bridge("dispatch", json.dumps({"type": "uiPrefs/cockpitRailPanelSet", "payload": "details"}))
    bridge("wait-for-selector", ".kanban-detail-status-grid", "10000")
    # Self-DOM capture cannot faithfully render a closed disclosure's hidden
    # descendants. Open the real disclosure and verify layout before capture.
    disclosure = '.task-cockpit-surface details[aria-label="Lane explanation"]'
    bridge("click-selector", disclosure + " > summary")
    bridge("assert-selector", disclosure + "[open]")
    bridge("capture-self", str(shots / "completion-cockpit.png"))
    assert all(json.loads((task / "kanban.json").read_text())["schemaVersion"] == 3 for task in tasks[:3])
    source_evidence = rows("source-integration-evidence.jsonl")
    assert len(source_evidence) == 2 and source_evidence[0]["focusedFailureRetained"]
    assert source_evidence[1]["postCleanupClose"] == "read-only-closed" and source_evidence[1]["sourceAliasRemoved"]
    summary = {"result": "passed", "taskProfile": 3, "nativeSuccessorConsumptions": 1, "workers": 3,
               "publicSourceRepairSquashCleanup": True,
               "largeMetadata": True, "postClosePending": True, "idempotentRetry": True,
               "protectedRefusal": True, "screenshots": [str(shots / "completion-cockpit.png"), str(shots / "completion-board.png")]}
    (root / "smoke-result.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
