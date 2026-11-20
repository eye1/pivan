#!/usr/bin/env python3
"""Actual isolated receipt-less protected Repair; substitute provider/Pi transport only."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "tools/pivan-harness/tests/fixtures"))
from remote_ci_repair_app import second_epic

GROUP = ".remote-ci-repair-picker"
ACTION = '.remote-ci-run-entry button[aria-label="Repair Nightly macOS Validation"]'


def verify(root, output):
    ws = root / "scenario/ws"
    records = [json.loads(path.read_text()) for path in (ws / ".git/pivan-remote-ci-repairs").glob("*.json")]
    assert len(records) == 1, records
    record = records[0]; repair = Path(record["taskPath"])
    assert record["facts"]["scope"] == "protected-run-v2" and "originalTask" not in record["facts"]
    assert repair.parent.name == "E8888-second", "explicit destination must own the new task"
    no_jobs = json.loads((root / "provider.json").read_text()).get("noJobs", False)
    expected_jobs = [] if no_jobs else [701, 702, 703]
    assert [job["jobId"] for job in record["facts"]["failures"]] == expected_jobs
    if no_jobs:
        assert record["facts"]["runFailure"] == {"kind": "no-jobs", "status": "completed", "conclusion": "failure",
            "runUrl": "https://github.com/codexa-fixture/repair-fixture/actions/runs/42", "cause": None}
    config = json.loads((repair / "kanban.json").read_text())
    assert "## Status: 🟡 In progress" in (repair / "checklist.md").read_text()
    assert config["scheduler"]["runState"] == "running"
    workers = [json.loads(line) for line in (root / "implementation.jsonl").read_text().splitlines()]
    assert len(workers) == 1 and str(repair) in workers[0]["prompt"]
    assert record["start"]["state"] == "uncertain"
    assert record["start"]["rpcSessionId"] in config["scheduler"]["piSession"]
    assert record["start"]["sessionPath"] == config["scheduler"]["piSessionPath"]
    original = ws / "epics/E9999-test-epic/T0001-original-failure"
    before = json.loads((root / "original-before.json").read_text())
    assert {path.name: path.read_text() for path in original.iterdir()} == before
    assert json.loads(before["kanban.json"])["remoteCi"] == {"activeRequests": [], "runHistory": []}
    for name in ("plan.md", "tech-spec.md", "trace.md"):
        content = (repair / name).read_text()
        assert all(f'"jobId": {job}' in content for job in expected_jobs) and '"originalTask"' not in content
        if no_jobs:
            assert '"jobId"' not in content and '"kind": "no-jobs"' in content
            if name != "trace.md":
                assert "run-level failure" in content and "cause unavailable" in content
    proof = {"result": "passed", "taskPath": str(repair), "requestKey": record["key"], "failedJobs": expected_jobs,
        "runFailure": record["facts"].get("runFailure"),
        "workerCount": 1, "lifecycle": "In progress", "receiptlessOriginalUnchanged": True,
        "normalScheduler": config["scheduler"], "publication": record["result"]["publication"], "nativeCommitment": record["start"],
        "limits": "Synthetic provider/Pi, actual monitor/helper/catalog/Git publication/native normal Start and positive prompt ACK. No live GitHub/Pi, trusted OS input, native clipboard or installed adoption."}
    output.write_text(json.dumps(proof, indent=2) + "\n")
    return proof


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--evidence", required=True, type=Path)
    parser.add_argument("--bridge-port", required=True, type=int)
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--no-jobs", action="store_true", help="Exercise zero-job owning packet/Start plus ordinary/unavailable/limit contrasts")
    args = parser.parse_args(); root = args.root.resolve(strict=True); ws = root / "scenario/ws"
    assert (ws / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    args.evidence.mkdir(parents=True, exist_ok=True)
    screenshots = args.evidence.parent / "screenshots" / args.evidence.name; screenshots.mkdir(parents=True, exist_ok=True)
    env = {**os.environ, "PIVAN_DEV_BRIDGE_PORT": str(args.bridge_port)}
    def bridge(*arguments):
        result = subprocess.run([str(REPO / "scripts/dev_bridge.sh"), *arguments], env=env, text=True, capture_output=True, timeout=45)
        with (args.evidence / "bridge.jsonl").open("a") as log:
            log.write(json.dumps({"command": arguments[0], "exitCode": result.returncode, "stdout": result.stdout, "stderr": result.stderr}) + "\n")
        assert result.returncode == 0, (arguments[0], result.stdout[-1200:], result.stderr[-1200:])
        return json.loads(result.stdout)
    def capture(name): bridge("capture-self", str(screenshots / (name + ".png")))
    def commit(message):
        subprocess.run(["git", "-C", str(ws), "add", "--", "epics"], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(ws), "commit", "-m", message], check=True, capture_output=True)
        subprocess.run(["git", "-C", str(ws), "push", "origin", "HEAD:main"], check=True, capture_output=True)
    def inspect():
        bridge("focus-selector", ".workspace-ci-indicator--remote")
        bridge("focus-selector", ACTION)
        bridge("click-selector", ACTION)
        bridge("wait-for-selector", GROUP + " select", "15000")
        bridge("focus-selector", GROUP + " select")
    about = bridge("get-about-info")["result"]["about"]
    assert Path(about["workspaceRoot"]) == ws and about["buildMode"] == "development"
    (args.evidence / "about.json").write_text(json.dumps(about, indent=2) + "\n")
    if not args.verify_only:
        bridge("focus-selector", ".workspace-ci-indicator--remote")
        bridge("wait-for-text", "Nightly macOS Validation — Failed", "15000", ".remote-ci-details")
        bridge("assert-text", "CI — Passed", ".remote-ci-details")
        # Local Check intentionally has no visible badge without a reportable result.
        # Its independent owner is unchanged and covered by the adjacent connected tests.
        report = bridge("raw", json.dumps({"type": "protected-report-smoke", "expectedInstance": about["devInstanceId"]}))
        (args.evidence / "report-copy.json").write_text(json.dumps(report, indent=2) + "\n")
        inspect()
        original_epic = ws / "epics/E9999-test-epic"
        assert "**Status:** ✅ Done" in (original_epic / "epic.md").read_text()
        bridge("assert-selector", GROUP + ' select option[value="' + str(original_epic) + '"]:checked')
        bridge("assert-selector", GROUP + ' select:not(:has(option[value$="E7777-unrelated"]))')
        capture("single-done-owner")
        bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
        if args.no_jobs:
            provider = root / "provider.json"
            original_provider = provider.read_bytes()
            for inventory, expected in (("unavailable", "inventory unavailable"), ("oversize", "bounded page/job limits")):
                provider.write_text(json.dumps({**json.loads(original_provider), "inventory": inventory}))
                bridge("click-selector", ACTION)
                bridge("wait-for-text", expected, "15000", GROUP)
                bridge("assert-text", "Inspection created no task or worker", GROUP)
                capture("inventory-" + inventory)
                bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
                assert not list((ws / ".git/pivan-remote-ci-repairs").glob("*.json"))
            provider.write_text(json.dumps({**json.loads(original_provider), "noJobs": True}))
            inspect()
            bridge("assert-text", "Attempt 2 failed with no jobs. Cause unavailable.", GROUP)
            bridge("assert-text", "run diagnostics", GROUP)
            capture("no-jobs-diagnosis")
            bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
        assert not (root / "implementation.jsonl").exists()
        assert len(list((ws / "epics/E9999-test-epic").glob("T*"))) == 1
        # Explicit multiple/zero routing, using only this fixture's reviewed local bare origin.
        original_epic = ws / "epics/E9999-test-epic"; second = second_epic(ws)
        catalog = (original_epic / "repos.json").read_text()
        commit("Fixture second explicit destination")
        inspect(); capture("multiple-epics")
        bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
        for name, body, expected in (
            ("no-owner", catalog.replace("repair-fixture", "unrelated"), "No matching owning epic"),
            ("missing-base", catalog.replace('"base": "main"', '"base": "release/x"'), "saved CI setup absent for exact repository/base"),
            ("missing-setup", json.dumps({k: v for k, v in json.loads(catalog).items() if k != "ciExpectations"}), "saved CI setup absent"),
            ("unavailable", "{invalid", "Verification unavailable"),
        ):
            for epic in (original_epic, second): (epic / "repos.json").write_text(body)
            commit("Fixture routing contrast " + name)
            inspect()
            bridge("wait-for-text", expected, "15000", GROUP)
            bridge("assert-selector", GROUP + ' [data-repair-action="create-and-start"]:disabled')
            bridge("assert-selector", GROUP + ' select:not(:has(option[value]:not([value=""])))')
            capture(name)
            bridge("scroll-selector", ".status-details-text", "10000")
            capture(name + "-scrolled")
            bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
            assert "**Status:** ✅ Done" in (second / "epic.md").read_text()
            assert not (root / "implementation.jsonl").exists()
            assert not list((ws / ".git/pivan-remote-ci-repairs").glob("*.json"))
        for epic in (original_epic, second): (epic / "repos.json").write_text(catalog)
        commit("Fixture restore explicit setup")
        inspect(); bridge("set-input-value", GROUP + " select", str(second))
        bridge("assert-selector", GROUP + ' [data-repair-action="create-and-start"]:enabled')
        assert "**Status:** ✅ Done" in (second / "epic.md").read_text()
        bridge("raw", json.dumps({"type": "set-window-bounds", "width": 1100, "height": 1000}))
        capture("constrained-picker")
        bridge("scroll-selector", ".status-details-text", "10000")
        capture("constrained-picker-scrolled")
        bridge("click-selector", GROUP + ' [data-repair-action="create-and-start"]')
        bridge("wait-for-text", "confirmed", "30000", GROUP); capture("confirmed")
        bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
        inspect(); bridge("set-input-value", GROUP + " select", str(original_epic))
        bridge("click-selector", GROUP + ' [data-repair-action="create-and-start"]')
        bridge("wait-for-text", "uncertain", "15000", GROUP); capture("duplicate-retained")
        bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
        provider = root / "provider.json"; original_provider = provider.read_bytes()
        try:
            changed = json.loads(original_provider); changed.update(attempt=3, status="in_progress", conclusion=None); provider.write_text(json.dumps(changed))
            bridge("click-selector", ACTION)
            bridge("wait-for-text", "current attempt 3 is running", "15000", GROUP); capture("stale-attempt")
            bridge("click-selector", GROUP + ' [data-repair-action="cancel"]')
            changed = json.loads(original_provider); changed["conclusion"] = "success"; provider.write_text(json.dumps(changed))
            bridge("click-selector", ACTION)
            bridge("wait-for-text", "recovered", "15000", GROUP)
            bridge("scroll-selector", ".status-details-text", "10000")
            capture("recovered-refusal")
        finally:
            provider.write_bytes(original_provider)
    proof = verify(root, args.evidence / "proof.json")
    print(json.dumps({key: proof[key] for key in ("result", "taskPath", "workerCount", "failedJobs", "limits")}, indent=2))


if __name__ == "__main__":
    main()
