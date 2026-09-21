#!/usr/bin/env python3
"""Drive only a disposable task_successor_rpc_driver workspace through real UI controls."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import time

REPO = Path(__file__).resolve().parent.parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--port", required=True, type=int)
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    tasks = [Path(value) for value in json.loads((root / "tasks.json").read_text())]
    workspace = root / "scenario/ws"
    assert len(tasks) == 13 and all(task.is_relative_to(workspace) for task in tasks)
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    env = {**os.environ, "PIVAN_DEV_BRIDGE_PORT": str(args.port)}

    def bridge(*command, required=True):
        result = subprocess.run([str(REPO / "scripts/dev_bridge.sh"), *command], env=env, text=True, capture_output=True, timeout=45)
        with (root / "bridge.jsonl").open("a") as log:
            log.write(json.dumps({"command":command,"code":result.returncode,"stdout":result.stdout,"stderr":result.stderr}) + "\n")
        if required and result.returncode:
            raise RuntimeError(f"Bridge command {command[0]} failed; inspect bridge.jsonl")
        return json.loads(result.stdout) if result.stdout.startswith("{") else {}

    about = bridge("get-about-info")["result"]["about"]
    assert about["workspaceRoot"] == str(workspace) and about["buildMode"] == "development"
    assert about["piRuntime"]["system"]["path"] == str(root / "bin/pi")
    def wait(predicate, label, timeout=45):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if predicate(): return
            time.sleep(.15)
        raise RuntimeError(f"Timed out: {label}")
    def ledger():
        path = workspace / ".pivan/task-successors/ledger.json"
        return json.loads(path.read_text()) if path.exists() else {"runs":[]}
    def run(index):
        return next((item for item in ledger()["runs"] if item["binding"]["predecessor"] == str(tasks[index-1])), None)
    def state(index):
        path = tasks[index-1] / "kanban.json"
        return json.loads(path.read_text()) if path.exists() else {}
    def authorize(previous, following):
        selector = f'.kanban-card-main[title*="T{previous:04d}"]'
        bridge("wait-for-selector", selector, "15000")
        bridge("click-selector", selector)
        bridge("set-input-value", 'input[aria-label="Successor task"]', str(tasks[following-1]))
        bridge("click-selector", '.kanban-detail-section:has(input[aria-label="Successor task"]) button')
        bridge("wait-for-text", "Authorized for the next fresh Start", "5000")
    def start(index):
        bridge("click-selector", f'.kanban-card:has(.kanban-card-main[title*="T{index:04d}"]) .kanban-card-actions button:last-child')
        checked = bridge("assert-selector", '.kanban-start-stay-choice input:checked', required=False)
        if not checked.get("ok"): bridge("click-selector", '.kanban-start-stay-choice input')
        bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
    def lines(name):
        path = root / name
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    for previous, following in [(1,2),(2,3),(4,5),(6,7),(8,9),(10,11),(12,13)]: authorize(previous, following)
    bridge("click-selector", '.kanban-card-main[title*="T0002"]')
    bridge("capture-self", str(root / "screenshots/authorized.png"))
    before = bridge("get-state")["result"]
    start(1)
    wait(lambda: state(3).get("substate") == "Complete", "A→B→C chain end")
    wait(lambda: run(1)["status"] == run(2)["status"] == "started", "confirmed native outcomes")
    workers = lines("workers.jsonl")
    assert len(workers) == 3 and len({worker["session"] for worker in workers}) == 3
    assert len({worker["pid"] for worker in workers}) == 3
    after = bridge("get-state")["result"]
    for key in ("activeTabId", "cockpitVisible", "tabs"): assert after[key] == before[key], key
    bridge("assert-text", "T0002", ".kanban-detail-header")
    bridge("capture-self", str(root / "screenshots/chain-complete.png"))

    start(4)
    wait(lambda: state(4).get("substate") == "Complete", "race predecessor finalized")
    assert not run(4)["released"]
    start(5)  # Normal manual Start wins before predecessor's settlement release.
    wait(lambda: state(5).get("substate") == "Complete", "manual winner finished")
    (root / "release-race").touch()
    wait(lambda: run(4)["status"] == "rejected", "automatic race loser rejected")
    assert len([w for w in lines("workers.jsonl") if w["task"] == str(tasks[4])]) == 1

    start(6)
    wait(lambda: run(6) is not None and run(6)["status"] == "rejected", "remaining blocker rejected")
    assert "E9999/T0999" in (tasks[6] / "checklist.md").read_text()
    assert not any(w["task"] == str(tasks[6]) for w in lines("workers.jsonl"))

    start(10)
    wait(lambda: run(10) is not None and run(10)["status"] == "uncertain", "uncertain RPC startup retained")
    claim = workspace / ".pivan/kanban-start-claims" / f"{tasks[10].parent.name}--{tasks[10].name}"
    assert claim.exists()
    assert len([s for s in lines("sessions.jsonl") if tasks[10].name in s["session"]]) == 1
    assert not any(w["task"] == str(tasks[10]) for w in lines("workers.jsonl"))

    start(12)
    wait(lambda: (state(13).get("scheduler") or {}).get("runState") == "needs-operator", "saved human gates retained")
    assert all(state(13)["hitlGates"].values())
    assert "Selected HITL gates: none" not in (root / "T0013-prompt.txt").read_text()
    assert state(12)["substate"] == "Complete"

    start(8)  # Last: deliberately corrupts this disposable epic's generated index.
    wait(lambda: run(8) is not None and run(8)["status"] == "rejected", "failed finalizer tail rejected")
    assert not (Path(run(8)["channel"]) / "completion.json").exists()
    assert not any(w["task"] == str(tasks[8]) for w in lines("workers.jsonl"))
    assert any(row["task"] == "T0008" and row["command"] == "task-finalize" and row["code"] != 0 for row in lines("helpers.jsonl"))
    # More reconciliation opportunities occurred during later scenarios: uncertain startup never replayed.
    assert len([s for s in lines("sessions.jsonl") if tasks[10].name in s["session"]]) == 1
    report = {"about":about,"navigationPreserved":True,"distinctChainWorkers":3,"manualRaceWorkers":1,"savedGates":state(13)["hitlGates"],"runs":[{"predecessor":row["binding"]["predecessor"],"successor":row["binding"]["successor"],"status":row["status"],"released":row["released"]} for row in ledger()["runs"]]}
    (root / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print("PASS: actual helper/native/dispatcher chain, separate workers, chain end, manual race, blockers, partial finalization, uncertainty and retained gates. Inspect screenshots before acceptance.")


if __name__ == "__main__": main()
