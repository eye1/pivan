"""Historical fixture readers and new-profile finalizer contract.

The old executable/prose close corpus is retired. Structured close, provider,
crash/retry and public integration controls live in the delivery/close suites.
"""
from __future__ import annotations
import importlib.util
import json
from pathlib import Path
import shutil
import sys

import pytest

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / 'tools/pivan-harness'
spec = importlib.util.spec_from_file_location('rh_task_finalize', HARNESS_ROOT / 'runtime/agent/rh-task-finalize.py')
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


def copy_script(workspace, name):
    scripts = workspace / 'scripts/agent'
    scripts.mkdir(parents=True, exist_ok=True)
    shutil.copy2(HARNESS_ROOT / 'runtime/agent' / name, scripts / name)


def make_workspace(root, *, kanban=True, status='🟡 In progress', progress='90%', phase_box='x',
                   lane='Review/PR', substate='Done evidence pending', run_state='succeeded',
                   evidence='Retained historical fixture', last_outcome='Retained worker outcome',
                   malformed_index=False, repositories=None, remote_ci=None, transitions=None):
    """Historical data constructor; it intentionally supplies no new close grant."""
    root = root.resolve()
    (root / 'AGENTS.md').write_text('# fixture\n')
    (root / 'README.md').write_text('# Fixture\n\n## Initiatives\n\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n| [E9999-fixture](epics/E9999-fixture/INDEX.md) | □□□□□□□□□□ 0% | 🟡 In progress | 1 active |\n')
    epic = root / 'epics/E9999-fixture'
    task = epic / 'T0999-fixture'
    task.mkdir(parents=True)
    (epic / 'epic.md').write_text('# Epic — Fixture\n\n**Status:** 🟡 In progress\n')
    (epic / 'INDEX.md').write_text('# Broken index\n' if malformed_index else '# Epic — Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n| T0999 | [fixture](T0999-fixture/checklist.md) | □□□□□□□□□□ 0% | 🟡 In progress |\n')
    (task / 'checklist.md').write_text(f'# Task T0999 — Fixture\n\n## Status: {status}\n**Epic:** E9999-fixture\n**Progress:** {progress}\n\n## 👉 What\'s left\n\n- Close the task.\n\n## Goal\n\nFixture task.\n\n## Phases\n\n### Phase 1 — Fixture\n- [{phase_box}] Fixture work complete.\n\n## Notes\n\nFixture notes.\n')
    if kanban:
        metadata = {'schemaVersion': 1, 'modeType': 'Dispatcher-managed', 'autonomyLevel': 'A3',
            'ownerSession': None, 'lastUpdated': '2026-06-19T12:00:00Z', 'allowedActions': [],
            'forbiddenActions': [], 'timeBudget': None, 'stopConditions': [], 'lanePersona': None,
            'hitlGates': {'qaManualSmoke': False, 'reviewPr': False}, 'currentLane': lane,
            'substate': substate, 'returnCount': 0, 'targetReturnLane': None,
            'repositories': repositories or [], 'guardrails': [], 'handoffNextAction': 'Close task.',
            'handoffResumePrompt': None, 'handoffEvidence': evidence, 'transitions': transitions or [],
            'pushback': None, 'scheduler': {'runState': run_state, 'runId': 'run-1', 'attempt': 1,
                'controller': 'fixture', 'taskPath': str(task), 'version': None, 'piSession': None,
                'piSessionName': None, 'piSessionPath': None, 'continuationOf': None, 'executionModel': None,
                'sessionCostUsd': None, 'started': '2026-06-19T11:00:00Z', 'lastHeartbeat': '2026-06-19T12:00:00Z',
                'pauseRequested': None, 'stopRequested': None, 'stopReason': None, 'lastOutcome': last_outcome},
            'warnings': [], 'historicalExecutionEvidence': []}
        if remote_ci is not None:
            metadata['remoteCi'] = remote_ci
        (task / 'kanban.json').write_text(json.dumps(metadata, indent=2) + '\n')
    (task / '.lock').write_text(json.dumps({'owner': 'tester', 'started': '2026-06-19T12:00:00Z'}))
    for name in ('rh-checklist.py', 'rh-kanban-terminal-state.py', 'rh-sync-progress.py'):
        copy_script(root, name)
    return task


def make_delivery_workspace(root, *, scheduler=True, **kwargs):
    """Explicit v3 no-source fixture; facts are data, never native consent."""
    kwargs.setdefault('lane', 'QA')
    kwargs.setdefault('substate', 'Working')
    kwargs.setdefault('run_state', 'running')
    task = make_workspace(root, kanban=True, **kwargs)
    path = task / 'kanban.json'
    value = json.loads(path.read_text())
    value.update(schemaVersion=3, phaseDeclaredAt=None,
                 localValidation={'version': 2, 'legacyFailure': None, 'requirements': [], 'observations': []})
    if not scheduler:
        value['scheduler'] = None
    path.write_text(json.dumps(value))
    from task_delivery import identity
    (task / 'delivery-facts.json').write_text(json.dumps({'version': 1, 'taskIdentity': identity(task),
        'repositories': {}, 'noSource': 'Disposable textual fixture; no repository, release fragment or visual surface. Actual checklist/progress helpers are the textual evidence; native authority is separately tested.'}))
    return task


def add_dependent_task(root, *, epic_slug='E9998-dependent', task_dir_name='T0123-dependent',
                       status='🔴 Blocked', progress='0%', blockers=None, notes='Dependent notes.', malformed_index=False):
    epic = root / 'epics' / epic_slug
    task = epic / task_dir_name
    task.mkdir(parents=True)
    if not (epic / 'epic.md').exists():
        (epic / 'epic.md').write_text('# Epic — Dependent\n\n**Status:** 🟡 In progress\n')
    if malformed_index or not (epic / 'INDEX.md').exists():
        (epic / 'INDEX.md').write_text('# Broken dependent index\n' if malformed_index else f'# Epic — Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n| {task_dir_name[:5]} | [dependent]({task_dir_name}/checklist.md) | {progress} | {status} |\n')
    blocked = ''.join('Blocked by: ' + blocker + '\n' for blocker in blockers or [])
    (task / 'checklist.md').write_text(f'# Task {task_dir_name[:5]} — Dependent\n\n## Status: {status}\n{blocked}**Epic:** {epic_slug}\n**Progress:** {progress}\n\n## 👉 What\'s left\n\n- Resume when blockers clear.\n\n## Goal\n\nDependent task.\n\n## Phases\n\n### Phase 1 — Dependent\n- [ ] Dependent work.\n\n## Notes\n\n{notes}\n')
    return task


@pytest.mark.parametrize('kanban', [False, True])
def test_historical_or_metadata_free_tasks_cannot_execute_new_close(tmp_path, kanban):
    task = make_workspace(tmp_path, kanban=kanban)
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    answer = mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner='tester')
    assert answer.outcome == 'blocked' and answer.closure == 'not-closed'
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == before


def test_obsolete_finalizer_engines_are_removed():
    for name in ('set_checklist_done', 'set_kanban_done', 'run_terminal_verifier', 'unblock_dependents',
                 'contains_validation_failure', 'append_evidence_note'):
        assert not hasattr(mod, name), name
