import json
from pathlib import Path
import shutil
import subprocess
import sys

HARNESS_ROOT = Path(__file__).resolve().parents[2]


def copy_script(workspace, name):
    scripts = workspace / "scripts/agent"
    scripts.mkdir(parents=True, exist_ok=True)
    shutil.copy2(HARNESS_ROOT / "runtime/agent" / name, scripts / name)


def add_metadata_history(task, *, minimum_bytes=22000):
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    while len(json.dumps(metadata, ensure_ascii=False).encode("utf-8")) < minimum_bytes:
        index = len(metadata["transitions"])
        metadata["transitions"].append({
            "at": "2026-10-09T12:00:00Z", "phase": "qa",
            "fromLane": "Coding", "toLane": "QA",
            "reason": f"Synthetic validation observation {index}: retain original failed worker and CI facts; reader admission grants no launch or settlement.",
            "evidence": f"Disposable fixture check {index}; no private capability records.",
            "nextAction": "Inspect current source and preserve original observations.",
        })
    path.write_text(json.dumps(metadata, ensure_ascii=False))
    return metadata


def make_workspace(root, *, kanban=True, status="🟡 In progress", progress="█████████░  90%",
                   phase_box="x", lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                   evidence="PR #12 merged to main; final canonical smoke passed.",
                   last_outcome="All lifecycle evidence recorded.", malformed_index=False,
                   repositories=None, remote_ci=None, transitions=None):
    (root / "AGENTS.md").write_text("# fixture\n")
    (root / "README.md").write_text("# Fixture\n\n## Initiatives\n\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n| [E9999-fixture](epics/E9999-fixture/INDEX.md) | □□□□□□□□□□   0% | 🟡 In progress | 1 active |\n")
    epic = root / "epics/E9999-fixture"
    task = epic / "T0999-fixture"
    task.mkdir(parents=True)
    (epic / "epic.md").write_text("# Epic — Fixture\n\n**Status:** 🟡 In progress\n")
    (epic / "INDEX.md").write_text("# Broken index\n" if malformed_index else
        "# Epic — Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n| T0999 | [fixture](T0999-fixture/checklist.md) | ■■■■■■■■■□  90% | 🟡 In progress |\n")
    (task / "checklist.md").write_text(f"# Task T0999 — Fixture\n\n## Status: {status}\n**Epic:** E9999-fixture\n**Progress:** {progress}\n\n## Goal\n\nFixture task.\n\n## Phases\n\n### Phase 1 — Fixture\n- [{phase_box}] Fixture work complete.\n\n## Notes\n\nFixture notes.\n")
    if kanban:
        from kanban_transition_rules import empty_scheduler
        scheduler = empty_scheduler()
        scheduler.update(runState=run_state, runId="run-1", attempt=1, controller="fixture", taskPath=str(task),
                         started="2026-06-19T11:00:00Z", lastHeartbeat="2026-06-19T12:00:00Z", lastOutcome=last_outcome)
        raw = {"schemaVersion": 1, "classification": {"workType": "test", "area": "kanban"}, "modeType": "Dispatcher-managed", "autonomyLevel": "A3", "ownerSession": None,
               "lastUpdated": "2026-06-19T12:00:00Z", "allowedActions": [], "forbiddenActions": [], "timeBudget": None,
               "stopConditions": [], "lanePersona": None, "hitlGates": {"qaManualSmoke": False, "reviewPr": False},
               "currentLane": lane, "substate": substate, "returnCount": 0, "targetReturnLane": None,
               "repositories": repositories or [], "guardrails": [], "handoffNextAction": "Close task.",
               "handoffResumePrompt": None, "handoffEvidence": evidence, "transitions": transitions or [], "pushback": None,
               "scheduler": scheduler, "warnings": [], "historicalExecutionEvidence": []}
        if remote_ci is not None:
            raw["remoteCi"] = remote_ci
        (task / "kanban.json").write_text(json.dumps(raw, indent=2) + "\n")
    (task / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-06-19T12:00:00Z"}))
    for script in ["atomic_write.py", "checklist_progress.py", "checklist_rules.py", "rh-checklist.py",
                   "kanban_classification.py", "kanban_schema.py", "kanban_schema_runtime.py",
                   "kanban_terminal_verification.py", "rh-kanban-terminal-state.py", "rh-sync-progress.py",
                   "task_completion_policy.py", "task_finalize.py",
                   "task_start.py", "task_start_policy.py", "task_successor.py", "task_successor_policy.py",
                   "task_channel_io.py", "task_channel_records.py",
                   "task_index_rules.py", "task_index_checklist.py", "task_index_sync.py", "task_index_output.py",
                   "checklist_dependencies.py", "task_ids.py", "pr_delivery_feedback.py"]:
        copy_script(root, script)
    def git(*args):
        return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True)
    seeded = False
    if not (root / ".git").exists():
        fixture = sys.modules.get("fixture_git")
        seeded = bool(fixture and fixture.copy_repository_seed(
            root, name="tester", email="tester@example.invalid"))
        if not seeded:
            git("init", "-q", "--initial-branch=main")
    if subprocess.run(["git", "-C", str(root), "rev-parse", "--verify", "HEAD"], capture_output=True).returncode:
        if not seeded:
            git("symbolic-ref", "HEAD", "refs/heads/main")
            git("config", "user.name", "tester")
            git("config", "user.email", "tester@example.invalid")
            git("config", "commit.gpgsign", "false")
        git("add", "--", ".")
        git("commit", "-qm", "Initialize disposable completion workspace")
    return task
