from __future__ import annotations

import importlib.util
import json
import os
import shutil
import sys
from pathlib import Path

import pytest

from harness_kit import executable, git, isolated_env, run
from test_rh_task_finalize import HARNESS_ROOT, add_dependent_task, make_workspace


FRICTION_MARKDOWN = "### 2026-12-09 10:00 — Visible\r\n```\r\n### 2026-12-09 10:01 — Hidden\r\n```\r\n".encode("utf-8")


@pytest.fixture(params=["direct-git", "source-adapter"])
def dispatch_fixture(tmp_path, request):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    poison = tmp_path / "ambient bin"
    shim = executable(poison / "python3", 'printf "ambient python3 invoked\\n" >> "$PYTHON_POISON_LOG"\nexit 97\n')
    selected = tmp_path / "selected python with spaces"
    selected.symlink_to(sys.executable)
    audit = tmp_path / "audit"
    audit.mkdir()
    (audit / "sitecustomize.py").write_text(
        "import json, os, sys\n"
        "with open(os.environ['PYTHON_IDENTITY_LOG'], 'a') as log:\n"
        "    log.write(json.dumps({'python': sys.executable, 'argv': sys.argv, 'path': os.environ['PATH']}) + '\\n')\n"
    )
    env = {key: value for key, value in isolated_env().items() if not key.startswith("GIT_")}
    env.update({
        "PATH": str(poison) + os.pathsep + os.environ.get("PATH", ""),
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHON_POISON_LOG": str(tmp_path / "poison.log"),
        "PIVAN_HARNESS_PYTHON": str(shim),
        "HOME": str(tmp_path),
        "GIT_CONFIG_NOSYSTEM": "1",
    })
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
    git(root, "init", env=env)
    git(root, "config", "user.name", "tester", env=env)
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
    return run([selected, *command, task, *args], cwd=root, env=env, timeout=30)


def assert_identity(fixture, *, registrar_path=None):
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
    scripts = [Path(entry["argv"][0]) for entry in entries]
    if registrar_path is not None:
        assert [path.resolve() for path in scripts if path.name == registrar_path.name] == [registrar_path.resolve()]
    return [path.name for path in scripts]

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
    package = package_root(tmp_path, layout)
    result = run_finalizer(dispatch_fixture, package, task, entrypoint,
                           "--close-authorized", "--pr-json", str(pr))
    assert result.returncode == 0, result.stdout + result.stderr
    assert "RESULT: finalized" in result.stdout
    assert "Friction entries: 0" in result.stdout.splitlines()
    assert not (task / ".lock").exists()
    assert (dependent / ".lock").read_text() == '{"owner": "another-worker"}\n'
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert "100%" in (task.parent / "INDEX.md").read_text()
    assert "✅ Done" in (task.parent / "INDEX.md").read_text()
    assert "Blocked by:" not in (dependent / "checklist.md").read_text()
    assert "🟡 Not started" in (dependent.parent / "INDEX.md").read_text()
    registrar = package / "runtime/agent/rh-kanban-remote-ci.py" if kanban else None
    helpers = assert_identity(dispatch_fixture, registrar_path=registrar)
    assert helpers.count("rh-checklist.py") == 2
    assert helpers.count("rh-sync-progress.py") == 2
    assert ("rh-kanban-remote-ci.py" in helpers) == kanban
    if kanban:
        assert json.loads((channel / "start-completion.json").read_text()) == binding
        metadata = json.loads((task / "kanban.json").read_text())
        assert metadata["currentLane"] == "Done"
        assert metadata["substate"] == "Complete"
        assert "remoteCi" not in metadata
        state = json.loads((root / '.git/pivan-branch-health/state.json').read_text())
        assert list(state['repositories']) == ['example-org/fixture']
        contexts = list(state['tasks'].values())
        assert len(contexts) == 1 and contexts[0]['pr'] == 12
        assert contexts[0]['kind'] == 'delivery' and contexts[0]['revision'] == 'a' * 40
        assert contexts[0]['result'] is None

@pytest.mark.parametrize("dispatch_fixture", ["direct-git"], indirect=True)
@pytest.mark.parametrize("failure,expected", [
    ("authorization", "needs-operator"), ("foreign-lock", "blocked"),
    ("checklist", "failed"), ("sync", "finalized-partial"), ("dependent-sync", "finalized-partial"),
    ("registration", "finalized-partial"),
])
def test_selected_python_preserves_close_refusals(tmp_path, dispatch_fixture, failure, expected):
    root, _, _ = dispatch_fixture
    task = make_workspace(root, malformed_index=failure == "sync")
    friction = task / "friction.md"
    friction.write_bytes(FRICTION_MARKDOWN)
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
    if expected == "finalized-partial":
        assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
        assert "Lifecycle persisted: yes" in result.stdout
        assert "Friction entries: 1" in result.stdout.splitlines()
    else:
        assert "Friction entries:" not in result.stdout
        assert (task / "checklist.md").read_bytes() == before_checklist
    assert friction.read_bytes() == FRICTION_MARKDOWN
    if failure == "foreign-lock":
        assert "owned by another-worker" in result.stdout
    assert_identity(dispatch_fixture)


def record_session(task, path):
    board = task / "kanban.json"
    metadata = json.loads(board.read_text())
    metadata["scheduler"]["piSessionPath"] = path
    board.write_text(json.dumps(metadata, indent=2) + "\n")


def session_file(tmp_path):
    rows = [
        {"type": "session"},
        {"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "name": "read", "arguments": {"path": "/a"}}]}},
        {"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "name": "bash", "arguments": {"command": "pytest -q"}}]}},
        {"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "name": "bash", "arguments": {"command": "bash scripts/launch_dev_smoke.sh"}}]}},
        {"type": "message", "message": {"role": "assistant", "content": [{"type": "text", "text": "ok"}]}},
        {"type": "message", "message": {"role": "assistant", "content": [{"type": "toolCall", "name": "bash", "arguments": {"command": "git push"}}]}},
    ]
    path = tmp_path / "session.jsonl"
    path.write_text("".join(json.dumps(row) + "\n" for row in rows) + '{"type":"message","message":{"role":"assistant","con')
    return path


LLM_TURNS = "LLM turns: 5 — Implementation 1 · Checks 1 · Smoke 2 · CI and delivery 1"


@pytest.mark.parametrize("dispatch_fixture", ["direct-git"], indirect=True)
@pytest.mark.parametrize("failure,line", [
    ("none", LLM_TURNS), ("registration", LLM_TURNS), ("unrecorded", "LLM turns: unavailable"),
    ("missing", "LLM turns: unavailable"),
])
def test_close_reports_llm_turns_from_the_recorded_session(tmp_path, dispatch_fixture, failure, line):
    root, _, _ = dispatch_fixture
    task = make_workspace(root)
    session = session_file(tmp_path)
    if failure != "unrecorded":
        record_session(task, str(tmp_path / "gone.jsonl" if failure == "missing" else session))
    args = ["--close-authorized"]
    if failure == "registration":
        pr = tmp_path / "invalid merged pr.json"
        pr.write_text('{"state": "MERGED", "url": "invalid"}\n')
        args += ["--pr-json", str(pr)]
    before = session.read_bytes()

    result = run_finalizer(dispatch_fixture, HARNESS_ROOT, task, "cli", *args)

    assert result.returncode == (2 if failure == "registration" else 0), result.stdout + result.stderr
    assert line in result.stdout.splitlines()
    assert session.read_bytes() == before

    if failure == "none":
        again = run_finalizer(dispatch_fixture, HARNESS_ROOT, task, "cli", *args)
        assert "Lifecycle preexisting: yes" in again.stdout.splitlines()
        assert line in again.stdout.splitlines()


@pytest.mark.parametrize("dispatch_fixture", ["direct-git"], indirect=True)
@pytest.mark.parametrize("failure", ["authorization", "foreign-lock"])
def test_refused_close_prints_no_llm_turn_line(tmp_path, dispatch_fixture, failure):
    root, _, _ = dispatch_fixture
    task = make_workspace(root)
    record_session(task, str(session_file(tmp_path)))
    if failure == "foreign-lock":
        (task / ".lock").write_text('{"owner": "another-worker"}\n')
    args = [] if failure == "authorization" else ["--close-authorized"]
    result = run_finalizer(dispatch_fixture, HARNESS_ROOT, task, "cli", *args)
    assert "LLM turns" not in result.stdout


@pytest.mark.parametrize("dispatch_fixture", ["direct-git"], indirect=True)
@pytest.mark.parametrize("friction_bytes,expected", [
    pytest.param(FRICTION_MARKDOWN, "1", id="valid-friction"),
    pytest.param(b"\xff", "unavailable", id="invalid-utf8"),
])
def test_already_done_reports_current_friction_without_mutating_it(dispatch_fixture, friction_bytes, expected):
    root, _, _ = dispatch_fixture
    task = make_workspace(root)
    args = (dispatch_fixture, HARNESS_ROOT, task, "cli", "--close-authorized")
    first_close = run_finalizer(*args)
    assert first_close.returncode == 0, first_close.stdout + first_close.stderr
    checklist = (task / "checklist.md").read_bytes()
    friction = task / "friction.md"
    friction.write_bytes(friction_bytes)

    result = run_finalizer(*args)

    assert result.returncode == 0, result.stdout + result.stderr
    assert "Lifecycle preexisting: yes" in result.stdout.splitlines()
    assert f"Friction entries: {expected}" in result.stdout.splitlines()
    assert friction.read_bytes() == friction_bytes
    assert (task / "checklist.md").read_bytes() == checklist
