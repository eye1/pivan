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

DIALOG = '.remote-ci-repair-dialog[role="dialog"][aria-modal="true"]'
BODY = DIALOG + " .remote-ci-repair-body"
INDICATOR = ".workspace-ci-indicator--remote"
ACTION = '.remote-ci-run-entry button[aria-label="Repair Nightly macOS Validation"]'
CLOSE = DIALOG + ' [data-repair-action="cancel"]'
CREATE = DIALOG + ' [data-repair-action="create-and-start"]'
STARTS = '.background-task-starts'
FAILURE = '.error-details-dialog[role="dialog"]'
MODEL = DIALOG + ' button[aria-label="Choose model override"]'
THINKING = DIALOG + ' button[aria-label="Choose thinking override"]'
PICKER = DIALOG + ' .pi-select-picker[role="dialog"]'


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
    assert (workers[0]["model"], workers[0]["thinking"]) == ("worker", "high")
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
    def assert_focused(selector):
        bridge("raw", json.dumps({"type": "press-arrow-selector", "selector": selector,
                                  "key": "ArrowDown", "requireFocus": True}))
    def assert_report_closed():
        bridge("assert-selector", "body:not(:has(.remote-ci-details))")
    def open_repair():
        bridge("click-selector", INDICATOR)
        bridge("focus-selector", ACTION)
        bridge("click-selector", ACTION)
        assert_focused(DIALOG)
        assert_report_closed()
    def close_repair():
        bridge("click-selector", CLOSE)
        assert_focused(INDICATOR)
        assert_report_closed()
    def inspect():
        open_repair()
        bridge("wait-for-selector", DIALOG + " select", "15000")
    def select_overrides():
        bridge("click-selector", MODEL)
        bridge("press-escape-selector", PICKER + " input")
        bridge("assert-selector", DIALOG + ":not(:has(.pi-select-picker))")
        bridge("click-selector", MODEL)
        bridge("wait-for-text", "fixture/worker", "15000", PICKER + ' [role="option"]')
        bridge("click-selector", PICKER + ' [role="option"]')
        bridge("assert-text", "fixture/worker", MODEL)
        bridge("click-selector", THINKING)
        bridge("assert-text", "high", PICKER + ' [role="option"]:last-child')
        bridge("click-selector", PICKER + ' [role="option"]:last-child')
        bridge("assert-text", "high", THINKING)
    def capture_layout(name, viewport_width):
        card = bridge("assert-selector", DIALOG)["result"]["bounds"]
        body = bridge("assert-selector", BODY)["result"]
        actions = bridge("assert-selector", DIALOG + " > .modal-actions")["result"]["bounds"]
        assert 0 < card["x"] < card["x"] + card["width"] < viewport_width, card
        assert body["scrollWidth"] <= body["clientWidth"], body
        assert body["bounds"]["y"] + body["bounds"]["height"] <= actions["y"], (body, actions)
        assert actions["y"] + actions["height"] <= card["y"] + card["height"], (actions, card)
        capture(name)
    about = bridge("get-about-info")["result"]["about"]
    assert Path(about["workspaceRoot"]) == ws and about["buildMode"] == "development"
    (args.evidence / "about.json").write_text(json.dumps(about, indent=2) + "\n")
    if not args.verify_only:
        bridge("focus-selector", INDICATOR)
        bridge("wait-for-text", "Nightly macOS Validation — Failed", "15000", ".remote-ci-details")
        bridge("assert-text", "CI — Passed", ".remote-ci-details")
        report = bridge("raw", json.dumps({"type": "protected-report-smoke", "expectedInstance": about["devInstanceId"]}))
        (args.evidence / "report-copy.json").write_text(json.dumps(report, indent=2) + "\n")
        capture("report-before-repair")
        inspect()
        original_epic = ws / "epics/E9999-test-epic"
        assert "**Status:** ✅ Done" in (original_epic / "epic.md").read_text()
        bridge("assert-selector", DIALOG + ' select option[value="' + str(original_epic) + '"]:checked')
        bridge("assert-selector", DIALOG + ' select:not(:has(option[value$="E7777-unrelated"]))')
        capture("single-done-owner")
        close_repair()
        if args.no_jobs:
            provider = root / "provider.json"
            original_provider = provider.read_bytes()
            for inventory, expected in (("unavailable", "inventory unavailable"), ("oversize", "bounded page/job limits")):
                provider.write_text(json.dumps({**json.loads(original_provider), "inventory": inventory}))
                open_repair()
                bridge("wait-for-text", expected, "15000", DIALOG)
                bridge("assert-text", "Inspection created no task or worker", DIALOG)
                capture("inventory-" + inventory)
                close_repair()
                assert not list((ws / ".git/pivan-remote-ci-repairs").glob("*.json"))
            provider.write_text(json.dumps({**json.loads(original_provider), "noJobs": True}))
            inspect()
            bridge("assert-text", "Attempt 2 failed with no jobs. Cause unavailable.", DIALOG)
            bridge("assert-text", "run diagnostics", DIALOG)
            capture("no-jobs-diagnosis")
            close_repair()
        assert not (root / "implementation.jsonl").exists()
        assert len(list((ws / "epics/E9999-test-epic").glob("T*"))) == 1
        original_epic = ws / "epics/E9999-test-epic"; second = second_epic(ws)
        catalog = (original_epic / "repos.json").read_text()
        commit("Fixture second explicit destination")
        inspect(); capture("multiple-epics")
        close_repair()
        for name, body, expected in (
            ("no-owner", catalog.replace("repair-fixture", "unrelated"), "No matching owning epic"),
            ("missing-base", catalog.replace('"base": "main"', '"base": "release/x"'), "saved CI setup absent for exact repository/base"),
            ("missing-setup", json.dumps({k: v for k, v in json.loads(catalog).items() if k != "ciExpectations"}), "saved CI setup absent"),
            ("unavailable", "{invalid", "Verification unavailable"),
        ):
            for epic in (original_epic, second): (epic / "repos.json").write_text(body)
            commit("Fixture routing contrast " + name)
            inspect()
            if name != "no-owner":
                bridge("wait-for-text", "No epic is verified to own this repair", "15000", DIALOG)
                capture(name + "-collapsed")
                bridge("click-selector", DIALOG + " summary")
            bridge("wait-for-text", expected, "15000", DIALOG)
            bridge("assert-selector", CREATE + ":disabled")
            bridge("assert-selector", DIALOG + ' select:not(:has(option[value]:not([value=""])))')
            capture(name)
            bridge("scroll-selector", BODY, "10000")
            capture(name + "-scrolled")
            close_repair()
            assert "**Status:** ✅ Done" in (second / "epic.md").read_text()
            assert not (root / "implementation.jsonl").exists()
            assert not list((ws / ".git/pivan-remote-ci-repairs").glob("*.json"))
        for epic in (original_epic, second): (epic / "repos.json").write_text(catalog)
        commit("Fixture restore explicit setup")
        inspect(); bridge("set-input-value", DIALOG + " select", str(second))
        bridge("assert-selector", CREATE + ":enabled")
        assert "**Status:** ✅ Done" in (second / "epic.md").read_text()
        select_overrides()
        default = bridge("raw", '{"type":"get-window-bounds"}')["result"]["layout"]
        capture_layout("modal-overrides-default", default["viewportWidth"])
        dpr = default["devicePixelRatio"]
        bridge("raw", json.dumps({"type": "set-window-bounds", "width": round(1080 * dpr), "height": round(720 * dpr)}))
        narrow = bridge("raw", '{"type":"get-window-bounds"}')["result"]["layout"]
        assert narrow["viewportWidth"] < default["viewportWidth"], (default, narrow)
        capture_layout("modal-overrides-narrow", narrow["viewportWidth"])
        bridge("click-selector", CREATE)
        bridge("assert-selector", "body:not(:has(" + DIALOG + "))")
        assert_focused(INDICATOR); assert_report_closed()
        bridge("wait-for-selector", "body:not(:has(" + STARTS + "))", "30000")
        bridge("assert-selector", "body:not(:has(" + FAILURE + "))")
        capture("confirmed-closed")
        inspect(); bridge("set-input-value", DIALOG + " select", str(original_epic))
        bridge("click-selector", CREATE)
        bridge("assert-selector", "body:not(:has(" + DIALOG + "))")
        bridge("wait-for-text", "Could not start CI repair", "15000", FAILURE + " h2")
        bridge("assert-text", "uncertain", FAILURE)
        bridge("wait-for-selector", "body:not(:has(.remote-ci-details))", "5000")
        capture("duplicate-retained")
        bridge("click-selector", FAILURE + " header button")
        bridge("assert-selector", "body:not(:has(" + FAILURE + "))")
        provider = root / "provider.json"; original_provider = provider.read_bytes()
        try:
            changed = json.loads(original_provider); changed.update(attempt=3, status="in_progress", conclusion=None); provider.write_text(json.dumps(changed))
            open_repair()
            bridge("wait-for-text", "current attempt 3 is running", "15000", DIALOG); capture("stale-attempt")
            close_repair()
            changed = json.loads(original_provider); changed["conclusion"] = "success"; provider.write_text(json.dumps(changed))
            open_repair()
            bridge("wait-for-text", "recovered", "15000", DIALOG)
            bridge("scroll-selector", BODY, "10000")
            capture("recovered-refusal")
            close_repair()
        finally:
            provider.write_bytes(original_provider)
        if args.no_jobs:
            incomplete = json.dumps({"schemaVersion": 1, "repositories": json.loads(catalog)["repositories"]})
            for index in range(18):
                extra = ws / "epics" / f"E{8800 + index}-missing-setup"
                extra.mkdir()
                (extra / "epic.md").write_text("# Missing saved CI setup\n\n**Status:** ✅ Done\n")
                (extra / "repos.json").write_text(incomplete)
            for epic in (original_epic, second): (epic / "repos.json").write_text(incomplete)
            commit("Fixture long destination diagnostics")
            inspect()
            bridge("assert-text", "No epic is verified to own this repair", DIALOG)
            bridge("click-selector", DIALOG + " summary")
            bridge("assert-text", "E8817-missing-setup", DIALOG)
            actions_before = bridge("assert-selector", DIALOG + " > .modal-actions")["result"]["bounds"]
            capture_layout("modal-diagnostics-top", narrow["viewportWidth"])
            scrolled = bridge("scroll-selector", BODY, "10000")["result"]
            assert scrolled["scrollTop"] > 0 and scrolled["scrollHeight"] > scrolled["clientHeight"], scrolled
            assert bridge("assert-selector", DIALOG + " > .modal-actions")["result"]["bounds"] == actions_before
            capture_layout("modal-diagnostics-scrolled", narrow["viewportWidth"])
            close_repair()
    proof = verify(root, args.evidence / "proof.json")
    print(json.dumps({key: proof[key] for key in ("result", "taskPath", "workerCount", "failedJobs", "limits")}, indent=2))


if __name__ == "__main__":
    main()
