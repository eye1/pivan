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

from test_rh_task_finalize import HARNESS_ROOT, add_dependent_task, make_delivery_workspace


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
           if not key.startswith(("PIVAN_", "GIT_")) and key not in ("BASH_ENV", "PI_SESSION_FILE")}
    # Disposable interpreter fixture has no native session. Never inherit the
    # live GUI actor; current-writer mismatch refusal is independently protected.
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


@pytest.mark.parametrize("layout", ["source", "package"])
@pytest.mark.parametrize("entrypoint", ["direct", "cli"])
@pytest.mark.parametrize("kanban", [False, True])
def test_selected_python_closes_and_syncs_with_poisoned_path(tmp_path, dispatch_fixture, layout, entrypoint, kanban):
    root, _, _ = dispatch_fixture
    task = make_delivery_workspace(root, scheduler=kanban)
    # Package/source runtime routing must not rely on legacy workspace scripts.
    shutil.rmtree(root / "scripts")
    dependent = add_dependent_task(root, blockers=["E9999/T0999 — prerequisite"])
    (dependent / ".lock").write_text('{"owner": "another-worker"}\n')
    # Text-only scope: actual selected-interpreter effects, no synthetic PR
    # standing in for source proof. Real Git/provider proof has its own corpus.
    result = run_finalizer(dispatch_fixture, package_root(tmp_path, layout), task, entrypoint,
                           "--close-authorized")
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
    assert helpers.count("rh-checklist.py") == 3
    assert helpers.count("rh-sync-progress.py") == 2
    assert "rh-kanban-terminal-state.py" not in helpers
    assert "rh-kanban-remote-ci.py" not in helpers
    metadata = json.loads((task / "kanban.json").read_text())
    assert metadata["currentLane"] == "Done" and metadata["substate"] == "Complete"
    assert metadata["scheduler"] is None if not kanban else metadata["scheduler"]["runState"] == "running"
    assert json.loads((task / "closure.json").read_text())["closure"] == "closed"


def test_selected_python_never_waives_foreign_native_writer(dispatch_fixture, tmp_path):
    root, _, env = dispatch_fixture
    task = make_delivery_workspace(root)
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["scheduler"]["piSessionPath"] = "/fixture/owner.jsonl"
    path.write_text(json.dumps(metadata))
    env["PI_SESSION_FILE"] = "/fixture/foreign.jsonl"
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = run_finalizer(dispatch_fixture, package_root(tmp_path, "package"), task, "cli", "--close-authorized")
    assert result.returncode == 3 and "Current writer session differs" in result.stdout
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == before
    assert_identity(dispatch_fixture)


@pytest.mark.parametrize("failure,expected", [
    ("authorization", "needs-operator"), ("foreign-lock", "blocked"),
    ("unchecked", "blocked"), ("selected-human-gate", "blocked"),
    ("checklist", "failed"), ("sync", "failed"), ("dependent-sync", "failed"),
    ("missing-facts", "blocked"),
])
def test_selected_python_preserves_close_refusals(tmp_path, dispatch_fixture, failure, expected):
    root, _, _ = dispatch_fixture
    task = make_delivery_workspace(root, phase_box=" " if failure == "unchecked" else "x",
                                   malformed_index=failure == "sync")
    if failure == "selected-human-gate":
        path = task / "kanban.json"
        metadata = json.loads(path.read_text())
        metadata["hitlGates"]["qaManualSmoke"] = True
        path.write_text(json.dumps(metadata))
    if failure == "foreign-lock":
        (task / ".lock").write_text('{"owner": "another-worker"}\n')
    if failure == "checklist":
        (task / "checklist.md").write_text("# invalid checklist\n")
    if failure == "dependent-sync":
        add_dependent_task(root, blockers=["E9999/T0999 — prerequisite"], malformed_index=True)
    before_lock = (task / ".lock").read_bytes()
    before_checklist = (task / "checklist.md").read_bytes()
    args = [] if failure == "authorization" else ["--close-authorized"]
    if failure == "missing-facts":
        (task / "delivery-facts.json").unlink()
    result = run_finalizer(dispatch_fixture, package_root(tmp_path, "package"), task, "cli", *args)
    assert result.returncode == (2 if expected == "needs-operator" else 3), result.stdout + result.stderr
    assert f"RESULT: {expected}" in result.stdout
    assert (task / ".lock").read_bytes() == before_lock
    if failure not in {"sync", "dependent-sync"}:
        assert (task / "checklist.md").read_bytes() == before_checklist
    assert_identity(dispatch_fixture)
