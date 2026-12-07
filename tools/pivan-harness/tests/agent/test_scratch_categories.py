from datetime import timedelta
import json
import os
import stat

import pytest

from retention_workspace import NOW, retention
from test_scratch_expiry import closed
from task_scratch import task_scratch_path
from task_scratch_categories import resolve, verify, receipt_name


def categories(workspace):
    root, task, scratch, _ = closed(workspace, NOW)
    scratch.chmod(0o700)
    evidence = resolve(task, "evidence", create=True)
    disposable = resolve(task, "disposable", create=True)
    (evidence / "log").write_text("recovery")
    (disposable / "binary").write_text("rebuildable")
    return root, task, scratch, evidence, disposable


def test_resolution_is_read_only_private_and_root_compatible(workspace):
    root, task, scratch = workspace
    before = set(scratch.iterdir())
    assert resolve(task, "evidence") == scratch / "evidence"
    assert set(scratch.iterdir()) == before
    assert not (root / "scratch.noindex/.pivan-maintenance").exists()
    scratch.chmod(0o700)
    for category in ("evidence", "disposable"):
        target = task_scratch_path(task, create=True, category=category)
        assert stat.S_IMODE(target.stat().st_mode) == 0o700
        assert task_scratch_path(task, create=True, category=category) == target
        verify(task, category)
    assert task_scratch_path(task) == scratch
    for category in ("unknown", "../disposable", "/disposable", ""):
        with pytest.raises(ValueError):
            resolve(task, category, create=True)


def historical_marker(task, disposable):
    proof = verify(task, "disposable")
    marker = disposable / (".pivan-category-" + proof["marker"]["name"])
    marker.write_bytes(b"preserve-recovery-v1\n")
    return marker


def snapshot(root):
    result = {}
    for path in root.rglob("*"):
        info = path.lstat()
        result[str(path.relative_to(root))] = (info.st_ino, info.st_mode, info.st_size,
            info.st_mtime_ns, info.st_ctime_ns,
            path.read_bytes() if stat.S_ISREG(info.st_mode) else None)
    return result


@pytest.mark.parametrize("legacy", [False, True])
@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
@pytest.mark.parametrize("seconds,deleted", [(21599.999999, False), (21600, True), (21600.000001, True), (172800, True)])
def test_disposable_six_hours_evidence_survives_48_hours(workspace, seconds, deleted, status, legacy):
    root, task, scratch, evidence, disposable = categories(workspace)
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("✅ Done", status))
    if legacy:
        historical_marker(task, disposable)
    outside = root / "outside"
    outside.mkdir()
    (outside / "sentinel").write_text("outside")
    (disposable / "source-alias").symlink_to(outside, target_is_directory=True)
    (scratch / "source-worktree").symlink_to(outside, target_is_directory=True)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=seconds))
    assert disposable.exists() != deleted, result
    assert (evidence / "log").read_text() == "recovery"
    assert (scratch / "evidence.log").exists()
    assert (scratch / "source-worktree").is_symlink()
    assert (outside / "sentinel").read_text() == "outside"
    assert task.exists()


@pytest.mark.parametrize("legacy", [False, True])
@pytest.mark.parametrize("seconds,exists", [(604799.999999, True), (604800, False), (604800.000001, False)])
def test_default_evidence_seven_days(workspace, seconds, exists, legacy):
    root, task, scratch, evidence, disposable = categories(workspace)
    if legacy:
        historical_marker(task, disposable)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(seconds=seconds))
    assert scratch.exists() == exists, result
    assert evidence.exists() == exists


@pytest.mark.parametrize("legacy", [False, True])
@pytest.mark.parametrize("damage", ["missing", "forged", "stale", "marker", "hardlink", "foreign"])
def test_invalid_classification_never_shortens_age(workspace, damage, legacy):
    root, task, scratch, evidence, disposable = categories(workspace)
    if legacy:
        historical_marker(task, disposable)
    receipt = root / "scratch.noindex/.pivan-maintenance" / receipt_name(task, "disposable")
    data = json.loads(receipt.read_text())
    if damage == "missing":
        receipt.unlink()
    elif damage == "forged":
        data["exclusive"] = "true"
        receipt.write_text(json.dumps(data))
    elif damage == "foreign":
        data["paths"]["task"] += "-foreign"
        receipt.write_text(json.dumps(data))
    elif damage == "stale":
        disposable.rename(scratch / "old-disposable")
        disposable.mkdir(mode=0o700)
        (disposable / "sentinel").write_text("unclassified")
    else:
        marker = disposable / (".pivan-category-" + data["marker"]["name"])
        if damage == "marker":
            marker.unlink()
        else:
            os.link(marker, scratch / "linked-marker")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=48))
    assert disposable.exists() and evidence.exists(), result
    assert any(row.get("category") == "disposable" and row["state"] == "skipped" for row in result["items"])
    with pytest.raises((OSError, ValueError)):
        resolve(task, "disposable", create=True)


def test_named_collision_and_nonprivate_root_preserved(workspace):
    _, task, scratch = workspace
    scratch.chmod(0o700)
    target = scratch / "disposable"
    target.mkdir(mode=0o700)
    (target / "old").write_text("unclassified")
    with pytest.raises((OSError, ValueError)):
        resolve(task, "disposable", create=True)
    assert (target / "old").read_text() == "unclassified"
    scratch.chmod(0o755)
    evidence = resolve(task, "evidence", create=True)
    assert stat.S_IMODE(evidence.stat().st_mode) == 0o700
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o755
    scratch.chmod(0o777)
    with pytest.raises(ValueError, match="private"):
        resolve(task, "evidence", create=True)
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o777


def test_observed_category_replacement_retained(workspace, monkeypatch):
    root, _, scratch, evidence, disposable = categories(workspace)
    original = retention.apply_candidate
    def substitute(*args, **kwargs):
        row = args[4]
        if row.get("category"):
            disposable.rename(scratch / "original")
            disposable.mkdir(mode=0o700)
            (disposable / "replacement").write_text("preserve")
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "apply_candidate", substitute)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert (disposable / "replacement").read_text() == "preserve", result
    assert evidence.exists()


def test_reopen_and_reallocation_never_refresh_closure(workspace):
    root, task, _, evidence, disposable = categories(workspace)
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not disposable.exists()
    recreated = resolve(task, "disposable", create=True)
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not recreated.exists() and evidence.exists()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n**Closed at:** 2020-01-01T00:00:00Z\n")
    recreated = resolve(task, "disposable", create=True)
    retention.sweep(root, apply=True, now=NOW + timedelta(days=20))
    assert recreated.exists() and evidence.exists()


@pytest.mark.parametrize("closure", ["", "**Closed at:** invalid\n", "**Closed at:** 2099-01-01T00:00:00Z\n",
    "**Closed at:** 2020-01-01T00:00:00Z\n**Closed at:** 2020-01-02T00:00:00Z\n"])
def test_historical_marker_invalid_closure_retains_without_observation_writes(workspace, closure):
    root, task, _, evidence, disposable = categories(workspace)
    historical_marker(task, disposable)
    (task / "checklist.md").write_text("## Status: ✅ Done\n" + closure)
    before = snapshot(root)
    observed = retention.sweep(root, now=NOW + timedelta(days=8))
    assert observed["counts"].get("eligible", 0) == 0, observed
    assert snapshot(root) == before
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert disposable.exists() and evidence.exists(), result


def test_historical_marker_reopen_reclose_and_bookkeeping_use_only_current_clock(workspace):
    root, task, _, evidence, disposable = categories(workspace)
    historical_marker(task, disposable)
    checklist = task / "checklist.md"
    checklist.write_text("## Status: 🟡 In progress\n**Closed at:** 2020-01-01T00:00:00Z\n")
    retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert disposable.exists() and evidence.exists()
    checklist.write_text("## Status: ✅ Done\n**Closed at:** " + retention.iso(NOW) + "\n\n## Notes\nNew bookkeeping, same closure.\n")
    retention.sweep(root, apply=True, now=NOW + timedelta(seconds=21599.999999))
    assert disposable.exists()
    retention.sweep(root, apply=True, now=NOW + timedelta(seconds=21600))
    assert not disposable.exists() and evidence.exists()


def test_marker_damaged_between_observation_and_effect_never_shortens_retention(workspace, monkeypatch):
    root, task, _, evidence, disposable = categories(workspace)
    marker = historical_marker(task, disposable)
    original = retention.apply_candidate
    def damage(*args, **kwargs):
        if args[4].get("category"):
            marker.write_bytes(b"invalid-marker")
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "apply_candidate", damage)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert disposable.exists() and evidence.exists(), result
    assert marker.read_bytes() == b"invalid-marker"


def test_legacy_marker_verifies_and_resolves_without_writes(workspace):
    root, task, _, _, disposable = categories(workspace)
    marker = historical_marker(task, disposable)
    before = snapshot(root)
    assert verify(task, "disposable")["category"] == "disposable"
    assert resolve(task, "disposable") == disposable
    assert resolve(task, "disposable", create=True) == disposable
    assert marker.read_bytes() == b"preserve-recovery-v1\n"
    assert snapshot(root) == before


@pytest.mark.parametrize("damage", ["truncated", "arbitrary", "oversized", "replaced", "nonprivate", "evidence"])
def test_historical_token_cannot_supply_or_weaken_proof(workspace, damage):
    root, task, _, evidence, disposable = categories(workspace)
    marker = historical_marker(task, disposable)
    category = "disposable"
    if damage == "truncated":
        marker.write_bytes(b"preserve-recovery-v1")
    elif damage == "arbitrary":
        marker.write_bytes(b"another-hold\n")
    elif damage == "oversized":
        marker.write_bytes(b"x" * 65)
    elif damage == "replaced":
        marker.rename(marker.with_suffix(".old"))
        marker.write_bytes(b"preserve-recovery-v1\n")
        marker.chmod(0o600)
    elif damage == "nonprivate":
        marker.chmod(0o644)
    else:
        category = "evidence"
        proof = verify(task, category)
        (evidence / (".pivan-category-" + proof["marker"]["name"])).write_bytes(b"preserve-recovery-v1\n")
    before = snapshot(root)
    with pytest.raises(ValueError):
        verify(task, category)
    assert snapshot(root) == before


def test_historical_marker_without_registration_is_not_adopted(workspace):
    root, task, _, _, disposable = categories(workspace)
    historical_marker(task, disposable)
    (root / "scratch.noindex/.pivan-maintenance" / receipt_name(task, "disposable")).unlink()
    before = snapshot(root)
    with pytest.raises(ValueError, match="was not created by task-scratch"):
        resolve(task, "disposable", create=True)
    assert snapshot(root) == before


@pytest.mark.parametrize("evidence_seconds", [604800, 36000])
def test_submitted_images_use_real_resolver_and_configured_evidence_expiry(workspace, evidence_seconds):
    import base64
    import hashlib
    from pathlib import Path
    import subprocess
    import sys
    from test_task_scratch import ROOT
    from test_task_retention import git
    from test_terminal_worktree_retention import close
    from test_rh_kanban_remote_ci import canonical
    from task_cleanup_configuration import Policy

    root, first, scratch = workspace
    scratch.chmod(0o700)
    (root / "README.md").write_text("# Disposable workspace\n")
    (root / "AGENTS.md").write_text("# Disposable guidance\n")
    (root / ".agents/skills").mkdir(parents=True)
    (root / ".gitignore").write_text("/scratch.noindex/\n/artifacts/\n")
    second = first.parent / "T0002-second"
    second.mkdir()
    tasks = [first, second]
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=")
    staging = root / "session-staging.png"
    staging.write_bytes(png)
    artifact = root / "artifacts/E0005/T0001/input-images/historical.png"
    artifact.parent.mkdir(parents=True)
    artifact.write_bytes(b"historical artifact sentinel")
    destinations = []
    cli = ROOT / "tools/pivan-harness/cli.py"
    for task in tasks:
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        env = {**os.environ, "PIVAN_TASK_PATH": str(first), "PIVAN_TASK_SCRATCH": str(scratch)}
        result = subprocess.run([sys.executable, str(cli), "--workspace", str(root),
            "task-scratch", "path", str(task), "--category", "evidence", "--create"],
            env=env, capture_output=True, text=True)
        assert result.returncode == 0, result.stderr
        evidence = Path(result.stdout.strip())
        assert evidence == task_scratch_path(task) / "evidence"
        verify(task, "evidence")
        inputs = evidence / "input-images"
        inputs.mkdir()
        destination = inputs / "submitted-01.png"
        with destination.open("xb") as stream:
            stream.write(staging.read_bytes())
        assert destination.stat().st_size == len(png)
        assert hashlib.sha256(destination.read_bytes()).digest() == hashlib.sha256(png).digest()
        with pytest.raises(FileExistsError):
            destination.open("xb")
        assert destination.read_bytes() == png
        relative = os.path.relpath(destination, task)
        for document in ("checklist.md", "tech-spec.md"):
            with (task / document).open("a") as stream:
                stream.write(f"\n[Submitted screenshot]({relative})\nLocal-only; links expire with configured evidence scratch.\n")
            assert (task / relative).resolve() == destination.resolve()
        git(root, "check-ignore", str(destination))
        assert not git(root, "ls-files", "--", str(destination))
        smoke = evidence / "screenshots"
        smoke.mkdir()
        (smoke / "capture.png").write_bytes(b"independent generated smoke")
        disposable = resolve(task, "disposable", create=True)
        (disposable / "runtime").write_bytes(b"rebuildable")
        destinations.append(destination)
    assert destinations[0] != destinations[1]
    staging.unlink()
    policy = Policy(evidenceScratchSeconds=evidence_seconds)
    retention.sweep(root, apply=True, now=NOW + timedelta(days=20), policy=policy)
    assert all(path.read_bytes() == png for path in destinations)
    for task in tasks:
        close(root, task, canonical(), NOW)
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=6), policy=policy)
    assert all(path.read_bytes() == png for path in destinations)
    assert all(not (task_scratch_path(task) / "disposable").exists() for task in tasks)
    (second / "checklist.md").write_text("## Status: 🟡 In progress\n")
    retention.sweep(root, apply=True, now=NOW + timedelta(seconds=evidence_seconds), policy=policy)
    assert not destinations[0].exists()
    assert destinations[1].read_bytes() == png
    assert artifact.read_bytes() == b"historical artifact sentinel"


def test_real_source_category_cli_and_retired_preserve_refusal(workspace):
    import subprocess
    import sys
    from test_task_scratch import ROOT
    root, task, scratch = workspace
    scratch.chmod(0o700)
    (root / "README.md").write_text("# Disposable workspace\n")
    (root / "AGENTS.md").write_text("# Disposable guidance\n")
    (root / ".agents/skills").mkdir(parents=True)
    cli = ROOT / "tools/pivan-harness/cli.py"
    command = [sys.executable, str(cli), "--workspace", str(root), "task-scratch"]
    result = subprocess.run(command + ["path", str(task), "--category", "disposable", "--create"], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == str(scratch / "disposable")
    before = snapshot(root)
    result = subprocess.run(command + ["preserve", str(task), "--category", "disposable"], capture_output=True, text=True)
    assert result.returncode != 0 and "invalid choice" in result.stderr
    assert not result.stdout
    assert snapshot(root) == before
    verify(task, "disposable")


@pytest.mark.parametrize("mode", [0o755, 0o700])
def test_unregistered_category_folder_names_cause_and_fix(workspace, mode):
    _, task, scratch = workspace
    scratch.chmod(0o700)
    target = scratch / "disposable"
    target.mkdir()
    target.chmod(mode)
    (target / "old").write_text("unclassified")
    with pytest.raises(ValueError) as refused:
        resolve(task, "disposable", create=True)
    message = str(refused.value)
    assert "was not created by task-scratch" in message
    assert f"rerun pivan-harness task-scratch path {task} --category disposable --create" in message
    assert "Errno" not in message and "owner-private" not in message
    with pytest.raises(ValueError, match="was not created by task-scratch"):
        verify(task, "disposable")
    assert (target / "old").read_text() == "unclassified"
    assert stat.S_IMODE(target.stat().st_mode) == mode


def test_registered_category_still_verifies_after_unregistered_sibling_refused(workspace):
    _, task, scratch = workspace
    scratch.chmod(0o700)
    evidence = resolve(task, "evidence", create=True)
    disposable = scratch / "disposable"
    disposable.mkdir(mode=0o700)
    with pytest.raises(ValueError, match="was not created by task-scratch"):
        resolve(task, "disposable", create=True)
    assert resolve(task, "evidence", create=True) == evidence
    assert verify(task, "evidence")["category"] == "evidence"
