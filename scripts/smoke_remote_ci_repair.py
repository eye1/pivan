#!/usr/bin/env python3
"""Exercise the real isolated repair gesture; replace only provider/Pi transport.

Prepare with task_created_rpc_driver.py --prepare ROOT and launch the marked
workspace with --source-harness --rpc-fixture remote-ci-repair. Never use live data.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess

REPO = Path(__file__).resolve().parents[1]
GROUP = '[aria-label="Create owning Remote CI repair task"]'


def verify(root, output):
    ws = root / "scenario/ws"
    epic = ws / "epics/E9999-test-epic"
    tasks = sorted(epic.glob("T*"))
    assert len(tasks) == 3, tasks
    repair = next(path for path in tasks if path.name.startswith("T0002-"))
    config = json.loads((repair / "kanban.json").read_text())
    assert "## Status: 🟡 In progress" in (repair / "checklist.md").read_text()
    assert config["scheduler"]["runState"] == "running"
    workers = [json.loads(line) for line in (root / "implementation.jsonl").read_text().splitlines()]
    assert len(workers) == 1 and str(repair) in workers[0]["prompt"]
    original = epic / "T0001-original-failure"
    before = json.loads((root / "original-before.json").read_text())
    current = {path.name: path.read_text() for path in original.iterdir()}
    before_config = json.loads(before.pop("kanban.json"))
    current_config = json.loads(current.pop("kanban.json"))
    assert before == current, "original authored packet changed"
    # Independent app observation may refresh its diagnostic error, never controls,
    # lifecycle, failed run association or historical receipt bytes. Preserve the delta.
    old_error = before_config["remoteCi"]["activeRequests"][0]["lastObservation"].pop("error")
    new_error = current_config["remoteCi"]["activeRequests"][0]["lastObservation"].pop("error")
    assert before_config == current_config, "original lifecycle/controls/failure history changed"
    records = [json.loads(path.read_text()) for path in (ws / ".git/pivan-remote-ci-repairs").glob("*.json")]
    unallocated = [record for record in records if record["taskPath"] is None]
    assert len(records) == 2 + len(unallocated) and len(unallocated) <= 1
    if unallocated:
        assert unallocated[0]["facts"]["attempt"] == 6
        assert unallocated[0]["start"]["state"] == "not-requested" and not unallocated[0]["result"]
        assert "main" in unallocated[0]["error"]
    started = next(record for record in records if record["facts"]["attempt"] == 2)
    created_only = next(record for record in records if record["facts"]["attempt"] == 3)
    for record in (started, created_only):
        assert record["facts"]["scope"] == "run-v1"
        assert [job["jobId"] for job in record["facts"]["failures"]] == [701, 702, 703]
        for name in ("plan.md", "tech-spec.md", "trace.md"):
            content = (Path(record["taskPath"]) / name).read_text()
            assert all(f'"jobId": {job}' in content for job in (701, 702, 703)), name
        assert "each originally failed job" in (Path(record["taskPath"]) / "tech-spec.md").read_text()
    assert created_only["start"]["state"] == "not-requested"
    untouched = Path(created_only["taskPath"])
    assert "## Status: 🟡 Not started" in (untouched / "checklist.md").read_text()
    assert json.loads((untouched / "kanban.json").read_text())["scheduler"] is None
    assert started["start"]["state"] == "uncertain"
    assert started["start"]["rpcSessionId"] in config["scheduler"]["piSession"]
    assert started["start"]["sessionPath"] == config["scheduler"]["piSessionPath"]
    proof = {"result": "passed", "taskPath": str(repair), "failedJobs": [701, 702, 703], "attempt": 2,
        "workerCount": 1, "lifecycle": "In progress", "originalAuthoredBytesControlsAndHistoryUnchanged": True,
        "independentObserverDiagnostic": {"before": old_error, "after": new_error},
        "normalScheduler": config["scheduler"], "publication": started["result"]["publication"],
        "nativeCommitment": started["start"], "createOnlyTask": str(untouched),
        "uncertainAllocationRequest": unallocated[0]["key"] if unallocated else None,
        "limits": "Synthetic provider/Pi only. Actual native/helper/Git publication/normal Start and positive prompt acknowledgment; no live repair, GitHub or disposal."}
    output.write_text(json.dumps(proof, indent=2) + "\n")
    return proof


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--bridge-port", required=True, type=int)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    assert (root / "scenario/ws/AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    args.evidence.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PIVAN_DEV_BRIDGE_PORT": str(args.bridge_port)}
    def bridge(*arguments):
        result = subprocess.run([str(REPO / "scripts/dev_bridge.sh"), *arguments], env=env, text=True, capture_output=True, timeout=45)
        with (args.evidence / "bridge.jsonl").open("a") as log:
            log.write(json.dumps({"command": arguments[0], "exitCode": result.returncode, "stdout": result.stdout, "stderr": result.stderr}) + "\n")
        assert result.returncode == 0, (arguments[0], result.stdout[-1200:], result.stderr[-1200:])
        return json.loads(result.stdout)
    about = bridge("get-about-info")["result"]["about"]
    assert Path(about["workspaceRoot"]) == root / "scenario/ws" and about["buildMode"] == "development"
    (args.evidence / "about.json").write_text(json.dumps(about, indent=2) + "\n")
    if not args.verify_only:
        bridge("click-selector", '[aria-label="Open Kanban board"]')
        bridge("click-selector", '[aria-label="Filters"]')
        bridge("set-input-value", 'select[aria-label="Task age"]', "all")
        bridge("click-selector", '[aria-label="Done lane"] .kanban-card-main')
        bridge("click-selector", GROUP + " button")
        bridge("wait-for-text", "Whole run · 3 failed jobs", "15000", GROUP)
        bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
        assert len(list((root / "scenario/ws/epics/E9999-test-epic").glob("T*"))) == 1
        assert not (root / "implementation.jsonl").exists()
        bridge("click-selector", GROUP + " button")
        bridge("wait-for-text", "Whole run · 3 failed jobs", "15000", GROUP)
        bridge("click-selector", GROUP + " [aria-expanded]")
        bridge("assert-text", "Tests · job 701", GROUP)
        bridge("assert-text", "Tests · job 702", GROUP)
        bridge("assert-text", "Required CI · job 703", GROUP)
        bridge("capture-self", str(args.evidence / "whole-run.png"), GROUP)
        bridge("click-selector", GROUP + ' [data-repair-action="create-and-start"]')
        bridge("wait-for-text", "Start: confirmed", "30000", GROUP)
        bridge("capture-self", str(args.evidence / "confirmed.png"), GROUP)
        bridge("click-selector", '[aria-label="Close Kanban detail"]')
        bridge("click-selector", '[aria-label="Done lane"] .kanban-card-main')
        bridge("click-selector", GROUP + " button")
        bridge("wait-for-text", "Whole run · 3 failed jobs", "15000", GROUP)
        bridge("click-selector", GROUP + ' [data-repair-action="create-and-start"]')
        bridge("wait-for-text", "Start: uncertain", "15000", GROUP)
        bridge("capture-self", str(args.evidence / "replay.png"), GROUP)
        provider = root / "provider.json"
        original_provider = provider.read_bytes()
        external = json.loads(original_provider)
        external["attempt"] = 3  # A distinct run attempt, never another job of the same run.
        provider.write_text(json.dumps(external))
        bridge("click-selector", '[aria-label="Close Kanban detail"]')
        bridge("click-selector", '[aria-label="Done lane"] .kanban-card-main')
        bridge("click-selector", GROUP + " button")
        bridge("wait-for-text", "Whole run · 3 failed jobs", "15000", GROUP)
        bridge("click-selector", GROUP + ' [data-repair-action="create-only"]')
        bridge("wait-for-text", "Start: not-requested", "15000", GROUP)
        bridge("capture-self", str(args.evidence / "create-only.png"), GROUP)
        try:
            external = json.loads(original_provider)
            external["attempt"] = 4
            provider.write_text(json.dumps(external))
            bridge("click-selector", '[aria-label="Close Kanban detail"]')
            bridge("click-selector", '[aria-label="Done lane"] .kanban-card-main')
            bridge("click-selector", GROUP + " button")
            bridge("wait-for-text", "Whole run · 3 failed jobs", "15000", GROUP)
            external["attempt"] = 5
            provider.write_text(json.dumps(external))
            bridge("click-selector", GROUP + ' [data-repair-action="create-and-start"]')
            bridge("wait-for-text", "selected failure changed or is stale", "15000", GROUP)
            bridge("capture-self", str(args.evidence / "stale-refusal.png"), GROUP)
        finally:
            provider.write_bytes(original_provider)
        # Real canonical wrong-primary refusal before allocation: no mock writer,
        # receipt patch or alternate launch. Only this disposable fixture is switched.
        external["attempt"] = 6
        provider.write_text(json.dumps(external))
        workspace = root / "scenario/ws"
        try:
            bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
            bridge("click-selector", GROUP + " button")
            bridge("wait-for-text", "Whole run · 3 failed jobs", "15000", GROUP)
            subprocess.run(["git", "-C", str(workspace), "switch", "-c", "fixture-unsafe-publication"], check=True, capture_output=True)
            bridge("click-selector", GROUP + ' [data-repair-action="create-only"]')
            bridge("wait-for-text", "Publication: uncertain", "15000", GROUP)
            records = [json.loads(path.read_text()) for path in (workspace / ".git/pivan-remote-ci-repairs").glob("*.json")]
            pending = next(record for record in records if record["taskPath"] is None)
            bridge("assert-text", "Request: " + pending["key"], GROUP)
            bridge("capture-self", str(args.evidence / "uncertain-allocation.png"), GROUP)
        finally:
            subprocess.run(["git", "-C", str(workspace), "switch", "main"], check=True, capture_output=True)
            provider.write_bytes(original_provider)
    proof = verify(root, args.evidence / "proof.json")
    print(json.dumps({key: proof[key] for key in ("result", "taskPath", "workerCount", "failedJobs", "lifecycle", "limits")}, indent=2))


if __name__ == "__main__":
    main()
