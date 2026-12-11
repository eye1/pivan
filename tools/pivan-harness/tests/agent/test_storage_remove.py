import fcntl
import json
import os
from datetime import timedelta
from pathlib import Path
import subprocess
import sys

import pytest

import scratch_filesystem
import storage_lease
import storage_remove
from retention_workspace import NOW, git, retention
from storage_roots import locate
from task_resource_fence import maintenance
from test_storage_report import LATER, POLICY, NoPullRequests, Uses, blob, classifier, close, save_running_owner

CLI = Path(__file__).resolve().parents[2] / "cli.py"


def removal(root, now=LATER, uses=(), **options):
    return storage_remove.Removal(root, now=now, policy=POLICY, classifier=classifier(root, now, uses),
                                  processes=lambda: Uses(uses), **options)


def run(root, paths, dry_run=False, **options):
    return storage_remove.execute(root, [str(path) for path in paths], dry_run=dry_run,
                                  removal=removal(root, **options))


def states(result):
    return [(row["state"], row["reason"]) for row in result["results"]]


def mtime(path):
    return os.lstat(path).st_mtime_ns


@pytest.fixture
def closed(workspace):
    root, task, scratch = workspace
    close(task)
    blob(scratch / "app/target/debug/binary")
    blob(scratch / "evidence/log.txt")
    blob(root / "scratch.noindex/loose-run/out.bin")
    return root, task, scratch


def test_nested_bulk_removal_stamps_the_measured_root_under_lease(closed, monkeypatch):
    root, _, scratch = closed
    before = mtime(scratch)
    held = []
    original = storage_lease.storage_change

    def observe(location, target):
        context = original(location, target)

        class Wrapper:
            def __enter__(self):
                lease = context.__enter__()
                fd = os.open(scratch, os.O_RDONLY | os.O_DIRECTORY)
                try:
                    with pytest.raises(BlockingIOError):
                        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
                finally:
                    os.close(fd)
                held.append(mtime(scratch))
                return lease

            def __exit__(self, *args):
                return context.__exit__(*args)
        return Wrapper()

    traversed = []
    remove_tree = scratch_filesystem.remove_tree_at

    def observe_traversal(parent, name, device, **options):
        if name == "target":
            assert held and mtime(scratch) == held[0]
            target = (scratch / "app/target").stat()
            assert device == target.st_dev
            assert options["expected_identity"] == [target.st_dev, target.st_ino]
            traversed.append(name)
        return remove_tree(parent, name, device, **options)

    monkeypatch.setattr(storage_remove, "storage_change", observe)
    monkeypatch.setattr(scratch_filesystem, "remove_tree_at", observe_traversal)
    result = run(root, [scratch / "app/target"])
    assert traversed == ["target"]
    row = result["results"][0]
    assert row["state"] == "removed" and result["exitCode"] == 0
    assert not (scratch / "app/target").exists() and (scratch / "evidence/log.txt").exists()
    assert row["lease"]["measuredRoot"] == str(scratch) and held[0] > before
    assert row["lease"]["mtimeAfterNs"] > row["lease"]["mtimeBeforeNs"]
    assert result["volumes"] and "freedBytes" in result["volumes"][0]


def test_removing_a_measured_root_stamps_its_container(closed):
    root, _, _ = closed
    container = root / "scratch.noindex"
    result = run(root, [root / "scratch.noindex/loose-run"])
    row = result["results"][0]
    assert row["state"] == "removed" and row["lease"]["measuredRoot"] == str(container)
    assert row["lease"]["ancestors"] == []


def test_dry_run_checks_without_effects_or_stamps(closed):
    root, _, scratch = closed
    before = mtime(scratch)
    result = run(root, [scratch / "app/target"], dry_run=True)
    assert states(result)[0][0] == "wouldRemove" and result["exitCode"] == 0
    assert (scratch / "app/target").exists() and mtime(scratch) == before


@pytest.mark.parametrize("relative, reason", [
    ("", "root or category root"),
    ("scratch.noindex", "root or category root"),
    ("epics/E0005-demo/T0001-example", "task files"),
    ("scratch.noindex/E0005", "epic scratch container"),
    ("scratch.noindex/E0005/T0001/evidence", "inside the retention window"),
    ("scratch.noindex/E0005/T0001/app/target/", "exact absolute normalized"),
    ("scratch.noindex/E0005/T0001/app/*", "globs"),
    ("scratch.noindex/E0005/T0001/app/../app/target", "exact absolute normalized"),
    ("scratch.noindex/.pivan-maintenance", "Pivan internal state"),
])
def test_refusals_before_effects(closed, relative, reason):
    root, _, _ = closed
    (root / "scratch.noindex/.pivan-maintenance").mkdir(exist_ok=True)
    raw = str(root / relative) if relative else str(root)
    if relative.endswith("/"):
        raw += "/"
    before = sorted(str(path) for path in root.rglob("*"))
    result = storage_remove.execute(root, [raw], removal=removal(root, now=NOW + timedelta(hours=7)))
    state, message = states(result)[0]
    assert state == "kept" and reason in message, message
    assert result["exitCode"] == 1
    assert sorted(str(path) for path in root.rglob("*")) == before


def test_relative_and_outside_paths_are_kept(closed, tmp_path):
    root, _, _ = closed
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    result = run(root, ["scratch.noindex/loose-run", outside])
    assert [row["state"] for row in result["results"]] == ["kept", "kept"]
    assert outside.exists()


def test_symlinked_ancestor_tracked_files_and_repositories_are_kept(closed):
    root, _, scratch = closed
    real = root / "scratch.noindex/real"
    blob(real / "inner/file.bin")
    (root / "scratch.noindex/alias").symlink_to(real, target_is_directory=True)
    assert "symlink" in states(run(root, [root / "scratch.noindex/alias/inner"]))[0][1]
    blob(root / "scratch.noindex/nested-checkout/.git", 10)
    assert "linked Git worktree" in states(run(root, [root / "scratch.noindex/nested-checkout"]))[0][1]
    (root / "scratch.noindex/nested-repo/.git").mkdir(parents=True)
    assert "Git repository" in states(run(root, [root / "scratch.noindex/nested-repo"]))[0][1]
    git(root, "add", "-f", "scratch.noindex/loose-run/out.bin")
    assert "tracked by Git" in states(run(root, [root / "scratch.noindex/loose-run"]))[0][1]
    assert (root / "scratch.noindex/loose-run/out.bin").exists()


def test_stale_closed_owner_allows_removal_but_not_while_fresh_probe_sees_use(closed):
    root, task, scratch = closed
    save_running_owner(task, NOW)
    target = scratch / "app/target"
    protected = removal(root)
    protected.processes = lambda: Uses([target / "debug/binary"])
    held = storage_remove.execute(root, [str(target)], removal=protected)
    state, reason = states(held)[0]
    assert state == "kept" and "in use" in reason and target.exists()
    assert states(run(root, [target]))[0][0] == "removed"
    assert not target.exists()


def test_process_use_and_locked_owner_are_kept(closed):
    root, task, scratch = closed
    used = run(root, [scratch / "app/target"], uses=[scratch / "app/target/debug/binary"])
    assert "in use" in states(used)[0][1]
    (task / ".lock").write_text("owner")
    assert "execution lock present" in states(run(root, [scratch / "app/target"]))[0][1]
    assert (scratch / "app/target").exists()


def test_artifact_rules(closed):
    root, _, _ = closed
    blob(root / "artifacts/skills/shared/SKILL.md")
    blob(root / "artifacts/E0005/T0001/output.bin")
    blob(root / ".tools/charts-python/bin/python")
    (root / "artifacts/README.md").write_text("Shared: `artifacts/skills/shared/`\n")
    result = run(root, [root / "artifacts/README.md", root / "artifacts/skills/shared", root / "artifacts/skills",
                        root / ".tools/charts-python", root / ".tools", root / "artifacts/E0005/T0001"])
    assert [row["state"] for row in result["results"]] == ["kept", "kept", "kept", "kept", "kept", "removed"]
    assert "shared tool environment in .tools/" in result["results"][3]["reason"]
    assert (root / "artifacts/skills/shared/SKILL.md").exists() and not (root / "artifacts/E0005/T0001").exists()
    assert (root / ".tools/charts-python/bin/python").exists()


def test_lease_contention_and_maintenance_refuse_without_effects(closed):
    root, _, scratch = closed
    before = mtime(scratch)
    fd = os.open(scratch, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        busy = run(root, [scratch / "app/target"])
    finally:
        os.close(fd)
    assert "storage lease busy" in states(busy)[0][1]
    assert (scratch / "app/target").exists() and mtime(scratch) == before
    with maintenance(root):
        swept = run(root, [scratch / "app/target"])
    assert "retention sweep already active" in states(swept)[0][1]
    assert (scratch / "app/target").exists()


def test_identity_replaced_between_check_and_effect_is_kept(closed, monkeypatch):
    root, _, scratch = closed
    target = scratch / "app/target"
    original = storage_remove.Removal.fresh_use

    def replace(self, path):
        original(self, path)
        os.rename(target, scratch / "app/old-target")
        blob(target / "debug/binary")

    monkeypatch.setattr(storage_remove.Removal, "fresh_use", replace)
    result = run(root, [target])
    assert "replaced" in states(result)[0][1]
    assert (target / "debug/binary").exists() and (scratch / "app/old-target").exists()


def test_concurrent_disappearance_is_absent_not_removed(closed, monkeypatch):
    root, _, _ = closed
    assert states(run(root, [root / "scratch.noindex/never-existed"]))[0][0] == "absent"
    target = root / "scratch.noindex/loose-run"
    original = storage_remove.Removal.inspect

    def vanish(self, raw):
        result = original(self, raw)
        (target / "out.bin").unlink()
        target.rmdir()
        return result

    monkeypatch.setattr(storage_remove.Removal, "inspect", vanish)
    result = run(root, [target])
    assert states(result)[0][0] == "absent" and result["exitCode"] == 0


def test_main_repo_checkout_and_untracked_build_output(resources):
    root, _, _, primary, _, _ = resources
    (primary / ".git/info/exclude").write_text("target/\n")
    blob(primary / "target/debug/app")
    result = run(root, [primary, primary / ".git", primary / "source.txt", primary / "target"])
    assert [row["state"] for row in result["results"]] == ["kept", "kept", "kept", "removed"]
    assert "Main repos checkout" in result["results"][0]["reason"]
    assert (primary / "source.txt").exists() and not (primary / "target").exists()


def test_worktree_removal_is_non_forced_and_keeps_refs(resources, monkeypatch):
    root, _, _, primary, path, _ = resources
    inside = run(root, [path], now=NOW + timedelta(hours=1))
    assert "retention window" in states(inside)[0][1] and path.exists()
    (path / "scratch.txt").write_text("dirty")
    assert "uncommitted" in states(run(root, [path], now=NOW + timedelta(hours=7)))[0][1]
    (path / "scratch.txt").unlink()
    calls = []
    real = subprocess.run

    def record(args, *rest, **options):
        if isinstance(args, list) and "worktree" in args and "remove" in args:
            calls.append(args)
        return real(args, *rest, **options)

    monkeypatch.setattr(subprocess, "run", record)
    result = run(root, [path], now=NOW + timedelta(hours=7))
    assert states(result)[0][0] == "removed", states(result)
    assert not path.exists()
    assert calls and all("--force" not in call for call in calls)
    assert git(primary, "rev-parse", "--verify", "refs/heads/t0001-feature")
    assert result["results"][0]["lease"]["measuredRoot"] == str(path.parent)


def test_cli_exit_codes_and_json(closed):
    root, _, scratch = closed
    (root / "AGENTS.md").write_text("# fixture\n")
    (root / "README.md").write_text("# fixture\n")
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(root)}
    usage = subprocess.run([sys.executable, str(CLI), "storage-remove"], capture_output=True, text=True,
                           env=env, timeout=60)
    assert usage.returncode == 2
    kept = subprocess.run([sys.executable, str(CLI), "storage-remove", "--json", str(root / "epics")],
                          capture_output=True, text=True, env=env, timeout=120)
    assert kept.returncode == 1 and json.loads(kept.stdout)["results"][0]["state"] == "kept"
    dry = subprocess.run([sys.executable, str(CLI), "storage-remove", "--dry-run",
                          str(root / "scratch.noindex/never-existed")], capture_output=True, text=True, env=env,
                         timeout=120)
    assert dry.returncode == 0 and "Dry run" in dry.stdout
