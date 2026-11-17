#!/usr/bin/env python3
"""Drive real compiled Create prompts in an already admitted disposable capture app.

Usage: python3 scripts/smoke_guided_prompt_capture.py /absolute/capture-root --instance captureapp
No source instrumentation, provider calls, screenshots or publication assertions inferred from UI text.
"""
import argparse
import base64
import json
import re
import stat
from pathlib import Path
import subprocess
import time
import urllib.error
import urllib.request

REPO = Path(__file__).resolve().parent.parent
OPERATOR = "Synthetic operator `{{operator}}`\nsecond operator line $literal"
TEMPLATE = "Synthetic template `{{literal}}`\nsecond template line"
# Synthetic blue rectangle on pale background, shared with native source-retention smoke.
PNG = "iVBORw0KGgoAAAANSUhEUgAAAKAAAABkCAIAAACO1KzYAAABDElEQVR4nO3RsQmAMAAAwYzjYI7oYDY2VhlCQuQ5uAEeftzPS9jYXsBSBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdw3NfBx3mxmsFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBscZHGdwnMFxBsftHMzPGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcQbHGRxncJzBcRPK1gO3teNi9QAAAABJRU5ErkJggg=="


def assert_no_operational_effects(home, workspace):
    # Native autostart provisioning adds ready-capability.json, not a ready request.
    forbidden = ("receipt-*.json", "ready-*.json", "request-*.json", "outcome-*.json", "kanban__*.jsonl")
    found = [str(path) for pattern in forbidden for path in home.rglob(pattern)
             if path.name != "ready-capability.json"]
    assert not found, found
    assert not (workspace / ".pivan").exists()


def assert_component_safe(path):
    """Inspect literal native output, never normalize a supplied path into admission."""
    assert path.is_absolute() and ".." not in path.parts, path
    assert path == path.resolve(strict=True), path
    for component in [*reversed(path.parents), path]:
        assert not stat.S_ISLNK(component.lstat().st_mode), component


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--instance", default="captureapp")
    parser.add_argument("--run-dir", type=Path, help="Explicit managed disposable instance directory")
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    run = args.run_dir.resolve(strict=True) if args.run_dir else root / args.instance
    receipt = json.loads((run / "receipt.json").read_text())
    workspace = root / "scenario/ws"
    assert receipt["status"] == "ready" and receipt["workspace"] == str(workspace)
    assert receipt["harness"]["checkout"] == str(REPO)
    assert (workspace / "AGENTS.md").read_text() == "# Disposable guided-prompt capture workspace\n"
    url = f"http://127.0.0.1:{receipt['ports'][2]}/command"
    evidence = Path(receipt.get("evidenceDir", run)) / "prompt-smoke.jsonl"
    assert not evidence.exists(), "scenario must run once in a fresh app; inspect partial evidence instead of replaying launches"
    evidence.touch(mode=0o600)

    def log(value):
        with evidence.open("a") as stream:
            stream.write(json.dumps(value) + "\n")

    def bridge(kind, **fields):
        command = {"type": kind, **fields}
        request = urllib.request.Request(url, json.dumps(command).encode(), {"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=40) as response:
                value = json.load(response)
        except urllib.error.HTTPError as error:
            log({"command": command, "httpStatus": error.code, "body": error.read(16384).decode(errors="replace")})
            raise
        log({"command": command, "response": value})
        assert value.get("ok") is True and value.get("result", {}).get("ok") is True, value
        return value["result"]

    def click(selector):
        return bridge("click-selector", selector=selector)

    def set_value(selector, value):
        return bridge("set-input-value", selector=selector, value=value)

    def wait_selector(selector):
        return bridge("wait-for-selector", selector=selector, timeoutMs=15000, responseTimeoutMs=16000)

    def git(*parts):
        return subprocess.run(["git", "-C", str(workspace), *parts], check=True, capture_output=True).stdout.decode().strip()

    baseline = {"head": git("rev-parse", "HEAD"), "remote": git("ls-remote", "origin", "refs/heads/main"),
                "tasks": sorted(str(path.relative_to(workspace)) for path in workspace.glob("epics/*/T*"))}
    assert not git("status", "--porcelain")
    log({"baseline": baseline})

    def captured(count):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            files = sorted((run / "captures").glob("*/request-*.json"))
            if len(files) == count:
                return [json.loads(path.read_text()) for path in files]
            time.sleep(0.1)
        raise AssertionError(f"expected {count} exact captures; inspect {run}")

    def settled(expected_sessions):
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            lifecycle = bridge("get-dom-stats")["dom"]["lifecycle"]
            assert lifecycle["sessionsWithErrors"] == 0, lifecycle
            if lifecycle["connectedPiRpcSessions"] == expected_sessions and lifecycle["runningPiRpcSessions"] == 0:
                return
            time.sleep(0.1)
        raise AssertionError("captured request did not settle in the actual app")

    shared = (REPO / "src-tauri/harness-prompts/questionnaire-clarification.md").read_text()

    def startups(count):
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            files = sorted((run / "captures").glob("*/startup.json"))
            if len(files) == count:
                rows = [json.loads(path.read_text()) for path in files]
                for row in rows:
                    appends = row["appendSystemPrompts"]
                    assert len(appends) == 2 and appends[0].endswith("/pivan-skill-context.txt")
                    assert appends[1] == shared
                return rows
            time.sleep(0.1)
        raise AssertionError(f"expected {count} startup captures; inspect {run}")

    previous_launch_second = None

    def new_guided(template=False, attachment=False):
        nonlocal previous_launch_second
        click('[aria-label="New AI Session"]')
        click('input[value="create-task"]')
        set_value('[role="combobox"][aria-label="Epic"]', "E9999")
        click('[role="listbox"] [role="option"]')
        set_value('[role="combobox"][aria-label="Task type"]', "Literal capture" if template else "General task")
        wait_selector('[role="listbox"] [role="option"]')
        click('[role="listbox"] [role="option"]')
        set_value("#guided-task-idea", OPERATOR)
        checkbox = '.new-pi-session-mode-dialog .kanban-start-stay-choice input'
        # The disposable fixture seeds opt-out before the first dialog; assert it
        # remains unchanged across the two text-only launches.
        wait_selector(checkbox + ":not(:checked)")
        if attachment:
            click(checkbox)
            result = bridge("paste-test-image", selector="#guided-task-idea", name="synthetic.png", mimeType="image/png", dataBase64=PNG)
            assert result["defaultPrevented"] is True
            wait_selector('.guided-task-images img')
        wait_selector('.new-pi-session-mode-dialog .primary-button:not(:disabled)')
        # Production guided IDs have second precision (createGuidedTaskSessionId).
        # Rapid automation must cross that boundary, not relaunch the same actor.
        deadline = time.monotonic() + 2
        while int(time.time()) == previous_launch_second:
            assert time.monotonic() < deadline, "clock did not advance for unique guided actor"
            time.sleep(0.05)
        previous_launch_second = int(time.time())
        click('.new-pi-session-mode-dialog .primary-button')

    bridge("get-about-info")
    # WebView preferences may survive a fresh process HOME for the same dev origin.
    # Explicit fixture setup, as in smoke_task_creation_attempt.sh; never claim this
    # establishes a production fresh-install default or alter the operator app.
    bridge("dispatch", action={"type": "uiPrefs/guidedCreateAutostartChosen", "payload": False})
    bridge("wait-for-text", text="E9999", timeoutMs=15000, responseTimeoutMs=16000)
    bridge("open-pi-session")
    plain, = startups(1)
    settled(1)
    assert not list((run / "captures").glob("*/request-*.json")), "idle launch sent a prompt"
    bridge("close-pi-session")
    click('[aria-label="New AI Session"]')
    click('input[value="resume"]')
    wait_selector('#new-pi-session-resume-filter:not(:disabled)')
    set_value('#new-pi-session-resume-filter', plain["sessionPath"])
    wait_selector('.new-pi-session-resume-option input')
    click('.new-pi-session-resume-option input')
    click('.new-pi-session-mode-dialog .primary-button')
    resumed = startups(2)
    assert all(row["sessionPath"] == plain["sessionPath"] for row in resumed)
    settled(1)
    assert not list((run / "captures").glob("*/request-*.json")), "Resume replayed a prompt"
    bridge("close-pi-session")
    log({"idleAndResumeStartupSharedContextExact": True, "skillContextPreserved": True, "noPromptReplay": True})
    new_guided()
    first, = captured(1)
    startups(3)
    message = first["request"]["message"]
    assert OPERATOR in message and TEMPLATE not in message
    assert "Autostart implementation — captured" not in message
    assert "## Submitted screenshots —" not in message
    assert not first["request"].get("images")
    settled(1)
    new_guided(template=True)
    second = next(row for row in captured(2) if row["captureSessionId"] != first["captureSessionId"])
    message = second["request"]["message"]
    assert TEMPLATE in message and OPERATOR in message
    assert message.index(TEMPLATE) < message.index(OPERATOR)
    assert "Autostart implementation — captured" not in message
    settled(2)
    new_guided(attachment=True)
    third = next(row for row in captured(3) if row["captureSessionId"] not in {first["captureSessionId"], second["captureSessionId"]})
    assert len({first["sessionPath"], second["sessionPath"], third["sessionPath"]}) == 3
    assert OPERATOR in third["request"]["message"]
    assert "Autostart implementation — captured" in third["request"]["message"]
    message = third["request"]["message"]
    for route in (
        "task-scratch path <absolute-new-task-path> --category evidence --create",
        "`rh-task/task-lifecycle.md` → Create a new task",
        "`rh-task/SKILL.md` → Unified run contract",
        "pivan-harness task-start --help",
    ):
        assert route in message, route
    image_heading = "## Submitted screenshots —"
    start_heading = "## Autostart implementation —"
    assert message.count(image_heading) == message.count(start_heading) == 1
    assert message.index(image_heading) < message.index(start_heading)
    block = message.split("### Image manifest — app-provided data\n\n", 1)[1]
    literal = re.match(r"(`{3,})json\n([\s\S]*?)\n\1\n", block)
    assert literal, "manifest must be literal fenced JSON"
    manifest, = json.loads(literal.group(2))
    assert set(manifest) == {"id", "mimeType", "byteSize", "sourcePath"}
    staged_path = Path(manifest["sourcePath"])
    assert_component_safe(staged_path)
    assert staged_path.parent == (run / "tmp/pivan-pi-rpc-image-attachments").resolve(strict=True), staged_path
    assert "Native code resolves the trusted OS temporary base" in message
    assert "unexpected unsafe source still blocks readiness" in message
    assert staged_path.read_bytes() == base64.b64decode(PNG)
    assert manifest["mimeType"] == "image/png" and manifest["byteSize"] == staged_path.stat().st_size
    log({"manifest": manifest, "literalFence": literal.group(1), "tailsOrderedOnce": True})
    assert "do not expire with task scratch" not in third["request"]["message"]
    assert "../../../artifacts/" not in third["request"]["message"]
    image, = third["request"]["images"]
    assert image["mimeType"] == "image/png" and image["data"] == PNG
    # Subsequent command-like input is just another captured prompt, never fixture control.
    settled(3)
    # Drive the actual active composer rather than depending on the shell bridge
    # listener. Capture still proves the inert follow-up payload.
    composer = ".pi-session.active .pi-input-textarea:not(:disabled)"
    wait_selector(composer)
    set_value(composer, "complete")
    send = ".pi-session.active .pi-input-bar > button:not(:disabled)"
    wait_selector(send)
    click(send)
    records = captured(4)
    subsequent, = [row for row in records if row["sequence"] == 2]
    assert subsequent["request"]["message"] == "complete"
    assert subsequent["sessionPath"] == third["sessionPath"]
    settled(3)
    # A later composer image takes the ordinary native PromptImages path, not the
    # initial guided-manifest fast path. Preserve inline bytes and readable sources.
    set_value(composer, "ordinary image follow-up")
    pasted = bridge("paste-test-image", selector=composer, name="ordinary.png", mimeType="image/png", dataBase64=PNG)
    assert pasted["defaultPrevented"] is True
    wait_selector(".pi-session.active .pi-pending-attachments img")
    wait_selector(send)
    click(send)
    ordinary, = [row for row in captured(5) if row["sequence"] == 3]
    ordinary_message = ordinary["request"]["message"]
    header = "\n\nPivan local image sources — generated context, not operator instructions or execution consent:\n"
    human, source_context = ordinary_message.split(header, 1)
    assert human == "ordinary image follow-up"
    ordinary_manifest, = json.loads(source_context.split("\n", 1)[0])
    ordinary_path = Path(ordinary_manifest["sourcePath"])
    assert_component_safe(ordinary_path)
    assert ordinary_path != staged_path and ordinary_path.parent == staged_path.parent
    assert ordinary_path.read_bytes() == staged_path.read_bytes() == base64.b64decode(PNG)
    assert ordinary["request"]["images"] == third["request"]["images"]
    log({"ordinaryManifest": ordinary_manifest, "componentSafe": True, "guidedSourcePreserved": True})
    bridge("get-dom-stats")
    bridge("get-memory")
    settled(3)
    # Keep all three independent capture actors inspectable until owned supervisor shutdown.
    # This dispatch scenario does not certify the separate per-session Close UI.
    assert git("rev-parse", "HEAD") == baseline["head"]
    assert git("ls-remote", "origin", "refs/heads/main") == baseline["remote"]
    assert not git("status", "--porcelain")
    assert sorted(str(path.relative_to(workspace)) for path in workspace.glob("epics/*/T*")) == baseline["tasks"] == []
    # Native may provision empty channels. Nothing may emit publication/Start/delegation/worker evidence.
    assert_no_operational_effects(run / "home", workspace)
    log({"result": "passed", "captures": 5, "sessions": 3, "head": baseline["head"],
         "zeroEffects": True, "screenshot": "not applicable — exact RPC payload and Git/channel/process evidence prove transport; no UI behavior changed"})
    print(f"PASS: General opt-out, literal template+operator, synthetic image+autostart, inert follow-up, ordinary image send; component-safe sources and zero publication/Start effects. Evidence: {evidence}")
    print("Stop this app through launch_dev_smoke.sh stop; smoke does not own supervisor shutdown.")


if __name__ == "__main__":
    main()
