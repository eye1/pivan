"""Actual-app v3 close/notification/successor scenario; only provider transport is substituted."""
import json
import os
from pathlib import Path
import re
import sys
import time

from task_chain_fixture import cli
from task_successor_rpc_driver import setup as setup_base, append, REPO
from task_ready_rpc_driver import persist_fixture


def setup(root):
    setup_base(root)
    workspace = root / "scenario/ws"
    tasks = [Path(p) for p in json.loads((root / "tasks.json").read_text())]
    template = json.loads((tasks[-1] / "kanban.json").read_text())
    template["hitlGates"] = {key: False for key in template["hitlGates"]}
    template.update(schemaVersion=3, phaseDeclaredAt=None,
                    localValidation={"version":2,"legacyFailure":None,"requirements":[],"observations":[]})
    for task in tasks:
        value = dict(template)
        if task == tasks[0]:
            value["successor"] = tasks[1].relative_to(workspace).as_posix()
        (task / "kanban.json").write_text(json.dumps(value))
    from task_delivery_source_fixture import setup as setup_source
    setup_source(root, tasks[0])
    (root / "completion-smoke").touch()
    persist_fixture(workspace)


def execute(workspace, root, session, message):
    task = Path(re.search(r"^Task path: (.+)$", message, re.M)[1])
    assert task.is_relative_to(workspace)
    append(root / "workers.jsonl", {"task": str(task), "session": str(session), "pid": os.getpid()})
    deadline = time.monotonic() + 15
    while json.loads((task / "kanban.json").read_text())["scheduler"]["runState"] != "running":
        if time.monotonic() > deadline:
            raise RuntimeError("Dispatcher startup did not complete")
        time.sleep(.05)
    cli(workspace, root, task, "lock", str(task / ".lock"))
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress").replace("- [ ]", "- [x]"))
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["transitions"].extend([
        {"at": "2026-09-29T12:00:00Z", "phase": "qa", "fromLane": "Coding", "toLane": "QA",
         "reason": "Retained smoke checkpoint", "evidence": f"Checkpoint {i}: résumé/工程; native checks retained",
         "nextAction": "Verify acknowledgment recovery"}
        for i in range(80)
    ])
    path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2))
    cli(workspace, root, task, "kanban-json-validate", str(path))
    assert path.stat().st_size > 16384
    proof_args = []
    source_task = task.name[:5] == "T0001" and (root / "source-integration").exists()
    if source_task:
        from task_delivery_source_fixture import qualify
        proof_args = ["--pr-json", str(qualify(workspace, root, task))]
    else:
        evidence = "PR: N/A — docs-only disposable fixture. Local validation passed; final native smoke passed. Screenshot: not applicable — completion protocol. Release notes: not required — disposable fixture."
        facts = root / (task.name[:5] + "-delivery-facts-input.json")
        facts.write_text(json.dumps({"repositories": {}, "noSource": evidence}))
        cli(workspace, root, task, "task-delivery", "record", str(task), "--facts-file", str(facts))
        if task.name[:5] == "T0002":
            # Seed an explicitly legacy disposable record set. This is fixture
            # input qualification, never live/in-flight migration or adoption.
            (task / "state" / "delivery-facts.json").rename(task / "delivery-facts.json")
    original_worker = json.loads(path.read_text())["scheduler"]
    assert original_worker["runState"] == "running"
    assert json.loads(path.read_text())["schemaVersion"] == 3
    channel = Path(os.environ["PIVAN_TASK_START_CHANNEL"])
    completion = channel / "start-completion.json"
    inject = task.name[:5] in {"T0001", "T0003"}
    if inject:
        completion.mkdir()  # Task-owned obstruction, not a forged completion record.
    result = cli(workspace, root, task, "task-finalize", str(task), "--close-authorized", *proof_args, allow_rejection=inject)
    if not inject:
        assert result.returncode == 0 and "Acknowledgment: published" in result.stdout
        return
    assert result.returncode == 0 and "RESULT: finalized" in result.stdout
    assert "Closure: closed" in result.stdout and "Acknowledgment: pending" in result.stdout
    assert json.loads(path.read_text())["scheduler"] == original_worker
    assert json.loads((task / "state" / "closure.json").read_text())["closure"] == "closed"
    assert (channel / "start-close-tail.json").is_file()
    assert not (task / ".lock").exists()
    assert json.loads(path.read_text())["substate"] == "Complete"
    completion.rmdir()  # Remove only our empty injected obstruction.
    if task.name[:5] == "T0003":
        metadata = json.loads(path.read_text())
        metadata["scheduler"]["stopRequested"] = True
        path.write_text(json.dumps(metadata))
    before = {str(p): p.read_bytes() for p in [checklist, path, task.parent / "INDEX.md", workspace / "README.md"]}
    result = cli(workspace, root, task, "task-finalize", str(task), "--retry-ack", allow_rejection=task.name[:5] == "T0003")
    if task.name[:5] == "T0003":
        assert result.returncode == 3 and not completion.exists()
        disposition = "protected-refusal"
    else:
        assert result.returncode == 0 and "Acknowledgment: published" in result.stdout
        inode = completion.stat().st_ino
        cli(workspace, root, task, "task-finalize", str(task), "--retry-ack")
        assert completion.stat().st_ino == inode
        disposition = "published-idempotently-awaiting-native-settlement"
    assert all(Path(p).read_bytes() == value for p, value in before.items())
    if source_task:
        from task_delivery_source_fixture import cleanup
        cleanup(workspace, root, task)
        assert all(Path(p).read_bytes() == value for p, value in before.items())
    append(root / "completion-evidence.jsonl", {"task": task.name[:5], "metadataBytes": path.stat().st_size,
           "closure": "closed", "initialAck": "pending", "retry": disposition, "taskBytesUnchanged": True})


if __name__ == "__main__":
    setup(Path(sys.argv[1]).resolve())
