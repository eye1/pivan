import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from agent.harness_kit import build_task, build_workspace, cli


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
LEFT = chr(0x2190)
RIGHT = chr(0x2192)
DASH = chr(0x2014)
YELLOW = chr(0x1F7E1)
BLUE = chr(0x1F535)
FULL = chr(0x25A0)
EMPTY = chr(0x25A1)


def bar(percent: int) -> str:
    filled = round(percent / 10)
    return f"{FULL * filled}{EMPTY * (10 - filled)} {percent:3d}%"


def run(args, cwd: Path, env=None):
    if env is None:
        env = os.environ.copy()
        env.pop("GITHUB_ACTIONS", None)
        env.pop("RH_GENERATED_PROGRESS_WRITEBACK", None)
    else:
        env = dict(env)
    env.pop("BASH_ENV", None)
    env.pop("ENV", None)
    env["PIVAN_WORKSPACE_ROOT"] = str(cwd)
    env["PIVAN_HARNESS_RUNTIME_ROOT"] = str(cwd / "scripts")
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True, env=env)


def phase_work(percent: int) -> str:
    return "\n".join(f"- [{'x' if i < percent else ' '}] Work {i}" for i in range(100)) + "\n"


def change_completed_work(checklist: Path, percent: int) -> None:
    checklist.write_text(checklist.read_text().replace(phase_work(10), phase_work(percent)))


def write_checklist(epic: Path, task_dir: str, epic_slug: str, status: str, progress: str) -> None:
    version_dir = epic / task_dir
    version_dir.mkdir(parents=True, exist_ok=True)
    task_id = task_dir.split("-", 1)[0]
    version_dir.joinpath("checklist.md").write_text(
        f"# Task {task_id} {DASH} Test Task\n"
        f"{LEFT} [{epic_slug}](../INDEX.md)\n"
        f"{RIGHT} [plan](plan.md) · [trace](trace.md)\n\n"
        f"## Status: {status}\n"
        f"**Epic:** {epic_slug}\n"
        "**Created at:** 2026-07-16T13:45:00Z\n"
        f"**Progress:** {progress}\n\n"
        "## 👉 What's left\n\n"
        "1. Continue the task.\n\n"
        "## Goal\n\n"
        "Test task.\n\n"
        "## Phases\n\n"
        f"### Phase 1 {DASH} Test\n"
        + phase_work(int(progress.split()[-1].rstrip('%')))
    )
    version_dir.joinpath("plan.md").write_text(f"{LEFT} [checklist](checklist.md)\n\n# Plan\n")
    version_dir.joinpath("trace.md").write_text(f"{LEFT} [checklist](checklist.md)\n\n# Trace\n")


def write_kanban(task: Path, *, lane: str = "Coding", run_state: str = "running", substate: str = "Running") -> None:
    task.joinpath("kanban.json").write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "classification": {"workType": "test", "area": "kanban"},
                "modeType": "Dispatcher-managed",
                "autonomyLevel": "A3",
                "ownerSession": None,
                "lastUpdated": "2026-07-16T13:45:00Z",
                "allowedActions": [],
                "forbiddenActions": [],
                "timeBudget": None,
                "stopConditions": [],
                "lanePersona": None,
                "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
                "currentLane": lane,
                "substate": substate,
                "returnCount": 0,
                "targetReturnLane": None,
                "repositories": [],
                "guardrails": [],
                "handoffNextAction": "continue",
                "handoffResumePrompt": None,
                "handoffEvidence": "test",
                "transitions": [],
                "pushback": None,
                "scheduler": {
                    "runState": run_state,
                    "runId": "test-run",
                    "attempt": 1,
                    "controller": "test",
                    "taskPath": str(task),
                    "version": None,
                    "piSession": None,
                    "piSessionName": None,
                    "piSessionPath": None,
                    "continuationOf": None,
                    "executionModel": None,
                    "sessionCostUsd": None,
                    "started": "2026-07-16T13:45:00Z",
                    "deadline": None,
                    "lastHeartbeat": "2026-07-16T13:45:00Z",
                    "pauseRequested": None,
                    "stopRequested": None,
                    "stopReason": None,
                    "lastOutcome": None,
                },
                "warnings": [],
                "historicalExecutionEvidence": [],
            },
            indent=2,
        )
        + "\n"
    )


def write_index(epic: Path, rows: list[str]) -> None:
    epic.mkdir(parents=True, exist_ok=True)
    epic.joinpath("INDEX.md").write_text(
        f"{LEFT} [README](../../README.md)\n\n"
        f"# {epic.name} {DASH} Task Index\n\n"
        "| # | Slug | Progress | Status |\n"
        "|---|---|---|---|\n"
        + "\n".join(rows)
        + "\n"
    )
    epic.joinpath("epic.md").write_text(f"# {epic.name}\n\n**Status:** {BLUE} Active {DASH} ongoing\n")


def write_workspace(ws: Path) -> None:
    (ws / "scripts" / "ci").mkdir(parents=True)
    (ws / "scripts" / "agent").mkdir(parents=True)
    shutil.copy2(HARNESS_ROOT / "runtime" / "ci" / "validate-harness.sh", ws / "scripts" / "ci" / "validate-harness.sh")
    shutil.copy2(HARNESS_ROOT / "runtime" / "ci" / "resolve_scope.py", ws / "scripts" / "ci" / "resolve_scope.py")
    for name in [
        "atomic_write.py",
        "rh-index-audit.py",
        "task_index_audit.py",
        "task_index_rules.py",
        "task_index_checklist.py",
        "task_ids.py",
        "caller_paths.py",
        "checklist_progress.py",
        "checklist_dependencies.py",
        "checklist_rules.py",
        "task_scratch.py",
        "scratch_layout.py",
        "rh-validate-harness.py",
        "harness_validation.py",
        "harness_validation_io.py",
        "harness_validation_rules.py",
        "repo_catalog.py",
        "repo_catalog_rules.py",
        "ci_expectation_rules.py",
        "repo_ci_expectations.py",
        "git_probe.py",
        "rh-checklist.py",
        "rh-kanban-json-validate.py",
        "kanban_validation.py",
        "kanban_validation_rules.py",
        "kanban_validation_files.py",
        "kanban_schema.py",
        "kanban_schema_runtime.py",
        "kanban_terminal_verification.py",
        "kanban_classification.py",
    ]:
        shutil.copy2(HARNESS_ROOT / "runtime" / "agent" / name, ws / "scripts" / "agent" / name)

    for rel in [
        "task/SKILL.md",
        "task/task-state.md",
        "task/task-lifecycle.md",
        "epic/SKILL.md",
        "resolve-conflicts/SKILL.md",
    ]:
        path = ws / ".agents" / "skills" / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("# skill\n")
    for rel in ["rh-hygiene.md"]:
        path = ws / ".agents" / "commands" / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("# command\n")
    (ws / "AGENTS.md").write_text("# agents\n")
    (ws / "README.md").write_text(
        "# Pivan\n\n"
        "## Ongoing\n\n"
        "| Epic | Notes | Status |\n"
        "|---|---|---|\n"
        f"| [E9999-test-epic](epics/E9999-test-epic/INDEX.md) | Test | {BLUE} Active {DASH} ongoing |\n"
        f"| [E9998-other-epic](epics/E9998-other-epic/INDEX.md) | Test | {BLUE} Active {DASH} ongoing |\n"
    )


def init_git(ws: Path) -> None:
    run(["git", "init", "-b", "main"], cwd=ws)
    run(["git", "config", "user.email", "test@example.com"], cwd=ws)
    run(["git", "config", "user.name", "Test User"], cwd=ws)
    run(["git", "add", "."], cwd=ws)
    result = run(["git", "commit", "-m", "initial"], cwd=ws)
    assert result.returncode == 0, result.stderr


def prepare_workspace(tmp_path: Path) -> Path:
    ws = tmp_path / "ws"
    ws.mkdir()
    write_workspace(ws)
    epic = ws / "epics" / "E9999-test-epic"
    write_checklist(epic, "T0001-one", "E9999-test-epic", f"{YELLOW} In progress", bar(10))
    write_index(
        epic,
        [f"| T0001 | [one](T0001-one/checklist.md) | {bar(10)} | {YELLOW} In progress |"],
    )
    other = ws / "epics" / "E9998-other-epic"
    write_checklist(other, "T0001-other", "E9998-other-epic", f"{YELLOW} In progress", bar(10))
    write_index(
        other,
        [f"| T0001 | [other](T0001-other/checklist.md) | {bar(0)} | {YELLOW} Not started |"],
    )
    init_git(ws)
    return ws


@pytest.mark.parametrize("noise,scoped,case", [
    (False, False, "migrated-v1"), (True, True, "migrated-v1"),
    (False, True, "legacy"), (True, False, "nonterminal"),
])
def test_aggregate_supported_validation_and_legacy_refusal_are_read_only(tmp_path, monkeypatch, noise, scoped, case):
    monkeypatch.setenv("PYTHONDONTWRITEBYTECODE", "1")
    ws = prepare_workspace(tmp_path)
    other = ws / "epics/E9998-other-epic"
    write_index(other, [f"| T0001 | [other](T0001-other/checklist.md) | {bar(10)} | {YELLOW} In progress |"])
    epic = ws / "epics/E9999-test-epic"
    live = epic / "T0001-one"
    write_kanban(live)
    live_value = json.loads((live / "kanban.json").read_text())
    live_value["remoteCi"] = {"activeRequests": [], "runHistory": [{
        "runId": 1, "attempt": 1, "runUrl": None,
        "repository": {"label": "pivan", "owner": "example", "name": "pivan"},
        "workflow": {"name": "CI", "path": None, "id": None}, "branch": "feature", "headSha": "b" * 40,
        "status": "completed", "conclusion": "success", "observedAt": "2026-07-16T13:45:00Z",
        "requestIds": ["request"], "epicId": "E9999", "taskId": "T0001", "checks": [],
        "coverage": {"version": 1, "requiredSha": "b" * 40, "createdAt": "2026-07-16T13:45:00Z", "requiredChecks": ["Tests"]},
    }]}
    (live / "kanban.json").write_text(json.dumps(live_value, indent=2) + "\n")
    rows = []
    for version in (2, 3):
        task_name = f"T000{version}-history"
        write_checklist(epic, task_name, epic.name, "✅ Done", bar(100))
        task = epic / task_name
        write_kanban(task, lane="Done", run_state="running", substate="Complete")
        path = task / "kanban.json"
        value = json.loads(path.read_text())
        if case != "migrated-v1":
            value["schemaVersion"] = version
            value["localValidation"] = {"version": version - 1, "legacyFailure": None, "requirements": [], "observations": []}
            if version == 3:
                value["phaseDeclaredAt"] = "2026-07-16T13:45:00Z"
        if version == 2:
            if case == "nonterminal":
                (task / "checklist.md").write_text((task / "checklist.md").read_text().replace("✅ Done", "🟡 In progress"))
            elif case == "unknown": value["unknown"] = True
            elif case == "lock": (task / ".lock").write_text('{}')
            elif case == "missing-journal": del value["localValidation"]
        path.write_text(json.dumps(value, indent=2) + "\n")
        (task / "receipt.json").write_text('{"retained":true}\n')
        rows.append(f"| T000{version} | [history](T000{version}-history/checklist.md) | {bar(100)} | ✅ Done |")
    write_index(epic, [f"| T0001 | [one](T0001-one/checklist.md) | {bar(10)} | {YELLOW} In progress |", *rows])
    before = {str(p.relative_to(ws)): p.read_bytes() for p in ws.rglob("*") if p.is_file() and ".git" not in p.parts}
    args = ["bash", "scripts/ci/validate-harness.sh"]
    if noise: args.append("--local-check-noise-policy")
    if scoped: args.extend(["--scope", "E9999-test-epic"])
    result = run(args, cwd=ws)
    assert (result.returncode == 0) == (case == "migrated-v1"), result.stdout + result.stderr
    if case == "migrated-v1":
        assert "failures: 0" in result.stdout
    elif case == "nonterminal":
        assert "STATUS_MISMATCH" in result.stdout
    else:
        assert "failures: 2" in result.stdout
        assert "valid: 1" in result.stdout
        assert "schemaVersion must be 1" in result.stdout
    after = {str(p.relative_to(ws)): p.read_bytes() for p in ws.rglob("*") if p.is_file() and ".git" not in p.parts}
    assert after == before


@pytest.mark.parametrize("args", [
    ["--help"], ["-h"], ["--repair-generated-progress", "--help"],
    ["--help", "--repair-generated-progress"], ["--scope", "E9999-test", "-h"],
    ["-h", "--scope", "E9999-test", "--local-check-noise-policy"],
])
def test_help_precedes_workspace_access_and_operational_subprocesses(tmp_path, args):
    ws = tmp_path / "workspace with spaces"
    ws.mkdir()
    (ws / "README.md").write_text("unchanged generated bytes\n")
    (ws / ".lock").write_text("unchanged lock bytes\n")
    calls = ws / "unexpected-calls"
    bin_dir = tmp_path / "poison bin"
    bin_dir.mkdir()
    for name in ("python3", "git", "mktemp"):
        spy = bin_dir / name
        spy.write_text('#!/bin/sh\nprintf "%s\\n" "$0 $*" >> "$CALLS"\nexit 91\n')
        spy.chmod(0o755)
    env = dict(os.environ, PATH=f"{bin_dir}:{os.environ['PATH']}", CALLS=str(calls),
               PIVAN_WORKSPACE_ROOT=str(ws / "missing root"),
               GITHUB_ACTIONS="true", GITHUB_REF="refs/heads/feature")
    env.pop("BASH_ENV", None)
    env.pop("ENV", None)
    before = {p.name: p.read_bytes() for p in ws.iterdir()}
    result = subprocess.run(["/bin/bash", str(HARNESS_ROOT / "runtime/ci/validate-harness.sh"), *args],
                            cwd=ws, env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stdout + result.stderr
    for option in ("--help", "-h", "--scope", "--repair-generated-progress", "--local-check-noise-policy"):
        assert option in result.stdout
    assert not result.stderr
    assert not calls.exists()
    assert {p.name: p.read_bytes() for p in ws.iterdir()} == before


@pytest.mark.parametrize("flags", [[], ["--local-check-noise-policy"]])
def test_aggregate_rejects_unclassified_active_record(tmp_path, flags):
    ws = prepare_workspace(tmp_path)
    task = ws / "epics/E9999-test-epic/T0001-one"
    write_kanban(task)
    path = task / "kanban.json"
    value = json.loads(path.read_text())
    del value["classification"]
    path.write_text(json.dumps(value))
    before = path.read_bytes()
    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic", *flags], cwd=ws)
    assert result.returncode == 1, result.stdout + result.stderr
    assert "classification must be an object with workType and area" in result.stdout
    assert "#classify-existing-tasks" in result.stdout
    assert path.read_bytes() == before


def test_clean_validation_is_noop(tmp_path):
    ws = prepare_workspace(tmp_path)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert run(["git", "diff", "--quiet"], cwd=ws).returncode == 0


@pytest.mark.parametrize("invalid_record", [False, True], ids=["valid", "invalid-record"])
def test_cli_audits_selected_workspace_not_invoker(tmp_path, invalid_record):
    caller = tmp_path / "caller"
    selected = tmp_path / "selected workspace"
    caller_epic = build_workspace(caller, kind="ongoing")
    selected_epic = build_workspace(selected, kind="ongoing")
    build_task(caller_epic / "T0001-caller")
    build_task(selected_epic / "T0001-selected")
    record = build_task(selected_epic / "T0002-selected") / "kanban.json"
    if invalid_record:
        data = json.loads(record.read_text())
        del data["classification"]
        record.write_text(json.dumps(data), encoding="utf-8")

    result = cli(HARNESS_ROOT / "cli.py", "--workspace", selected, "validate-harness", "--scope",
                 selected_epic.name, cwd=caller, workspace=caller, timeout=60)

    assert result.returncode == int(invalid_record), result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert f"Workspace: {selected.resolve()}" in lines
    assert "files: 2" in lines
    assert f"valid: {2 - int(invalid_record)}" in lines
    if invalid_record:
        assert any(line.startswith(f"ERROR: {record.resolve()}:") for line in lines)


def test_scoped_validation_is_quiet_for_out_of_scope_retained_lock(tmp_path):
    ws = prepare_workspace(tmp_path)
    selected = ws / "epics" / "E9999-test-epic" / "T0001-one"
    stale = ws / "epics" / "E9998-other-epic" / "T0001-other"
    write_kanban(selected)
    write_kanban(stale, run_state="failed")
    stale.joinpath(".lock").write_text('{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "WARN:" not in result.stdout
    assert result.stderr == ""

@pytest.mark.parametrize("noise_policy,scoped,status,run_state,substate", [
    (False, False, "🟡 In progress", "running", "Running"),
    (True, True, "🔴 Blocked", "needs-operator", "PR open"),
    (False, True, "🟡 In progress", None, "Blocked"),
])
def test_validation_accepts_normal_locks_without_task_mutation(tmp_path, noise_policy, scoped, status, run_state, substate):
    ws = prepare_workspace(tmp_path)
    stale = ws / "epics" / "E9998-other-epic" / "T0001-other"
    write_checklist(stale.parent, stale.name, stale.parent.name, status, bar(10))
    write_index(
        stale.parent,
        [f"| T0001 | [other](T0001-other/checklist.md) | {bar(10)} | {status} |"],
    )
    write_kanban(stale, lane="Review/PR", run_state=run_state, substate=substate)
    stale.joinpath(".lock").write_text('{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    before = {p.name: p.read_bytes() for p in stale.iterdir()}
    args = ["bash", "scripts/ci/validate-harness.sh"]
    if noise_policy:
        args.append("--local-check-noise-policy")
    if scoped:
        args.extend(["--scope", "E9998-other-epic"])

    result = run(args, cwd=ws)

    assert result.returncode == 0, result.stdout + result.stderr
    assert "WARN:" not in result.stdout
    assert result.stderr == ""
    assert {p.name: p.read_bytes() for p in stale.iterdir()} == before


@pytest.mark.parametrize("noise_policy,scoped", [(False, False), (True, True)])
def test_validation_quiets_multiple_unrelated_owners(tmp_path, noise_policy, scoped):
    ws = prepare_workspace(tmp_path)
    epic = ws / "epics/E9998-other-epic"
    rows = []
    for index, (lane, run_state, substate) in enumerate([
        ("QA", "idle", "Testing"),
        ("QA", "running", "Testing"),
        ("Coding", "running", "Running"),
        ("Integrate", "running", "Merged"),
    ], start=1):
        task_name = f"T{index:04d}-other"
        write_checklist(epic, task_name, epic.name, "🟡 In progress", bar(10))
        task = epic / task_name
        write_kanban(task, lane=lane, run_state=run_state, substate=substate)
        task.joinpath(".lock").write_text(json.dumps({"owner": f"owner-{index}", "started": "2020-01-01T00:00:00Z"}) + "\n")
        rows.append(f"| T{index:04d} | [other]({task_name}/checklist.md) | {bar(10)} | 🟡 In progress |")
    write_index(epic, rows)
    before = {p: p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    args = ["bash", "scripts/ci/validate-harness.sh"]
    if noise_policy:
        args.append("--local-check-noise-policy")
    if scoped:
        args.extend(["--scope", "E9999-test-epic"])
    result = run(args, cwd=ws)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "valid: 4" in result.stdout
    assert "WARN:" not in result.stdout
    assert result.stderr == ""
    assert {p: p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before


@pytest.mark.parametrize("status,case,diagnostic", [
    ("🟡 In progress", "malformed", "malformed task lock"),
    ("🔴 Blocked", "malformed", "malformed task lock"),
    ("🟡 Not started", "status", "unsafe active task lock"),
    ("🟡 In progress", "unknown-run-state", "scheduler.runState"),
    ("🔴 Blocked", "missing-run-state", "scheduler schema drift"),
    ("🔴 Blocked", "blocked-schema", "repositories[0] schema drift"),
    ("🟡 In progress", "done-lane", "unsafe active task lock"),
])
def test_validation_preserves_rejected_lock_guards(tmp_path, status, case, diagnostic):
    noise_policy, scoped = True, True
    ws = prepare_workspace(tmp_path)
    task = ws / "epics/E9999-test-epic/T0001-one"
    write_checklist(task.parent, task.name, task.parent.name, status, bar(10))
    write_index(
        task.parent,
        [f"| T0001 | [one](T0001-one/checklist.md) | {bar(10)} | {status} |"],
    )
    write_index(
        ws / "epics/E9998-other-epic",
        [f"| T0001 | [other](T0001-other/checklist.md) | {bar(10)} | {YELLOW} In progress |"],
    )
    write_kanban(task, lane="Review/PR", run_state="failed", substate="Blocked")
    value = json.loads(task.joinpath("kanban.json").read_text())
    if case == "unknown-run-state":
        value["scheduler"]["runState"] = "unknown"
    elif case == "missing-run-state":
        del value["scheduler"]["runState"]
    elif case == "blocked-schema":
        value["repositories"] = [{"baseBranch": "main", "featureBranch": "task", "deployTarget": None, "pullRequests": [], "worktreePath": "/worktree"}]
    elif case == "done-lane":
        value["currentLane"] = "Done"
    task.joinpath("kanban.json").write_text(json.dumps(value, indent=2) + "\n")
    task.joinpath(".lock").write_text("{bad json}" if case == "malformed" else '{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    args = ["bash", "scripts/ci/validate-harness.sh"]
    if noise_policy:
        args.append("--local-check-noise-policy")
    if scoped:
        args.extend(["--scope", "E9999-test-epic"])

    result = run(args, cwd=ws)

    assert result.returncode == 1, result.stdout + result.stderr
    assert diagnostic in result.stdout
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


def test_active_progress_drift_warns_without_failing_or_rewriting(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 20)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "WARN PROGRESS_MISMATCH" in result.stdout
    assert bar(10) in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()


@pytest.mark.parametrize("expand", [False, True])
def test_scoped_completion_warning_summary_and_expansion(tmp_path, monkeypatch, expand):
    monkeypatch.setenv("PYTHONDONTWRITEBYTECODE", "1")
    ws = prepare_workspace(tmp_path)
    other = ws / "epics/E9998-other-epic"
    task = other / "T0001-other"
    write_checklist(other, task.name, other.name, "✅ Done", bar(100))
    write_index(other, [f"| T0001 | [other](T0001-other/checklist.md) | {bar(100)} | ✅ Done |"])
    write_kanban(task)
    before = {p: p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    args = ["/bin/bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"]
    if expand:
        args.append("--show-out-of-scope-warnings")
    result = run(args, cwd=ws)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "warnings: 1\n" in result.stdout and "failures: 0" in result.stdout
    assert ("incomplete completion tail: E9998/T0001" in result.stdout) == expand
    assert ("out-of-scope warnings omitted: 1" in result.stdout) != expand
    assert {p: p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before


def test_repair_generated_progress_fixes_scoped_drift_locally(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 20)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "20%" in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()


def test_failed_repair_removes_pre_repair_diff(tmp_path, monkeypatch):
    ws = prepare_workspace(tmp_path)
    temp = tmp_path / "private temp"
    temp.mkdir(mode=0o700)
    monkeypatch.setenv("TMPDIR", str(temp))
    seen = tmp_path / "pre-repair-diffs.json"
    monkeypatch.setenv("REPAIR_DIFFS_SEEN", str(seen))
    (ws / "scripts/agent/rh-index-audit.py").write_text(
        'import json, os, sys\nfrom pathlib import Path\n'
        'if "--repair" not in sys.argv:\n    raise SystemExit(1)\n'
        'diffs = Path(os.environ["TMPDIR"]).glob("pivan-pre-repair-diff.*")\n'
        'Path(os.environ["REPAIR_DIFFS_SEEN"]).write_text(json.dumps(sorted(p.name for p in diffs)))\n'
        'raise SystemExit(73)\n'
    )

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress"], cwd=ws)

    assert result.returncode == 73, result.stdout + result.stderr
    diff, = json.loads(seen.read_text())
    assert diff.startswith("pivan-pre-repair-diff.")
    assert not (temp / diff).exists()
    assert not list(temp.glob("pivan-pre-repair-diff.*"))


def test_repair_scope_does_not_touch_unselected_epic(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 30)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "30%" in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()
    other_index = (ws / "epics" / "E9998-other-epic" / "INDEX.md").read_text()
    assert "Not started" in other_index


def test_operator_wording(tmp_path):
    ws = prepare_workspace(tmp_path)
    index = ws / "epics/E9999-test-epic/INDEX.md"
    checklist = index.parent / "T0001-one/checklist.md"
    change_completed_work(checklist, 40)
    before = run(["git", "rev-parse", "HEAD"], cwd=ws).stdout
    env = {"GITHUB_ACTIONS": "true", "PATH": "/usr/bin:/bin:/usr/local/bin"}

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws, env=env)

    assert result.returncode == 1
    assert bar(40) in index.read_text()
    assert run(["git", "rev-parse", "HEAD"], cwd=ws).stdout == before
    for action in ("CI write-back is not enabled",
                   "pivan-harness validate-harness --repair-generated-progress --scope E9999-test-epic",
                   "epics/E9999-test-epic/INDEX.md"):
        assert action in result.stderr


def test_scope_forms_resolve_identically_and_unknown_input_refuses(tmp_path):
    ws = prepare_workspace(tmp_path)
    stale = ws / "epics" / "E9998-other-epic" / "T0001-other"
    write_kanban(stale, run_state="failed")
    stale.joinpath(".lock").write_text('{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    task = ws / "epics" / "E9999-test-epic" / "T0001-one"
    for scope in ("E9999", "E9999-test-epic", "epics/E9999-test-epic", str(task)):
        result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", scope], cwd=ws)
        assert result.returncode == 0, (scope, result.stdout + result.stderr)
        assert "warnings: 0" in result.stdout and "INDEX.md audit clean" in result.stdout, scope
    for args in (["--scope", "E9997-missing"], ["--scope", "E9999-test-epic/T9999-gone"],
                 ["--scope", str(tmp_path)], ["--bogus"]):
        result = run(["bash", "scripts/ci/validate-harness.sh", *args], cwd=ws)
        assert result.returncode == 2 and "validate-harness" in result.stderr, args
