import importlib.util
import json
import os
import sys
import shutil
import subprocess
from pathlib import Path

import pytest


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SPEC = importlib.util.spec_from_file_location("generated_progress_lock_policy", HARNESS_ROOT / "runtime/agent/rh-kanban-json-validate.py")
lock_policy = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = lock_policy
SPEC.loader.exec_module(lock_policy)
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
    for name in [
        "rh-index-audit.py",
        "task_ids.py",
        "checklist_progress.py",
        "task_scratch.py",
        "rh-validate-harness.py",
        "rh-checklist.py",
        "rh-kanban-json-validate.py",
        "rh-kanban-terminal-state.py",
        "remote_ci_evidence.py",
        "operator_overrides.py",
    ]:
        shutil.copy2(HARNESS_ROOT / "runtime" / "agent" / name, ws / "scripts" / "agent" / name)

    for rel in [
        "rh-task/SKILL.md",
        "rh-task/task-state.md",
        "rh-task/task-lifecycle.md",
        "rh-epic/SKILL.md",
        "rh-resolve-conflicts/SKILL.md",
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


def test_clean_validation_is_noop(tmp_path):
    ws = prepare_workspace(tmp_path)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "INDEX.md audit clean" in result.stdout
    assert run(["git", "diff", "--quiet"], cwd=ws).returncode == 0


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("case", ["Intake", "Done", "malformed"])
def test_scoped_validation_demotes_out_of_scope_task_lock(tmp_path, noise_policy, case):
    ws = prepare_workspace(tmp_path)
    selected = ws / "epics" / "E9999-test-epic" / "T0001-one"
    stale = ws / "epics" / "E9998-other-epic" / "T0001-other"
    write_kanban(selected)
    write_kanban(stale, lane="Review/PR" if case == "malformed" else case, run_state="failed")
    if case == "Done":
        write_checklist(stale.parent, stale.name, stale.parent.name, "✅ Done", bar(100))
        write_index(stale.parent, [f"| T0001 | [other](T0001-other/checklist.md) | {bar(100)} | ✅ Done |"])
    stale.joinpath(".lock").write_text("{bad json}" if case == "malformed" else '{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    before = {p.name: p.read_bytes() for p in stale.iterdir()}
    args = ["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"]
    if noise_policy:
        args.append("--local-check-noise-policy")
    result = run(args, cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "out-of-scope task lock ignored: E9998/T0001" in result.stdout
    assert "scoped validation is not blocked" in result.stdout
    assert "failures: 0" in result.stdout
    assert {p.name: p.read_bytes() for p in stale.iterdir()} == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("scoped", [False, True])
@pytest.mark.parametrize("lane", ["Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("status,run_state,substate", [
    ("🟡 In progress", None, "Running"),
    ("🟡 In progress", "null-scheduler", "Running"),
    ("🟡 In progress", "idle", "Running"),
    ("🟡 In progress", "queued", "Running"),
    ("🟡 In progress", "preflight", "Running"),
    ("🟡 In progress", "starting", "Running"),
    ("🟡 In progress", "pausing", "Running"),
    ("🟡 In progress", "stopping", "Running"),
    ("🟡 In progress", "handoff-writing", "Running"),
    ("🟡 In progress", "succeeded", "Running"),
    ("🟡 In progress", "failed", "CI failed"),
    ("🟡 In progress", "failed", "Done evidence pending"),
    ("🔴 Blocked", "blocked", "Blocked"),
    ("🔴 Blocked", "timeout", "Timed out"),
    ("❌ Cancelled", "cancelled", "Cancelled"),
    ("🔴 Blocked", "failed", "CI failed"),
    ("🟡 In progress", "running", "Running"),
    ("🟡 In progress", "needs-operator", "Needs operator"),
    ("🟡 In progress", "needs-operator", "PR open"),
    ("🔴 Blocked", "needs-operator", "Needs operator"),
    ("🔴 Blocked", "needs-operator", "PR open"),
])
def test_validation_accepts_normal_locks_without_task_mutation(tmp_path, noise_policy, scoped, lane, status, run_state, substate):
    # All original policy inputs, without copying runtime or launching Git/Bash.
    ws = tmp_path / "ws"
    stale = ws / "epics" / "E9998-other-epic" / "T0001-other"
    progress = bar(0 if status == "❌ Cancelled" else 10)
    write_checklist(stale.parent, stale.name, stale.parent.name, status, progress)
    write_kanban(stale, lane=lane, run_state=run_state, substate=substate)
    if run_state == "null-scheduler":
        value = json.loads(stale.joinpath("kanban.json").read_text())
        value["scheduler"] = None
        stale.joinpath("kanban.json").write_text(json.dumps(value) + "\n")
    stale.joinpath(".lock").write_text('{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    before = {p.name: p.read_bytes() for p in stale.iterdir()}
    result = lock_policy.run(stale / "kanban.json", local_check_noise_policy=noise_policy,
                             scope_roots=[stale.parent] if scoped else None)
    assert len(result.warnings) == 1
    assert "active-task-lock-warning" in result.warnings[0]
    assert "no lock action required" in result.warnings[0]
    assert {p.name: p.read_bytes() for p in stale.iterdir()} == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("scoped", [False, True])
@pytest.mark.parametrize("status,lane,run_state,substate,malformed,diagnostic", [
    ("🟡 Not started", "Intake", "idle", "Ready", False, "lane=Intake"),
    ("🟡 In progress", "Intake", "running", "Running", False, "lane=Intake"),
    ("🔴 Blocked", "Intake", "failed", "CI failed", False, "lane=Intake"),
    ("✅ Done", "Done", "succeeded", "Complete", False, "lane=Done"),
    ("🟡 In progress", "Done", "succeeded", "Done evidence pending", False, "lane=Done"),
    ("🟡 In progress", "Review/PR", "running", "Running", True, "malformed task lock"),
    ("🔴 Blocked", "Review/PR", "needs-operator", "Needs operator", True, "malformed task lock"),
    ("🟡 In progress", "Unknown", "failed", "CI failed", False, "currentLane"),
    ("🔴 Blocked", "Review/PR", "unknown", "CI failed", False, "scheduler.runState"),
    ("🟡 In progress", "Review/PR", "failed", 123, False, "substate"),
])
def test_validation_preserves_rejected_lock_guards(tmp_path, noise_policy, scoped, status, lane, run_state, substate, malformed, diagnostic):
    ws = tmp_path / "ws"
    task = ws / "epics/E9999-test-epic/T0001-one"
    progress = bar(100 if status == "✅ Done" else 10)
    write_checklist(task.parent, task.name, task.parent.name, status, progress)
    write_kanban(task, lane=lane, run_state=run_state, substate=substate)
    task.joinpath(".lock").write_text("{bad json}" if malformed else '{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    with pytest.raises(lock_policy.ValidationError, match=diagnostic):
        lock_policy.run(task / "kanban.json", local_check_noise_policy=noise_policy,
                        scope_roots=[task.parent] if scoped else None)
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("scoped", [False, True])
@pytest.mark.parametrize("lane", ["Coding", "QA", "Review/PR", "Integrate"])
def test_shell_forwards_lock_policy_without_task_mutation(tmp_path, noise_policy, scoped, lane):
    ws = prepare_workspace(tmp_path)
    # prepare_workspace intentionally leaves the outside epic stale for repair
    # tests; this no-op shell contract needs both selected summaries consistent.
    write_index(ws / "epics/E9998-other-epic",
                [f"| T0001 | [other](T0001-other/checklist.md) | {bar(10)} | {YELLOW} In progress |"])
    task = ws / "epics/E9999-test-epic/T0001-one"
    write_kanban(task, lane=lane, run_state="failed", substate="CI failed")
    (task / ".lock").write_text('{"owner":"tester","started":"2026-07-16T13:45:00Z"}\n')
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    args = ["bash", "scripts/ci/validate-harness.sh"]
    if noise_policy:
        args.append("--local-check-noise-policy")
    if scoped:
        args.extend(["--scope", "E9999-test-epic"])
    result = run(args, cwd=ws)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "active-task-lock-warning" in result.stdout and "failures: 0" in result.stdout
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


@pytest.mark.parametrize("case", ["lane", "malformed", "schema"])
def test_shell_preserves_policy_failure_and_task_bytes(tmp_path, case):
    ws = prepare_workspace(tmp_path)
    task = ws / "epics/E9999-test-epic/T0001-one"
    write_kanban(task, lane="Intake" if case == "lane" else "Coding",
                 run_state="unknown" if case == "schema" else "running")
    (task / ".lock").write_text('{' if case == "malformed" else '{"owner":"tester","started":"time"}')
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)
    assert result.returncode == 1, result.stdout + result.stderr
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


def test_active_progress_drift_warns_without_failing_or_rewriting(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 20)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "WARN PROGRESS_MISMATCH" in result.stdout
    assert "active progress warning" in result.stdout
    assert bar(10) in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()


def test_repair_generated_progress_fixes_scoped_drift_locally(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 20)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "generated progress repair completed" in result.stdout
    assert "20%" in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()


def test_repair_scope_does_not_touch_unselected_epic(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 30)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "30%" in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()
    other_index = (ws / "epics" / "E9998-other-epic" / "INDEX.md").read_text()
    assert "Not started" in other_index


def test_unwritable_ci_repairs_then_fails_with_fallback(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T0001-one" / "checklist.md"
    change_completed_work(checklist, 40)
    env = {"GITHUB_ACTIONS": "true", "PATH": "/usr/bin:/bin:/usr/local/bin"}

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws, env=env)

    assert result.returncode == 1
    assert "CI write-back is not enabled" in result.stderr
    assert "pivan-harness validate-harness --repair-generated-progress --scope E9999-test-epic" in result.stderr
    assert "epics/E9999-test-epic/INDEX.md" in result.stderr
