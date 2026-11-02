"""Public packaged creation -> attributed completion, without certification.

Only disposable Git remotes are used. Optional report state never becomes an
operation protocol; original bytes and negative mechanical controls survive.
"""
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

from test_rh_create_task_stub import HARNESS_ROOT, git, init_repo_with_remote
from test_attributed_task_completion import public_finalize
import terminal_gate_facts as gates

FILES = ("terminal-evidence.json", "terminal-readiness.json")


def public(workspace, *arguments):
    env = {key: value for key, value in os.environ.items()
           if not key.startswith("PIVAN_TASK_") and key not in {
               "PIVAN_HARNESS_RUNTIME_ROOT", "PIVAN_TERMINAL_READINESS_CAPABILITY"}}
    # Deliberately damaged obsolete app capability must not gate this operation.
    env["PIVAN_TERMINAL_READINESS_CAPABILITY"] = "{obsolete broken capability"
    return subprocess.run([sys.executable, str(HARNESS_ROOT / "cli.py"),
                           "--workspace", str(workspace), *arguments],
                          cwd=workspace, env=env, capture_output=True, text=True, timeout=30)


def publish(tmp_path, route="command"):
    workspace, remote = init_repo_with_remote(tmp_path)
    (workspace / "AGENTS.md").write_text("# Disposable certification retirement fixture\n")
    git(workspace, "add", "AGENTS.md")
    git(workspace, "commit", "-m", "fixture identity")
    git(workspace, "push")
    argv = ["create-task-stub"] if route == "command" else ["run", "agent/rh-create-task-stub.py"]
    created = public(workspace, *argv, "epics/E9999-test-epic", "new-task", "--title", "New task", "--json")
    assert created.returncode == 0, created.stdout + created.stderr
    publication = json.loads(created.stdout)
    task = Path(publication["task_dir"])
    for name in FILES:
        assert not (task / name).exists()
        listed = git(remote, "ls-tree", "--name-only", publication["commit"],
                     "--", str(task.relative_to(workspace) / name))
        assert listed.stdout == ""
    # Descriptive provenance is ordinary metadata, never an evidence participant.
    metadata = json.loads((task / "kanban.json").read_text())
    assert metadata["createdWithPivanVersion"]
    assert "firstImplementationPivanVersion" not in metadata
    assert metadata["scheduler"] is None and metadata["ownerSession"] is None
    assert metadata["currentLane"] == "Intake"
    assert not (task / ".lock").exists()
    return workspace, task


@pytest.mark.parametrize("route", ["command", "compatibility-run"])
def test_packaged_creation_requires_no_evidence_participant(tmp_path, route):
    publish(tmp_path, route)


@pytest.mark.parametrize("dispatcher,reports", [(False, "absent"), (True, "damaged")])
def test_ordinary_public_creation_work_completion_preserves_optional_records(tmp_path, dispatcher, reports):
    workspace, task = publish(tmp_path)
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("creation state:** creating", "creation state:** finalized")
                         .replace("## Status: 🟡 Not started", "## Status: 🟡 In progress")
                         + "\nAccepted fixture completion; tests did not fail. No protected bypass performed.\n")
    created = json.loads((task / "kanban.json").read_text())
    if dispatcher:
        metadata = {**gates.owner("kanban_transition").empty_metadata(), **created}
        metadata.update(currentLane="Coding", substate="Running")
        metadata["scheduler"] = gates.owner("kanban_transition").empty_scheduler()
        metadata["scheduler"].update(runState="failed", lastOutcome="Original failed engineering observation")
        (task / "kanban.json").write_text(json.dumps(metadata))
    if reports != "absent":
        value = {"present": b'{"historical": "retained original"}\n',
                 "damaged": b'{broken legacy record\n',
                 "unknown": b'{"version": 999, "mode": "future"}\n'}[reports]
        for name in FILES:
            (task / name).write_bytes(value)
    before = {name: (task / name).read_bytes() for name in FILES if (task / name).exists()}
    result = public_finalize(workspace, task, "--close-authorized", "--judgment", "Accept fixture lifecycle; retain original observations")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "## Status: ✅ Done" in checklist.read_text()
    for name in FILES:
        assert (task / name).read_bytes() == before[name] if name in before else not (task / name).exists()
    if dispatcher:
        after = json.loads((task / "kanban.json").read_text())
        assert after["currentLane"] == "Done"
        assert after["scheduler"] == metadata["scheduler"]
    else:
        after = json.loads((task / "kanban.json").read_text())
        assert after["currentLane"] == "Done"
        assert after["scheduler"] is None
    assert after["createdWithPivanVersion"] == created["createdWithPivanVersion"]
    assert "firstImplementationPivanVersion" not in after


def test_new_task_foreign_writer_refusal_preserves_reports_and_packet(tmp_path):
    workspace, task = publish(tmp_path)
    (task / ".lock").write_text(json.dumps({"owner": "another-worker", "started": "2026-10-08T06:00:00Z"}))
    (task / FILES[0]).write_bytes(b'{original damaged report\n')
    before = {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode != 0
    assert "another-worker" in result.stdout + result.stderr
    assert {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()} == before
