"""Device renumbering is not ownership; real replacements still are (T1475)."""
from datetime import timedelta
import json
import shutil

import pytest

from test_task_retention import workspace, retention, NOW, git  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_terminal_worktree_retention import close
import task_worktree_owner as ownership


@pytest.mark.parametrize("replacement", [None, "task", "target", "admin"])
def test_complete_legacy_receipt_after_device_change(resources, replacement):
    root, task, _, primary, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    admin = ownership.registration(target)
    receipt_path = admin / ownership.NAME
    receipt = json.loads(receipt_path.read_text())
    receipt.pop("scheduledBinding", None)  # exercise actual pre-T1475 storage
    for field in ("workspaceIdentity", "taskIdentity", "identity", "registration"):
        receipt[field][0] += 1  # only the obsolete observation changes
    receipt_path.write_text(json.dumps(receipt))
    before = receipt_path.read_bytes()
    refs = git(primary, "show-ref")
    if replacement:
        path = {"task": task, "target": target, "admin": admin}[replacement]
        saved = path.with_name("saved-" + path.name)
        path.rename(saved)
        shutil.copytree(saved, path)
    inspected = retention.sweep(root, now=NOW)
    assert receipt_path.read_bytes() == before
    supported = all(receipt[field][3] is not None for field in ("workspaceIdentity", "taskIdentity", "identity", "registration"))
    if replacement is None and supported:
        assert any(row.get("target") == str(target) and row["state"] == "eligible"
                   for row in inspected["items"]), inspected
    result = retention.sweep(root, apply=True, now=NOW)
    assert target.exists() is bool(replacement or not supported), result
    assert git(primary, "show-ref") == refs
    assert (task / "checklist.md").exists()


def renumber_observations(monkeypatch):
    import task_retention_identity as identities
    import task_retention_discovery as discovery
    import task_retention_orphans as orphans
    import task_retention_worktrees as worktrees
    from task_scratch import path_identity
    def observe(path):
        value = path_identity(path)
        return [value[0] + 100, *value[1:]]
    for module in (identities, discovery, orphans, worktrees, retention):
        monkeypatch.setattr(module, "path_identity", observe)


@pytest.mark.parametrize("orphan", [False, True])
def test_new_record_roundtrip_and_key_stability(resources, monkeypatch, orphan):
    import task_retention_scheduled as scheduled
    import task_retention_worktrees as worktrees
    root, task, _, _, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    if orphan:
        shutil.rmtree(target)
    resources, failures = scheduled.associated(root, task, metadata, {})
    assert not failures
    proof = worktrees.inspect(root, task, resources[0], scheduled=True)
    key = scheduled.physical_identity(resources[0], proof)
    renumber_observations(monkeypatch)
    new_proof = worktrees.inspect(root, task, resources[0], scheduled=True)
    assert scheduled.physical_identity(resources[0], new_proof) == key
    result = retention.sweep(root, apply=True, now=NOW)
    assert any(row.get("physicalIdentity") == key and row["state"] == "deleted" for row in result["items"]), result


@pytest.mark.parametrize("partial", ["git-link", "admin", "orphan-guard"])
@pytest.mark.parametrize("replacement", [False, True])
def test_old_key_and_nested_proof_reconcile_only_original(resources, monkeypatch, partial, replacement):
    import copy
    import hashlib
    import subprocess
    import task_retention_scheduled as scheduled
    import task_retention_worktrees as worktrees
    import task_retention_orphans as orphans
    import task_retention_identity as identities
    root, task, _, primary, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    admin = ownership.registration(target)
    if partial == "orphan-guard":
        shutil.rmtree(target)
        original = orphans.require_reservation
        def interrupt(*args):
            original(*args)
            raise OSError("fixture interruption after original guard journal/link")
        monkeypatch.setattr(orphans, "require_reservation", interrupt)
    else:
        original = worktrees.subprocess.run
        def interrupt(args, **kwargs):
            if args[:5] == ["git", "-C", str(primary), "worktree", "remove"]:
                (target / ".git").unlink()
                if partial == "admin":
                    shutil.rmtree(admin)
                return subprocess.CompletedProcess(args, 1, "", "fixture partial removal")
            return original(args, **kwargs)
        monkeypatch.setattr(worktrees.subprocess, "run", interrupt)
    failed = retention.sweep(root, apply=True, now=NOW)
    assert any(row["state"] == "failed" for row in failed["items"]), failed
    if partial == "orphan-guard":
        monkeypatch.setattr(orphans, "require_reservation", original)
    else:
        monkeypatch.setattr(worktrees.subprocess, "run", original)
    ledger_path = root / "tmp/.pivan-maintenance/retention-v1.json"
    ledger = json.loads(ledger_path.read_text())
    record = next(row for row in ledger["worktreeTerminals"].values() if row.get("removalProof"))
    # Convert ONLY typed journal identities to the actual old tuple format and
    # old hash algorithm. Owner bytes/content digests remain exactly unchanged.
    proof = record["removalProof"]
    def legacy(value):
        if isinstance(value, list):
            if len(value) == 4 and value[0] == identities.TAG:
                return [99999, *value[1:]]
            return [legacy(item) for item in value]
        if isinstance(value, dict):
            return {key: legacy(item) if key != "owner" else item for key, item in value.items()}
        return value
    record["removalProof"] = legacy(proof)
    proof = record["removalProof"]
    value = [str(target), proof["identity"], proof["registration"], proof["owner"]]
    if partial == "orphan-guard":
        value.extend([proof["mode"], proof["ancestors"], proof["entries"].get(ownership.NAME)])
    old_key = hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()
    ledger["worktreeTerminals"] = {old_key: record}
    ledger_path.write_text(json.dumps(ledger))
    original_proof = copy.deepcopy(proof)
    if replacement:
        target.rename(target.with_name("saved-target"))
        if partial == "orphan-guard":
            target.write_text("foreign reservation")
        else:
            target.mkdir()
            (target / "sentinel").write_text("replacement")
    renumber_observations(monkeypatch)
    before = ledger_path.read_bytes()
    retention.sweep(root, now=NOW + timedelta(hours=1))
    assert ledger_path.read_bytes() == before
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    saved = json.loads(ledger_path.read_text())["worktreeTerminals"]
    assert set(saved) == {old_key}, result
    if replacement:
        assert target.exists()
        assert saved[old_key]["removalProof"] == original_proof
    else:
        assert not target.exists() and not admin.exists(), result
        assert "removalProof" not in saved[old_key]
        again = retention.sweep(root, apply=True, now=NOW + timedelta(hours=2))
        assert not any(row.get("state") == "deleted" for row in again["items"]), again


@pytest.mark.parametrize("problem", ["birth", "type", "inode", "namespace", "version", "incomplete"])
def test_new_binding_disagreement_is_never_authority(resources, problem):
    root, task, _, _, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    path = ownership.registration(target) / ownership.NAME
    receipt = json.loads(path.read_text())
    binding = receipt["scheduledBinding"]
    if problem in ("birth", "type", "inode"):
        index = {"birth": 3, "type": 2, "inode": 1}[problem]
        binding["identities"]["identity"][index] += 1
    elif problem == "namespace":
        binding["worktreeRoot"] += "-foreign"
    elif problem == "version":
        binding["version"] = 2
    else:
        del binding["identities"]["taskIdentity"]
    path.write_text(json.dumps(receipt))
    before = path.read_bytes()
    result = retention.sweep(root, apply=True, now=NOW)
    assert target.exists(), result
    assert path.read_bytes() == before


def test_scratch_planned_before_device_change_still_removes_exact_inode(workspace, monkeypatch):
    root, task, scratch = workspace
    identity, ancestors = retention.scratch_preflight(root, scratch, None)
    renumber_observations(monkeypatch)
    retention.remove_scratch(root, scratch, identity, ancestors, retention.legacy_safety())
    assert not scratch.exists()
    assert (task / "checklist.md").exists()


@pytest.mark.parametrize("problem", ["missing-birth", "unsupported-tag", "duplicate-journal", "wrong-journal-task"])
def test_ambiguous_legacy_evidence_retains_bytes_and_original_effect(resources, monkeypatch, problem):
    import task_retention_worktrees as worktrees
    root, task, _, _, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    if problem in ("missing-birth", "unsupported-tag"):
        path = ownership.registration(target) / ownership.NAME
        receipt = json.loads(path.read_text())
        receipt.pop("scheduledBinding")
        if problem == "missing-birth":
            receipt["identity"][3] = None
        else:
            receipt["identity"][0] = "future-identity-v99"
        path.write_text(json.dumps(receipt))
    else:
        def fail(*args, **kwargs):
            raise OSError("fixture started effect, original target still present")
        original = worktrees.remove
        monkeypatch.setattr(worktrees, "remove", fail)
        retention.sweep(root, apply=True, now=NOW)
        monkeypatch.setattr(worktrees, "remove", original)
        path = root / "tmp/.pivan-maintenance/retention-v1.json"
        ledger = json.loads(path.read_text())
        records = ledger["worktreeTerminals"]
        key = next(iter(records))
        if problem == "duplicate-journal":
            records["0" * 64 if key != "0" * 64 else "1" * 64] = records[key]
        else:
            records[key]["task"] = "epics/E0005-other/T9999-foreign"
        path.write_text(json.dumps(ledger))
    before = path.read_bytes()
    retention.sweep(root, now=NOW + timedelta(hours=1))
    assert path.read_bytes() == before
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    assert target.exists(), result
    assert not any(row.get("target") == str(target) and row["state"] == "deleted" for row in result["items"])
    if problem in ("missing-birth", "unsupported-tag"):
        assert path.read_bytes() == before
    else:
        assert json.loads(path.read_text())["worktreeTerminals"] == json.loads(before)["worktreeTerminals"]


def test_manual_receipt_contract_and_creation_without_birth_remain_independent(resources, monkeypatch):
    import task_retention_identity as identities
    root, task, _, primary, target, _ = resources
    receipt = ownership.owner(target)
    assert receipt["identity"][0] != identities.TAG
    other = target.with_name("t0001-no-birth")
    git(primary, "worktree", "add", "-b", "no-birth", str(other), "main")
    def unavailable(*args):
        raise ValueError("fixture filesystem has no birth evidence")
    monkeypatch.setattr(identities, "binding", unavailable)
    ownership.bind(other, root, task, created=True)
    assert ownership.owner(other)["exclusive"] is True
    assert "scheduledBinding" not in ownership.owner(other)


def test_manual_owner_readers_ignore_historical_device_but_refuse_replacement(resources):
    import json as _json
    import task_scratch
    root, task, _, primary, target, _ = resources
    path = ownership.registration(target) / ownership.NAME
    receipt = _json.loads(path.read_text())
    for field in ("workspaceIdentity", "taskIdentity", "identity", "registration"):
        receipt[field][0] += 11  # OS renumbered devices; same inodes/types/births
    path.write_text(_json.dumps(receipt))
    assert ownership.owner(target)["exclusive"] is True
    # Legacy receipts without birth evidence remain readable by inode/type.
    for field in ("identity", "registration"):
        receipt[field][3] = None
    path.write_text(_json.dumps(receipt))
    assert ownership.owner(target)["exclusive"] is True
    assert task_scratch.same_object([1, 5, 16384, None], [2, 5, 16384, 1.5])
    # Replacement (inode/type) or conflicting birth never matches.
    assert not task_scratch.same_object([1, 5, 16384, 1.0], [1, 6, 16384, 1.0])
    assert not task_scratch.same_object([1, 5, 16384, 1.0], [1, 5, 32768, 1.0])
    assert not task_scratch.same_object([1, 5, 16384, 1.0], [1, 5, 16384, 2.0])
    assert not task_scratch.same_object([1, 5], [1, 5, 16384, 1.0])
    receipt["identity"][1] += 1
    path.write_text(_json.dumps(receipt))
    with pytest.raises(ValueError, match="identity changed"):
        ownership.owner(target)
