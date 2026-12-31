import json
from pathlib import Path, PurePath

import pytest
import task_finalize as finalizer
from checklist_progress import derived_progress_percent, summarize_phase_leaves, visible_lines
from checklist_rules import verify
from task_index_checklist import checklist_state

ROOT = Path(__file__).resolve().parents[4]
FIXTURES = json.loads((ROOT / 'test-fixtures/checklist-progress.json').read_text())


@pytest.mark.parametrize('case', FIXTURES, ids=lambda case: case['name'])
def test_shared_parity_and_index_state(case):
    content = case['content']
    assert summarize_phase_leaves(content) == (case['checked'], case['total'])
    assert derived_progress_percent(content) == case['percent']
    if '## Status:' in content:
        assert checklist_state(content)[2] == case['percent']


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
    for metadata in ['', '**Progress:** legacy 3%\n']:
        path = tmp_path / 'checklist.md'
        content = f'## Status: 🟡 In progress\n{metadata}## Phases\n- [-] Removed\n'
        path.write_text(content)
        assert finalizer.set_checklist_closed(path)
        from task_closure import fact
        closed = path.read_text()
        at, identity = fact(closed)
        expected = content.replace('🟡 In progress', '✅ Done').replace(
            '## Status: ✅ Done\n', f'## Status: ✅ Done\n**Closed at:** {at}\n**Closure ID:** {identity}\n')
        assert closed == expected
        assert not finalizer.set_checklist_closed(path)
        assert path.read_text() == closed


def test_rounded_hundred_does_not_grant_readiness():
    content = next(case['content'] for case in FIXTURES if case['name'] == 'fraction-199-200')
    assert derived_progress_percent(content) == 100
    assert summarize_phase_leaves(content) == (199, 200)
