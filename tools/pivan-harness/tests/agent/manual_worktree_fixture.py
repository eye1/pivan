import json
import sys

import pytest

from harness_kit import build_task, write_raw
import source_worktree_lifecycle as lifecycle
import task_manual_settlement as manual_settlement
from retention_workspace import git, retention


@pytest.fixture(autouse=True)
def isolate(monkeypatch):
    monkeypatch.setattr(lifecycle, 'retention', retention)
    monkeypatch.setattr(lifecycle, 'target_use', lambda *_: None)
    monkeypatch.setattr(manual_settlement, 'current_use', lambda *_: None)
    monkeypatch.setitem(sys.modules, 'task_retention', retention)


def check(resources, token=None):
    return lifecycle.execute(resources[0], str(resources[4]), expected=token)


def commit(root):
    git(root, 'add', '.')
    git(root, 'commit', '--allow-empty', '-m', 'manual replay fixture')


def other_task(resources, records, *, terminal=False):
    root, task, _, _, _, metadata = resources
    status = '✅ Done' if terminal else '🟡 In progress'
    mark = 'x' if terminal else ' '
    other = build_task(task.parent / 'T0002-other', status=status, items=((mark, 'Fixture work complete.'),))
    data = {**metadata, 'repositories': records, 'currentLane': 'Done' if terminal else 'Coding'}
    write_raw(other / 'kanban.json', json.dumps(data))
    commit(root)
    return other, data
