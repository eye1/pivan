"""Cross-language behavior and reader/writer compatibility, not close authority."""
import importlib.util
import json
import sys
from pathlib import Path

import pytest
from checklist_progress import derived_progress_percent, summarize_phase_leaves, has_unchecked_phase_items

ROOT = Path(__file__).resolve().parents[4]
FIXTURES = json.loads((ROOT / 'tooling/fixtures/checklist-progress.json').read_text())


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
        assert load('rh-index-audit').read_checklist_state(checklist)[1] == case['percent']
    assert checklist.read_bytes() == content.encode()


@pytest.mark.parametrize('metadata', ['', '**Progress:** broken 100%\n', '**Progress:** ░░░░░░░░░░ 0%\n'])
def test_metadata_free_and_legacy_cancelled_checklists_validate(metadata, tmp_path):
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
    assert load('rh-checklist')._verify_content(content, tmp_path / 'checklist.md') == []
    assert not has_unchecked_phase_items(content)
    pending_child = content.replace('- [-] Removed', '- [-] Parent\n  - [ ] Child')
    assert has_unchecked_phase_items(pending_child)
    assert any('R13' in item for item in load('rh-checklist')._verify_content(pending_child, tmp_path / 'checklist.md'))


def test_finalizer_changes_only_status_and_never_adds_progress(tmp_path, monkeypatch):
    from test_rh_task_finalize import make_delivery_workspace
    finalizer = load('rh-task-finalize')
    monkeypatch.delenv('PI_SESSION_FILE', raising=False)
    monkeypatch.delenv('PIVAN_TASK_PATH', raising=False)
    for index, metadata in enumerate(['', '**Progress:** legacy 3%\n']):
        root = tmp_path / str(index)
        root.mkdir()
        task = make_delivery_workspace(root)
        path = task / 'checklist.md'
        content = path.read_text().replace('**Progress:** 90%\n', metadata)
        path.write_text(content)
        assert not finalizer.checklist_has_unchecked_phase_items(path)
        ctx = finalizer.resolve_context(task)
        assert finalizer.finalize(ctx, close_authorized=True, current_owner='tester').closure == 'closed'
        assert path.read_text() == content.replace('🟡 In progress', '✅ Done')
        assert finalizer.finalize(ctx, close_authorized=True, current_owner='tester').closure == 'closed'
        assert path.read_text() == content.replace('🟡 In progress', '✅ Done')
    path.write_text('## Phases\n- [-] Parent\n  + [ ] Pending\n')
    assert finalizer.checklist_has_unchecked_phase_items(path)


def test_rounded_hundred_does_not_grant_readiness():
    content = next(case['content'] for case in FIXTURES if case['name'] == 'fraction-199-200')
    assert derived_progress_percent(content) == 100
    assert has_unchecked_phase_items(content)
