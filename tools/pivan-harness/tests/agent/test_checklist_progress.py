import importlib.util
import json
import sys
from pathlib import Path, PurePath

import pytest
from checklist_progress import derived_progress_percent, summarize_phase_leaves, visible_lines
from checklist_rules import verify

ROOT = Path(__file__).resolve().parents[4]
FIXTURES = json.loads((ROOT / 'test-fixtures/checklist-progress.json').read_text())


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), ROOT / 'tools/pivan-harness/runtime/agent' / f'{name}.py')
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize('case', FIXTURES, ids=lambda case: case['name'])
def test_shared_parity_and_read_only_consumers(case, tmp_path):
    content = case['content']
    assert summarize_phase_leaves(content) == (case['checked'], case['total'])
    assert derived_progress_percent(content) == case['percent']
    checklist = tmp_path / 'checklist.md'
    checklist.write_bytes(content.encode())
    if '## Status:' in content:
        assert load('rh-sync-progress').parse_checklist(checklist)[2] == case['percent']
        assert load('rh-index-audit').read_checklist_state(checklist)[2] == case['percent']
    assert checklist.read_bytes() == content.encode()


@pytest.mark.parametrize('metadata', ['', '**Progress:** broken 100%\n', '**Progress:** ░░░░░░░░░░ 0%\n'])
def test_metadata_free_and_legacy_cancelled_checklists_validate(metadata):
    content = f'''# Task T0001 — Fixture
## Status: 🟡 In progress
**Epic:** E0005-pivan
{metadata}
## 👉 What's left
- [x] Phase 1 — Work
## Goal
Test.
## Phases
### Phase 1 — Work
- [-] Removed
- [X] Done
```
- [ ] Example
```
'''
    assert verify(visible_lines(content), PurePath('checklist.md')) == []
    assert summarize_phase_leaves(content) == (1, 1)
    pending_child = content.replace('- [-] Removed', '- [-] Parent\n  - [ ] Child')
    assert summarize_phase_leaves(pending_child) == (1, 2)
    assert verify(visible_lines(pending_child), PurePath('checklist.md')) == []


def test_finalizer_changes_only_lifecycle_and_never_adds_progress(tmp_path):
    finalizer = load('rh-task-finalize')
    for metadata in ['', '**Progress:** legacy 3%\n']:
        path = tmp_path / 'checklist.md'
        content = f'## Status: 🟡 In progress\n{metadata}## Phases\n- [-] Removed\n'
        path.write_text(content)
        assert finalizer.set_checklist_done(path)
        from task_closure import fact
        closed = path.read_text()
        at, identity = fact(closed)
        expected = content.replace('🟡 In progress', '✅ Done').replace(
            '## Status: ✅ Done\n', f'## Status: ✅ Done\n**Closed at:** {at}\n**Closure ID:** {identity}\n')
        assert closed == expected
        assert not finalizer.set_checklist_done(path)
        assert path.read_text() == closed


def test_rounded_hundred_does_not_grant_readiness():
    content = next(case['content'] for case in FIXTURES if case['name'] == 'fraction-199-200')
    assert derived_progress_percent(content) == 100
    assert summarize_phase_leaves(content) == (199, 200)
