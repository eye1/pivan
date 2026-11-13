"""Subprocess regressions for the finalizer's selected-interpreter boundary."""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from test_rh_task_finalize import HARNESS_ROOT, add_dependent_task, make_workspace


@pytest.fixture(params=["direct-git", "source-adapter"])
def dispatch_fixture(tmp_path, request):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    poison = tmp_path / "ambient bin"
    poison.mkdir()
    shim = poison / "python3"
    shim.write_text('#!/bin/sh\nprintf "ambient python3 invoked\\n" >> "$PYTHON_POISON_LOG"\nexit 97\n')
    shim.chmod(0o755)
    selected = tmp_path / "selected python with spaces"
    selected.symlink_to(sys.executable)
    audit = tmp_path / "audit"
    audit.mkdir()
    (audit / "sitecustomize.py").write_text(
        "import json, os, sys\n"
        "with open(os.environ['PYTHON_IDENTITY_LOG'], 'a') as log:\n"
        "    log.write(json.dumps({'python': sys.executable, 'argv': sys.argv, 'path': os.environ['PATH']}) + '\\n')\n"
    )
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("PIVAN_", "GIT_")) and key != "BASH_ENV"}
    env.update({
        "PATH": str(poison) + os.pathsep + os.environ.get("PATH", ""),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHON_POISON_LOG": str(tmp_path / "poison.log"),
        # Deliberately stale: the running interpreter, not an override, owns identity.
        "PIVAN_HARNESS_PYTHON": str(shim),
        "HOME": str(tmp_path),
        "GIT_CONFIG_NOSYSTEM": "1",
    })
    # Test the same direct/wrapped Git paths locally and on hosted Linux. Do
    # not let an older installed GUI adapter stand in for this branch's source.
    policy = HARNESS_ROOT / "managed_tools.py"
    spec = importlib.util.spec_from_file_location("fixture_managed_tools", policy)
    tools = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tools)
    git_bin = tmp_path / "pivan-git-tools-fixture"
    git_bin.mkdir()
    if request.param == "direct-git":
        (git_bin / "git").symlink_to(tools.select("git")["path"])
    else:
        tools.write_adapters(git_bin, policy, str(selected))
    env["PATH"] = str(git_bin) + os.pathsep + env["PATH"]
    subprocess.run(["git", "init", str(root)], env=env, check=True, capture_output=True)
    subprocess.run(["git", "-C", str(root), "config", "user.name", "tester"],
                   env=env, check=True, capture_output=True)
    # Audit the finalizer process tree, not fixture setup. Local Git may be an
    # installed Python-backed adapter; hosted Git is typically a direct binary.
    # Keep every audit entry/identity assertion once the subject is invoked.
    env.update(PYTHONPATH=str(audit), PYTHON_IDENTITY_LOG=str(tmp_path / "identity.jsonl"))
    return root, selected, env


def package_root(tmp_path, layout):
    if layout == "source":
        return HARNESS_ROOT
    package = tmp_path / "installed package with spaces"
    shutil.copytree(HARNESS_ROOT / "runtime", package / "runtime",
                    ignore=shutil.ignore_patterns("__pycache__"))
    for module in HARNESS_ROOT.glob("*.py"):
        shutil.copy2(module, package / module.name)
    (package / "VERSION").write_text("9.9.9\n")
    return package


def run_finalizer(fixture, package, task, entrypoint, *args):
    root, selected, env = fixture
    env = {**env, "PIVAN_HARNESS_RUNTIME_ROOT": str(package / "runtime")}
    if entrypoint == "cli":
        command = [str(package / "cli.py"), "--workspace", str(root), "task-finalize"]
    else:
        command = [str(package / "runtime/agent/rh-task-finalize.py")]
    return subprocess.run([str(selected), *command, str(task), *args], cwd=root,
                          env=env, text=True, capture_output=True, check=False, timeout=30)


def assert_identity(fixture):
    _, selected, env = fixture
    assert not Path(env["PYTHON_POISON_LOG"]).exists()
    entries = [json.loads(line) for line in Path(env["PYTHON_IDENTITY_LOG"]).read_text().splitlines()]
    assert entries
    assert all(entry["python"] == str(selected) for entry in entries)
    for entry in entries:
        if entry["path"] != env["PATH"]:
            adapter, remaining = entry["path"].split(os.pathsep, 1)
            assert Path(adapter).name.startswith("pivan-git-tools-")
            assert remaining == env["PATH"], "unrelated PATH ordering must remain intact"
    return [Path(entry["argv"][0]).name for entry in entries]


# Interpreter selection is orthogonal to layout/entrypoint/metadata. Keep both
# real Git routes with each boundary represented, not their full cross-product.
@pytest.mark.parametrize("layout,entrypoint,kanban", [
    ("source", "direct", False), ("package", "cli", True),
])
def test_selected_python_closes_and_syncs_with_poisoned_path(tmp_path, dispatch_fixture, layout, entrypoint, kanban):
    root, _, _ = dispatch_fixture
    task = make_workspace(root, kanban=kanban,
                          evidence="PR #12 merged; local CI/build validation passed; final smoke passed; Release notes: fragment added.")
    if kanban:
        from fixtures.task_completion_workspace import add_metadata_history
        metadata = add_metadata_history(task)
        metadata["scheduler"]["piSessionPath"] = "/synthetic/selected-python.jsonl"
        (task / "kanban.json").write_text(json.dumps(metadata))
        channel = root / "synthetic-channel"
        channel.mkdir()
        binding = {"schemaVersion": 1, "workspaceRoot": str(root), "rpcSessionId": "synthetic-rpc",
                   "taskPath": str(task), "runId": metadata["scheduler"]["runId"],
                   "sessionPath": metadata["scheduler"]["piSessionPath"]}
        (channel / "start-context.json").write_text(json.dumps(binding))
        dispatch_fixture[2]["PIVAN_TASK_START_CHANNEL"] = str(channel)
    # Package/source runtime routing must not rely on legacy workspace scripts.
    shutil.rmtree(root / "scripts")
    dependent = add_dependent_task(root, blockers=["E9999/T0999 — prerequisite"])
    (dependent / ".lock").write_text('{"owner": "another-worker"}\n')
    pr = tmp_path / "merged pr.json"
    pr.write_text(json.dumps({
        "number": 12, "url": "https://github.com/example-org/fixture/pull/12",
        "state": "MERGED", "headRefName": "feature", "baseRefName": "main",
        "mergeCommit": {"oid": "a" * 40},
        "body": f"## Pivan task\n- Checklist: {task / 'checklist.md'}",
        "statusCheckRollup": [{"name": "Tests", "workflowName": "CI",
                               "status": "COMPLETED", "conclusion": "SUCCESS"}],
    }))
    result = run_finalizer(dispatch_fixture, package_root(tmp_path, layout), task, entrypoint,
                           "--close-authorized", "--pr-json", str(pr))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "RESULT: finalized" in result.stdout
    assert not (task / ".lock").exists()
    assert (dependent / ".lock").read_text() == '{"owner": "another-worker"}\n'
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert "100%" in (task.parent / "INDEX.md").read_text()
    assert "✅ Done" in (task.parent / "INDEX.md").read_text()
    assert "Blocked by:" not in (dependent / "checklist.md").read_text()
    assert "🟡 Not started" in (dependent.parent / "INDEX.md").read_text()
    helpers = assert_identity(dispatch_fixture)
    assert helpers.count("rh-checklist.py") == 2
    assert helpers.count("rh-sync-progress.py") == 2
    assert "rh-kanban-terminal-state.py" not in helpers
    assert ("rh-kanban-remote-ci.py" in helpers) == kanban
    if kanban:
        assert json.loads((channel / "start-completion.json").read_text()) == binding
        metadata = json.loads((task / "kanban.json").read_text())
        assert metadata["currentLane"] == "Done"
        assert metadata["substate"] == "Complete"
        assert "remoteCi" not in metadata  # Ordinary completion creates no task alarm.
        state = json.loads((root / '.git/pivan-branch-health/state.json').read_text())
        assert list(state['repositories']) == ['example-org/fixture']
        contexts = list(state['tasks'].values())
        assert len(contexts) == 1 and contexts[0]['pr'] == 12
        assert contexts[0]['kind'] == 'delivery' and contexts[0]['revision'] == 'a' * 40
        assert contexts[0]['result'] is None  # Enrollment is not provider proof.


# Each refusal keeps the actual selected interpreter/child/partial-effect proof.
# Repeating all six with a Git adapter adds no distinct failure-dispatch behavior;
# both real Git routes remain in the successful boundary cases above.
@pytest.mark.parametrize("dispatch_fixture", ["direct-git"], indirect=True)
@pytest.mark.parametrize("failure,expected", [
    ("authorization", "needs-operator"), ("foreign-lock", "blocked"),
    ("checklist", "failed"), ("sync", "finalized-partial"), ("dependent-sync", "finalized-partial"),
    ("registration", "finalized-partial"),
])
def test_selected_python_preserves_close_refusals(tmp_path, dispatch_fixture, failure, expected):
    root, _, _ = dispatch_fixture
    task = make_workspace(root, phase_box=" " if failure == "unchecked" else "x",
                          malformed_index=failure == "sync",
                          substate="PR open" if failure == "terminal" else "Done evidence pending",
                          evidence="PR #12 open; approval required." if failure == "terminal" else "PR #12 merged; final smoke passed.")
    if failure == "foreign-lock":
        (task / ".lock").write_text('{"owner": "another-worker"}\n')
    if failure == "checklist":
        (task / "checklist.md").write_text("# invalid checklist\n")
    if failure == "dependent-sync":
        add_dependent_task(root, blockers=["E9999/T0999 — prerequisite"], malformed_index=True)
    before_lock = (task / ".lock").read_bytes()
    before_checklist = (task / "checklist.md").read_bytes()
    args = [] if failure == "authorization" else ["--close-authorized"]
    if failure == "registration":
        pr = tmp_path / "invalid merged pr.json"
        pr.write_text('{"state": "MERGED", "url": "invalid"}\n')
        args += ["--pr-json", str(pr)]
    result = run_finalizer(dispatch_fixture, package_root(tmp_path, "package"), task, "cli", *args)
    assert result.returncode == (2 if expected in {"needs-operator", "finalized-partial"} else 3), result.stdout + result.stderr
    assert f"RESULT: {expected}" in result.stdout
    assert (task / ".lock").read_bytes() == before_lock
    if expected != "finalized-partial":
        assert (task / "checklist.md").read_bytes() == before_checklist
    assert_identity(dispatch_fixture)


# The checklist reminder is read before lifecycle is written and printed after
# the unchanged RESULT block; it never changes the outcome or exit code.
@pytest.mark.parametrize("dispatch_fixture", ["direct-git"], indirect=True)
@pytest.mark.parametrize("status,phase_box,expected", [
    ("🟡 In progress", " ", ["CHECKLIST: 0/1 ticked; next 1/1", "WARN: 1 checklist item(s) remain unchecked"]),
    ("🟡 In progress", "x", ["CHECKLIST: 1/1 ticked; all items ticked"]),
    ("🟡 Not started", " ", []),
])
def test_finalize_prints_advisory_reminder_without_changing_result(tmp_path, dispatch_fixture, status, phase_box, expected):
    root, _, _ = dispatch_fixture
    task = make_workspace(root, status=status, phase_box=phase_box)
    result = run_finalizer(dispatch_fixture, package_root(tmp_path, "source"), task, "direct", "--close-authorized")
    assert result.returncode == 0, result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert lines[0] == "RESULT: finalized"
    tail = lines[len(lines) - len(expected):] if expected else []
    assert [line for line in lines if line.startswith(("CHECKLIST:", "WARN:"))] == tail
    for line, prefix in zip(tail, expected):
        assert line.startswith(prefix)
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert f"[{phase_box}] Fixture work complete" in (task / "checklist.md").read_text()
