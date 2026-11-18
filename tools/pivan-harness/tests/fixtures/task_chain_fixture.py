#!/usr/bin/env python3
"""Extended chain smoke model fixture. All authority/helpers/dispatcher remain real."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from task_successor_rpc_driver import setup as setup_legacy, append, REPO
from task_ready_fixture import finalize as ready_fixture
from task_ready_rpc_driver import persist_fixture

HOLD = {"T0016", "T0019", "T0020", "T0022", "T0024", "T0025", "T0026", "T0027"}


def cli(workspace, root, task, *arguments, allow_rejection=False):
    env = {**os.environ, "PIVAN_HARNESS_RUNTIME_ROOT": str(REPO / "tools/pivan-harness/runtime")}
    result = subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/cli.py"), "--workspace", str(workspace), *arguments], cwd=workspace, env=env, text=True, capture_output=True, timeout=45)
    append(root / "helpers.jsonl", {"task": task.name[:5], "command": arguments[0], "code": result.returncode, "stdout": result.stdout, "stderr": result.stderr})
    if result.returncode and not allow_rejection:
        raise RuntimeError(f"{arguments[0]} failed; inspect helpers.jsonl")
    return result


def task_packet(task, creator=None):
    ready_fixture(task)
    checklist = task / "checklist.md"
    metadata = creator or [f"**Created at:** {datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}"]
    checklist.write_text(checklist.read_text().replace("**Task creation state:", "\n".join(metadata) + "\n**Task creation state:", 1) + "\n## Phases\n\n### Phase 1 — Isolated chain smoke\n\n- [ ] Verify disposable fixture behavior.\n\n## Notes\n\nNo manual successor registration.\n")


def setup(root):
    setup_legacy(root)
    workspace = root / "scenario/ws"
    tasks = [Path(p) for p in json.loads((root / "tasks.json").read_text())]
    template = json.loads((tasks[12] / "kanban.json").read_text())
    template["hitlGates"] = {key: False for key in template["hitlGates"]}
    for index, name in enumerate(["task-only", "not-started", "running-edit", "old-link", "revoked-link", "caller-one", "caller-two", "immediate-target", "running-add", "added-target"], 14):
        task = tasks[0].parent / f"T{index:04d}-{name}"
        task_packet(task)
        tasks.append(task)
    for task in tasks:
        if task != tasks[12]:
            (task / "kanban.json").write_text(json.dumps(template))
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("Verify fixture and register authorized successor, or record chain end.", "Verify disposable fixture behavior; automatic continuation needs no registration."))
    for previous, following in [(1, 2), (2, 3), (4, 5), (6, 7), (8, 9), (10, 11), (12, 13), (14, 15)]:
        path = tasks[previous - 1] / "kanban.json"
        value = json.loads(path.read_text())
        value["successor"] = tasks[following - 1].relative_to(workspace).as_posix()
        path.write_text(json.dumps(value))
    (root / "tasks.json").write_text(json.dumps([str(p) for p in tasks]))
    (root / "chain-v2").touch()
    for task in tasks:
        cli(workspace, root, task, "sync-progress", task.parent.name, task.name[:5])
    persist_fixture(workspace)


def setup_selection(root):
    setup(root)
    workspace = root / "scenario/ws"
    tasks = [Path(p) for p in json.loads((root / "tasks.json").read_text())]
    template = json.loads((tasks[18] / "kanban.json").read_text())
    for index, slug in enumerate(("both", "model-only", "thinking-only", "defaults", "missing-model", "unsupported-thinking"), 24):
        task = tasks[0].parent / f"T{index:04d}-selection-{slug}"
        task_packet(task)
        (task / "kanban.json").write_text(json.dumps(template))
        tasks.append(task)
        cli(workspace, root, task, "sync-progress", task.parent.name, task.name[:5])
    (root / "tasks.json").write_text(json.dumps([str(task) for task in tasks]))
    (root / "selection-smoke").touch()
    persist_fixture(workspace)


def finish(workspace, root, task):
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress").replace("- [ ]", "- [x]"))
    evidence = "PR: N/A — docs-only isolated fixture. Local validation passed; final smoke passed using fixture assertions; Screenshot: not applicable — protocol fixture. Release notes: not required — disposable fixture."
    env = {**os.environ, "PIVAN_HARNESS_RUNTIME_ROOT": str(REPO / "tools/pivan-harness/runtime")}
    subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/kanban_transition.py"), str(task), "--phase", "done", "--next-action", "Canonical finalization", "--evidence", evidence], env=env, check=True, capture_output=True)
    if task.name[:5] == "T0008":
        (task.parent / "INDEX.md").write_text("# Broken disposable index\n")
    cli(workspace, root, task, "task-finalize", str(task), "--close-authorized")
    if task.name[:5] == "T0004":
        wait_file(root / "release-race")


def wait_file(path):
    deadline = time.monotonic() + 100
    while not path.exists():
        if time.monotonic() > deadline:
            raise RuntimeError(f"Fixture release timeout: {path.name}")
        time.sleep(.05)


def create_chain(workspace, root, message):
    tasks = []
    for _ in range(3):
        persist_fixture(workspace)
        result = cli(workspace, root, Path("T0000-planner"), "create-task-stub", "epics/E9999-test-epic", "planner-chain", "--title", "Planner chain", "--json")
        if result.returncode:
            raise RuntimeError("Planner publication failed")
        channel = Path(os.environ["PIVAN_TASK_CREATED_CHANNEL"])
        receipt = max((json.loads(path.read_text()) for path in channel.glob("receipt-*.json")), key=lambda receipt: receipt["sequence"])
        task = workspace / receipt["taskPath"]
        creator = [line for line in (task / "checklist.md").read_text().splitlines() if line.startswith(("**Created by:", "**Created at:"))]
        task_packet(task, creator)
        # Establish the full packet before another publication. An initial zero-cost
        # observation must not race creation of an untracked Kanban file during push.
        template = json.loads((Path(json.loads((root / "tasks.json").read_text())[14]) / "kanban.json").read_text())
        template["planningSessionCostUsd"] = 0
        (task / "kanban.json").write_text(json.dumps(template))
        tasks.append(task)
    for index, task in enumerate(tasks):
        value = json.loads((task / "kanban.json").read_text())
        if index < 2:
            value["successor"] = tasks[index + 1].relative_to(workspace).as_posix()
        (task / "kanban.json").write_text(json.dumps(value))
        if index:
            checklist = task / "checklist.md"
            checklist.write_text(checklist.read_text().replace("## Status: 🟡 Not started", f"## Status: 🟡 Not started\nBlocked by: E9999/{tasks[index-1].name[:5]} — predecessor"))
        cli(workspace, root, task, "sync-progress", task.parent.name, task.name[:5])
    (root / "planner-tasks.json").write_text(json.dumps([str(task) for task in tasks]))
    if "Autostart implementation — captured" in message:
        result = cli(workspace, root, tasks[0], "task-start", str(tasks[0]))
        append(root / "planner-handoff.jsonl", json.loads(result.stdout))
    else:
        append(root / "planner-handoff.jsonl", {"status": "opted-out"})


def execute(workspace, root, session, message):
    if "PIVAN_TASK_CREATED_CHANNEL" in os.environ:
        create_chain(workspace, root, message)
        return
    session_record = root / f"actor-{os.getpid()}.json"
    match = re.search(r"^Task path: (.+)$", message, re.M)
    if match:
        task = Path(match[1])
        session_record.write_text(json.dumps({"task": str(task)}))
        append(root / "workers.jsonl", {"task": str(task), "session": str(session), "pid": os.getpid()})
        (root / (task.name[:5] + "-prompt.txt")).write_text(message)
        deadline = time.monotonic() + 15
        while json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] != "running":
            if time.monotonic() > deadline:
                raise RuntimeError("Dispatcher startup did not complete")
            time.sleep(.05)
        cli(workspace, root, task, "lock", str(task / ".lock"))
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress"))
        if task.name[:5] in HOLD:
            return
        if task.name[:5] == "T0013":
            subprocess.run([sys.executable, str(REPO / "tools/pivan-harness/runtime/agent/kanban_transition.py"), str(task), "--phase", "needs-operator", "--next-action", "QA/manual smoke and Review/PR confirmation required", "--evidence", "Saved successor HITL gates retained; fixture stopped without finalization"], check=True, capture_output=True)
            return
        if task.name[:5] == "T0021":
            wait_file(root / "release-immediate")
        finish(workspace, root, task)
        return
    task = Path(json.loads(session_record.read_text())["task"])
    if message.startswith("Please select-start ") and (root / "selection-smoke").exists():
        data = json.loads(message.removeprefix("Please select-start "))
        target = data["target"]
        arguments = ["task-start", target, "--operator-message", "latest", *data.get("options", [])]
        result = cli(workspace, root, task, *arguments, allow_rejection=True)
        replay = cli(workspace, root, task, *arguments, allow_rejection=True)
        append(root / "selection-results.jsonl", {"target": target, "result": json.loads(result.stdout), "replay": json.loads(replay.stdout)})
    elif message.startswith("Please start "):
        target = message.removeprefix("Please start ").removesuffix(" and keep working here.")
        result = cli(workspace, root, task, "task-start", target, "--operator-message", "latest", allow_rejection=True)
        append(root / "caller-continued.jsonl", {"caller": str(task), "result": json.loads(result.stdout), "stillWorking": True})
    elif message.startswith("Please link "):
        predecessor, successor = message.removeprefix("Please link ").split(" to ")
        path = Path(predecessor) / "kanban.json"
        value = json.loads(path.read_text())
        value["successor"] = Path(successor).relative_to(workspace).as_posix()
        path.write_text(json.dumps(value))
        cli(workspace, root, task, "task-start", predecessor, "--approve-chain", "--operator-message", "latest")
    elif message.startswith("Please revoke "):
        cli(workspace, root, task, "task-start", message.removeprefix("Please revoke "), "--revoke", "--operator-message", "latest")
    elif message == "Please finish this task":
        finish(workspace, root, task)
    else:
        raise RuntimeError("Unknown model-fixture instruction")


if __name__ == "__main__":
    (setup_selection if sys.argv[1] == "--prepare-selection" else setup)(Path(sys.argv[2]).resolve())
