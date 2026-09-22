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
    parser.add_argument("--chains", action="store_true", help="Exercise task_chain_fixture declarations and shared starts")
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    tasks = [Path(value) for value in json.loads((root / "tasks.json").read_text())]
    workspace = root / "scenario/ws"
    assert len(tasks) == (23 if args.chains else 13) and all(task.is_relative_to(workspace) for task in tasks)
    assert (workspace / "AGENTS.md").read_text().startswith("# Disposable task-created smoke")
    env = {**os.environ, "PIVAN_DEV_BRIDGE_PORT": str(args.port)}

    def bridge(*command, required=True, retry=True, idempotent=False):
        result = subprocess.run([str(REPO / "scripts/dev_bridge.sh"), *command], env=env, text=True, capture_output=True, timeout=45)
        with (root / "bridge.jsonl").open("a") as log:
            log.write(json.dumps({"command":command,"code":result.returncode,"stdout":result.stdout,"stderr":result.stderr}) + "\n")
        if result.returncode and retry and (idempotent or command[0] in {"get-state", "get-about-info", "wait-for-selector", "wait-for-text", "set-input-value"}):
            # Only observations, assignments and explicit dialog-open gestures retry.
            # Start/session submission and consent remain non-repeatable here.
            return bridge(*command, required=required, retry=False, idempotent=idempotent)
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
    def seed_legacy_history():
        # Historical v1 consent is still supported, but no UI creates it anymore.
        # Seed only this disposable fixture, before any task is started.
        path = workspace / ".pivan/task-successors/ledger.json"
        assert not path.exists(), "Refuse to overwrite retained successor evidence"
        def identity(task):
            stat = task.stat()
            return f"{stat.st_dev}:{stat.st_ino}"
        edges = []
        for previous, following in [(1,2),(2,3),(4,5),(6,7),(8,9),(10,11),(12,13)]:
            predecessor, successor = tasks[previous-1], tasks[following-1]
            edges.append({"predecessor":str(predecessor), "successor":str(successor),
                          "revision":f"fixture-legacy-{previous}", "enabled":True,
                          "predecessorIdentity":identity(predecessor),
                          "successorIdentity":identity(successor)})
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({"edges":edges, "runs":[]}))
    def start(index, task_only=False):
        bridge("click-selector", f'.kanban-card:has(.kanban-card-main[title*="T{index:04d}"]) .kanban-card-actions button:last-child', idempotent=True)
        if task_only:
            bridge("click-selector", 'input[name="chain-start"]', "1")
        bridge("wait-for-selector", '.kanban-start-dialog button[type="submit"]:not(:disabled)', "10000")
        if args.chains and index in (1, 14):
            bridge("capture-self", str(root / f"screenshots/start-{index}.png"))
        checked = bridge("assert-selector", '.kanban-start-stay-choice input:checked', required=False)
        if not checked.get("ok"): bridge("click-selector", '.kanban-start-stay-choice input')
        bridge("click-selector", '.kanban-start-dialog button[type="submit"]')
    def lines(name):
        path = root / name
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    if not args.chains:
        seed_legacy_history()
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
    assert run(4) is None if args.chains else not run(4)["released"]
    start(5)  # Normal manual Start wins before predecessor's settlement release.
    wait(lambda: state(5).get("substate") == "Complete", "manual winner finished")
    (root / "release-race").touch()
    wait(lambda: run(4) is not None and run(4)["status"] == "rejected", "automatic race loser rejected")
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

    if args.chains:
        start(14, task_only=True)
        wait(lambda: state(14).get("substate") == "Complete", "task-only finish")
        assert run(14) is None and not any(w["task"] == str(tasks[14]) for w in lines("workers.jsonl"))

        def tell(index, text):
            session_id = state(index)["scheduler"]["piSession"].split()[0]
            channels = root / "home/Library/Application Support/com.pivan.app/task-start-channels"
            channel = next(path for path in channels.iterdir() if json.loads((path / "start-context.json").read_text())["rpcSessionId"] == session_id)
            before = set(channel.glob("operator-*.json"))
            command = json.dumps({"type": "send-pi-input", "sessionId": session_id, "text": text})
            result = bridge("raw", command, required=False)
            if not result.get("ok"):
                # A replaced dev-only listener can drop delivery. Never resend an
                # operator gesture which crossed native ingress, even if its ack was lost.
                bridge("get-state")
                if not (set(channel.glob("operator-*.json")) - before):
                    bridge("raw", command)
            wait(lambda: bool(set(channel.glob("operator-*.json")) - before), "native operator ingress")

        def instruction(index, text):
            before_count = len([row for row in lines("helpers.jsonl") if row["command"] == "task-start"])
            tell(index, text)
            wait(lambda: len([row for row in lines("helpers.jsonl") if row["command"] == "task-start"]) > before_count, "operator-approved change")

        def edge(index):
            return next((e for e in ledger()["edges"] if e["predecessor"] == str(tasks[index-1])), None)

        start(16)
        wait(lambda: any(w["task"] == str(tasks[15]) for w in lines("workers.jsonl")), "live predecessor")
        instruction(16, f"Please link {tasks[15]} to {tasks[16]}")
        revision = edge(16)["revision"]
        instruction(16, f"Please link {tasks[15]} to {tasks[16]}")
        assert edge(16)["revision"] == revision
        instruction(16, f"Please link {tasks[15]} to {tasks[17]}")
        assert edge(16)["revision"] != revision
        instruction(16, f"Please revoke {tasks[15]}")
        assert not edge(16)["enabled"]
        tell(16, "Please finish this task")
        wait(lambda: state(16).get("substate") == "Complete", "revoked predecessor completes")
        assert not any(w["task"] in {str(tasks[16]), str(tasks[17])} for w in lines("workers.jsonl"))

        for index in (19, 20):
            start(index)
            wait(lambda: any(w["task"] == str(tasks[index-1]) for w in lines("workers.jsonl")), "coding caller ready")
        before_coding = bridge("get-state")["result"]
        for index in (19, 20):
            tell(index, f"Please start {tasks[20]} and keep working here.")
        wait(lambda: len(lines("caller-continued.jsonl")) == 2, "both coding callers continue")
        wait(lambda: any(w["task"] == str(tasks[20]) for w in lines("workers.jsonl")), "single immediate worker")
        callers = lines("caller-continued.jsonl")
        assert sum(row["result"].get("status") == "started" for row in callers) == 1, callers
        assert all(row["stillWorking"] for row in callers)
        after_coding = bridge("get-state")["result"]
        for key in ("activeTabId", "cockpitVisible", "tabs"):
            assert after_coding[key] == before_coding[key], key
        assert state(19)["scheduler"]["runState"] == state(20)["scheduler"]["runState"] == "running"
        assert len([w for w in lines("workers.jsonl") if w["task"] == str(tasks[20])]) == 1
        (root / "release-immediate").touch()
        wait(lambda: state(21).get("substate") == "Complete", "independent target completes")

        start(22)
        wait(lambda: any(w["task"] == str(tasks[21]) for w in lines("workers.jsonl")), "unlinked live predecessor")
        instruction(22, f"Please link {tasks[21]} to {tasks[22]}")
        tell(22, "Please finish this task")
        wait(lambda: state(23).get("substate") == "Complete", "running-added chain continues")
        bridge("capture-self", str(root / "screenshots/running-chains.png"))

        bridge("click-selector", '[aria-label="New AI Session"]', idempotent=True)
        bridge("click-selector", 'input[value="create-task"]')
        bridge("set-input-value", '[role="combobox"][aria-label="Epic"]', "E9999")
        bridge("click-selector", '[role="listbox"] [role="option"]')
        bridge("set-input-value", '#guided-task-idea', "Prepare and start a three-task chain in this disposable fixture.")
        checked = bridge("assert-selector", '.new-pi-session-mode-dialog input[type="checkbox"]:checked', required=False)
        if not checked.get("ok"):
            bridge("click-selector", '.new-pi-session-mode-dialog input[type="checkbox"]')
        bridge("click-selector", '.new-pi-session-mode-dialog .primary-button')
        wait(lambda: (root / "planner-handoff.jsonl").exists(), "planner shared start", timeout=90)
        planner = [Path(value) for value in json.loads((root / "planner-tasks.json").read_text())]
        wait(lambda: json.loads((planner[-1] / "kanban.json").read_text()).get("substate") == "Complete", "planner A→B→C", timeout=90)
        assert all(len([w for w in lines("workers.jsonl") if w["task"] == str(task)]) == 1 for task in planner)
        bridge("capture-self", str(root / "screenshots/planner-chain.png"))
        # Return via the real navigation button before the final failure fixture.
        bridge("click-selector", '[title="Open Kanban board (⌘6)"]')

    start(8)  # Last: deliberately corrupts this disposable epic's generated index.
    if args.chains:
        wait(lambda: any(row["task"] == "T0008" and row["command"] == "task-finalize" and row["code"] != 0 for row in lines("helpers.jsonl")), "failed finalizer tail")
        assert run(8) is None
    else:
        wait(lambda: run(8) is not None and run(8)["status"] == "rejected", "failed finalizer tail rejected")
        assert not (Path(run(8)["channel"]) / "completion.json").exists()
    assert not any(w["task"] == str(tasks[8]) for w in lines("workers.jsonl"))
    assert any(row["task"] == "T0008" and row["command"] == "task-finalize" and row["code"] != 0 for row in lines("helpers.jsonl"))
    # More reconciliation opportunities occurred during later scenarios: uncertain startup never replayed.
    assert len([s for s in lines("sessions.jsonl") if tasks[10].name in s["session"]]) == 1
    report = {"sharedStartChains":args.chains,"about":about,"navigationPreserved":True,"distinctChainWorkers":3,"manualRaceWorkers":1,"savedGates":state(13)["hitlGates"],"runs":[{"predecessor":row["binding"]["predecessor"],"successor":row["binding"]["successor"],"status":row["status"],"released":row["released"]} for row in ledger()["runs"]]}
    (root / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    print("PASS: actual helper/native/dispatcher chain, separate workers, chain end, manual race, blockers, partial finalization, uncertainty and retained gates. Inspect screenshots before acceptance.")


if __name__ == "__main__": main()
