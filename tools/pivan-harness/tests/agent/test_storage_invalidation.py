"""T1645: metadata hint is physically bound, protected and pre-effect only."""
from unittest.mock import patch

import pytest

from test_task_retention import retention, workspace  # noqa: F401
import task_retention_identity as identities


def test_hint_refuses_replaced_root_without_touching_replacement(workspace):
    root, _, scratch = workspace
    expected = identities.current(scratch)
    scratch.rename(scratch.with_name("original"))
    scratch.mkdir()
    (scratch / "keep").write_bytes(b"replacement")
    before = scratch.stat()
    with pytest.raises(ValueError, match="measurement root replaced"):
        retention.invalidate_scratch_measurement(root, scratch, expected, retention.legacy_safety())
    assert scratch.stat().st_mtime_ns == before.st_mtime_ns
    assert (scratch / "keep").read_bytes() == b"replacement"


def test_hint_refuses_protection_without_permission_or_content_changes(workspace):
    root, _, scratch = workspace
    before = scratch.stat()
    safety = retention.legacy_safety()
    with patch.object(safety, "directory_has_acl", return_value=True):
        with pytest.raises(ValueError, match="protected/foreign"):
            retention.invalidate_scratch_measurement(root, scratch, identities.current(scratch), safety)
    assert scratch.stat().st_mtime_ns == before.st_mtime_ns
    assert scratch.stat().st_mode == before.st_mode
    assert (scratch / "evidence.log").exists()


def test_bound_hint_precedes_recursive_effect_and_survives_failure(workspace):
    root, task, scratch = workspace
    (scratch / "disposable/nested").mkdir(parents=True)
    (scratch / "disposable/nested/gone").write_bytes(b"x" * 8192)
    target = scratch / "disposable"
    old = scratch.stat()
    safety = retention.legacy_safety()

    def fail_after_mutation(*args, **kwargs):
        assert scratch.stat().st_mtime_ns > old.st_mtime_ns
        (target / "nested/gone").unlink()
        raise ValueError("later deterministic refusal")

    from task_scratch_categories import scratch_lease
    with scratch_lease(task, root, operation="fixture effect"):
        with patch.object(safety, "remove_tree_at", side_effect=fail_after_mutation):
            with pytest.raises(ValueError, match="later deterministic refusal"):
                retention.remove_scratch(root, target, *retention.scratch_preflight(root, target, safety),
                                         safety, measurement_root=scratch)
    assert scratch.stat().st_ino == old.st_ino and target.is_dir()
    assert not (target / "nested/gone").exists()
    assert (scratch / "evidence.log").exists()
