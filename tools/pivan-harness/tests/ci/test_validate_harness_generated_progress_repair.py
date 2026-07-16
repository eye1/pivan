import os
import shutil
import subprocess
from pathlib import Path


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
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True, env=env)


def write_checklist(epic: Path, task_dir: str, epic_slug: str, status: str, progress: str) -> None:
    version_dir = epic / task_dir / "v1"
    version_dir.mkdir(parents=True, exist_ok=True)
    task_id = task_dir.split("-", 1)[0]
    version_dir.joinpath("checklist.md").write_text(
        f"# Task {task_id} {DASH} Test Task\n"
        f"{LEFT} [{epic_slug}](../../INDEX.md)\n"
        f"{RIGHT} [v1 plan](plan.md) · [v1 trace](trace.md)\n\n"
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
        "- [ ] Continue\n"
    )
    version_dir.joinpath("plan.md").write_text(f"{LEFT} [checklist](checklist.md)\n\n# Plan\n")
    version_dir.joinpath("trace.md").write_text(f"{LEFT} [checklist](checklist.md)\n\n# Trace\n")


def write_index(epic: Path, rows: list[str]) -> None:
    epic.mkdir(parents=True, exist_ok=True)
    epic.joinpath("INDEX.md").write_text(
        f"{LEFT} [README](../../README.md)\n\n"
        f"# {epic.name} {DASH} Task Index\n\n"
        "| # | Slug | Versions | Progress | Status |\n"
        "|---|---|---|---|---|\n"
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
        "rh-validate-harness.py",
        "rh-checklist.py",
        "rh-kanban-json-validate.py",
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
    write_checklist(epic, "T001-one", "E9999-test-epic", f"{YELLOW} In progress", bar(10))
    write_index(
        epic,
        [f"| T001 | [one](T001-one/v1/checklist.md) | [v1](T001-one/v1/checklist.md) | {bar(10)} | {YELLOW} In progress |"],
    )
    other = ws / "epics" / "E9998-other-epic"
    write_checklist(other, "T001-other", "E9998-other-epic", f"{YELLOW} In progress", bar(10))
    write_index(
        other,
        [f"| T001 | [other](T001-other/v1/checklist.md) | [v1](T001-other/v1/checklist.md) | {bar(0)} | {YELLOW} Not started |"],
    )
    init_git(ws)
    return ws


def test_clean_validation_is_noop(tmp_path):
    ws = prepare_workspace(tmp_path)

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "INDEX.md audit clean" in result.stdout
    assert run(["git", "diff", "--quiet"], cwd=ws).returncode == 0


def test_active_progress_drift_warns_without_failing_or_rewriting(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T001-one" / "v1" / "checklist.md"
    checklist.write_text(checklist.read_text().replace(bar(10), bar(20)))

    result = run(["bash", "scripts/ci/validate-harness.sh", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "WARN PROGRESS_MISMATCH" in result.stdout
    assert "active progress warning" in result.stdout
    assert bar(10) in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()


def test_repair_generated_progress_fixes_scoped_drift_locally(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T001-one" / "v1" / "checklist.md"
    checklist.write_text(checklist.read_text().replace(bar(10), bar(20)))

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "generated progress repair completed" in result.stdout
    assert "20%" in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()


def test_repair_scope_does_not_touch_unselected_epic(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T001-one" / "v1" / "checklist.md"
    checklist.write_text(checklist.read_text().replace(bar(10), bar(30)))

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws)

    assert result.returncode == 0, result.stderr
    assert "30%" in (ws / "epics" / "E9999-test-epic" / "INDEX.md").read_text()
    other_index = (ws / "epics" / "E9998-other-epic" / "INDEX.md").read_text()
    assert "Not started" in other_index


def test_unwritable_ci_repairs_then_fails_with_fallback(tmp_path):
    ws = prepare_workspace(tmp_path)
    checklist = ws / "epics" / "E9999-test-epic" / "T001-one" / "v1" / "checklist.md"
    checklist.write_text(checklist.read_text().replace(bar(10), bar(40)))
    env = {"GITHUB_ACTIONS": "true", "PATH": "/usr/bin:/bin:/usr/local/bin"}

    result = run(["bash", "scripts/ci/validate-harness.sh", "--repair-generated-progress", "--scope", "E9999-test-epic"], cwd=ws, env=env)

    assert result.returncode == 1
    assert "CI write-back is not enabled" in result.stderr
    assert "pivan-harness validate-harness --repair-generated-progress --scope E9999-test-epic" in result.stderr
    assert "epics/E9999-test-epic/INDEX.md" in result.stderr
