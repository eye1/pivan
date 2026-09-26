import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location('progress_migration', ROOT / 'tools/pivan-harness/runtime/agent/rh-migrate-checklist-progress.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def fixture(tmp_path):
    task = tmp_path / 'epics/E0005-pivan/T0001-example'
    task.mkdir(parents=True)
    checklist = task / 'checklist.md'
    data = b'# Task T0001\r\n## Status: test\r\n**Progress:** 20%\r\n**Epic:** E0005-pivan\r\n## Notes\r\n**Progress:** historical example\r\n'
    checklist.write_bytes(data)
    return task, checklist, data


def test_preview_preservation_idempotence_and_exclusions(tmp_path):
    task, checklist, data = fixture(tmp_path)
    version = task / 'v1'
    version.mkdir()
    (version / 'checklist.md').write_bytes(data)
    content = task / 'content'
    content.mkdir()
    (content / 'checklist.md').write_bytes(data)
    outside = tmp_path / 'outside'
    outside.mkdir()
    (outside / 'checklist.md').write_bytes(data)
    (task.parent / 'T0002-alias').symlink_to(outside, target_is_directory=True)
    plan = mod.inventory(tmp_path)
    assert checklist.read_bytes() == data
    assert len(plan['entries']) == 2
    assert plan['skipped'][0]['reason'] == 'symlink excluded'
    assert mod.apply(tmp_path, plan, writers_quiesced=True) == 2
    assert checklist.read_bytes() == data.replace(b'**Progress:** 20%\r\n', b'')
    assert (content / 'checklist.md').read_bytes() == data
    assert (outside / 'checklist.md').read_bytes() == data
    assert mod.apply(tmp_path, mod.inventory(tmp_path), writers_quiesced=True) == 0


def test_stale_plan_and_writer_locks_refuse_before_mutation(tmp_path):
    task, checklist, data = fixture(tmp_path)
    plan = mod.inventory(tmp_path)
    with pytest.raises(ValueError, match='quiesce'):
        mod.apply(tmp_path, plan, writers_quiesced=False)
    checklist.write_bytes(data + b'new work\n')
    with pytest.raises(ValueError, match='inventory changed'):
        mod.apply(tmp_path, plan, writers_quiesced=True)
    assert checklist.read_bytes() == data + b'new work\n'
    plan = mod.inventory(tmp_path)
    (task / '.lock').write_text(json.dumps({'owner': 'foreign'}))
    with pytest.raises(ValueError, match='active writer'):
        mod.apply(tmp_path, plan, writers_quiesced=True)
    with pytest.raises(ValueError, match='foreign writer'):
        mod.apply(tmp_path, plan, writers_quiesced=True, allowed_task=task.relative_to(tmp_path).as_posix(), owner='self')
    assert checklist.read_bytes() == data + b'new work\n'


def test_symlink_swap_and_ambiguous_metadata_refuse(tmp_path):
    task, checklist, data = fixture(tmp_path)
    plan = mod.inventory(tmp_path)
    target = tmp_path / 'target.md'
    target.write_bytes(data)
    checklist.unlink()
    checklist.symlink_to(target)
    with pytest.raises(ValueError, match='inventory changed'):
        mod.apply(tmp_path, plan, writers_quiesced=True)
    assert target.read_bytes() == data
    checklist.unlink()
    checklist.write_bytes(b'**Progress:** 10%\n## Status: test\n')
    plan = mod.inventory(tmp_path)
    assert 'ambiguous' in plan['skipped'][0]['reason']
    with pytest.raises(ValueError, match='ambiguous'):
        mod.apply(tmp_path, plan, writers_quiesced=True)


def test_fenced_and_historical_examples_preserved():
    data = b'# Task\n## Status: test\n```md\n**Progress:** example\n```\n**Progress:** 20%\n## Notes\n**Progress:** history\n'
    assert mod.transform(data) == data.replace(b'**Progress:** 20%\n', b'')


def test_late_edit_stops_without_overwriting(tmp_path, monkeypatch):
    _, checklist, data = fixture(tmp_path)
    plan = mod.inventory(tmp_path)
    real = mod.replace_reviewed
    def edit_then_replace(root, entry):
        checklist.write_bytes(data + b'late edit\n')
        real(root, entry)
    monkeypatch.setattr(mod, 'replace_reviewed', edit_then_replace)
    with pytest.raises(ValueError, match='stale checklist'):
        mod.apply(tmp_path, plan, writers_quiesced=True)
    assert checklist.read_bytes() == data + b'late edit\n'
    assert not list(checklist.parent.glob('.progress-migration-*'))
