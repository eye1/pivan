from __future__ import annotations

import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
LINT_SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-plan-checklist-lint.py"


PLAN_DUPLICATED = """← [checklist](checklist.md)

# Plan — Duplicated Steps (v1)

## Implementation approach

### Phase 1 — Setup

1. Inspect the current helper wording and record exact duplicate sources.
2. Update task creation guidance so plans stop mirroring checklist steps.

### Phase 2 — Validation

1. Run focused tests for the new lint helper.
"""


PLAN_CONCISE = """← [checklist](checklist.md)

# Plan — Concise Contract (v1)

## Desired outcome

Plans preserve the durable contract and high-level strategy while checklists own current action state.

## Implementation approach

| Phase | Intent |
|---|---|
| Phase 1 — Setup | Identify the current guidance and define the corrected artifact contract. |
| Phase 2 — Validation | Prove the task-specific lint catches mirrored action steps without scanning history. |
"""


CHECKLIST = """# Task T0999 — Example
← [E0001-harness-improvements](../INDEX.md)
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 In progress
**Epic:** E0001-harness-improvements
**Progress:** ░░░░░░░░░░ 0%

## 👉 What's left

- [ ] Phase 1 — Setup.
- [ ] Phase 2 — Validation.

## Goal

Exercise the lint helper.

## Phases

### Phase 1 — Setup
- [ ] Inspect the current helper wording and record exact duplicate sources.
- [ ] Update task creation guidance so plans stop mirroring checklist steps.

### Phase 2 — Validation
- [ ] Run focused tests for the new lint helper.
"""


def _write_pair(tmp_path: Path, plan: str = PLAN_CONCISE, checklist: str = CHECKLIST) -> Path:
    version = tmp_path
    version.mkdir(exist_ok=True)
    (version / "plan.md").write_text(plan)
    (version / "checklist.md").write_text(checklist)
    return version


def _lint(target: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(LINT_SCRIPT), str(target)],
        capture_output=True,
        text=True,
    )


def test_rejects_plan_list_items_that_duplicate_checklist_actions(tmp_path: Path):
    version = _write_pair(tmp_path, plan=PLAN_DUPLICATED)
    result = _lint(version)
    assert result.returncode == 1
    assert result.stderr.startswith(("RPL1", str(version))) or "RPL1" in result.stderr


def test_accepts_concise_plan_with_shared_phase_names_but_no_action_step_mirror(tmp_path: Path):
    version = _write_pair(tmp_path, plan=PLAN_CONCISE)
    result = _lint(version)
    assert result.returncode == 0, result.stderr


def test_accepts_plan_path_as_target(tmp_path: Path):
    version = _write_pair(tmp_path, plan=PLAN_CONCISE)
    result = _lint(version / "plan.md")
    assert result.returncode == 0, result.stderr


def test_missing_pair_returns_usage_error(tmp_path: Path):
    plan = tmp_path / "plan.md"
    plan.write_text(PLAN_CONCISE)
    result = _lint(plan)
    assert result.returncode == 2


def _checklist_with_goal(words: int) -> str:
    return CHECKLIST.replace("Exercise the lint helper.", " ".join(["word"] * words))


def test_goal_of_fifty_words_has_no_warning(tmp_path: Path):
    result = _lint(_write_pair(tmp_path, checklist=_checklist_with_goal(50)))
    assert result.returncode == 0, result.stderr
    assert result.stderr == ''


def test_goal_above_fifty_words_warns_without_changing_exit_status(tmp_path: Path):
    result = _lint(_write_pair(tmp_path, checklist=_checklist_with_goal(51)))
    assert result.returncode == 0
    assert result.stderr.startswith("warning:")


def test_goal_warning_accompanies_duplicate_step_failure(tmp_path: Path):
    version = _write_pair(tmp_path, plan=PLAN_DUPLICATED, checklist=_checklist_with_goal(51))
    result = _lint(version)
    assert result.returncode == 1
    assert "RPL1" in result.stderr and "warning:" in result.stderr


def test_goal_link_targets_do_not_count_and_missing_goal_is_silent(tmp_path: Path):
    linked = CHECKLIST.replace(
        "Exercise the lint helper.", "[" + " ".join(["word"] * 50) + "](https://example.com/a/b c)"
    )
    result = _lint(_write_pair(tmp_path, checklist=linked))
    assert result.returncode == 0 and result.stderr == ''
    no_goal = CHECKLIST.replace("## Goal\n\nExercise the lint helper.\n\n", "")
    result = _lint(_write_pair(tmp_path / "b", checklist=no_goal))
    assert result.returncode == 0 and result.stderr == ''


def test_operator_wording(tmp_path: Path):
    duplicate = _lint(_write_pair(tmp_path / "duplicate", plan=PLAN_DUPLICATED))
    assert "plan line" in duplicate.stderr and "Inspect the current helper wording" in duplicate.stderr
    plan = tmp_path / "plan.md"
    plan.write_text(PLAN_CONCISE)
    assert "missing required file" in _lint(plan).stderr
    long_goal = _lint(_write_pair(tmp_path / "goal", checklist=_checklist_with_goal(51)))
    assert "warning: checklist Goal has 51 words; keep the brief ≤ 50" in long_goal.stderr
