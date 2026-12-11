import json
import os
from datetime import timedelta
from pathlib import Path
import subprocess
import sys

import pytest

import storage_classify
import storage_measure
import storage_report
from retention_workspace import NOW, git, retention
from storage_roots import resolve_roots
from task_cleanup_configuration import Policy

CLI = Path(__file__).resolve().parents[2] / "cli.py"
POLICY = Policy()
LATER = NOW + timedelta(days=8)


class Uses(storage_classify.ProcessUse):
    def __init__(self, paths=(), error=None):
        self.paths = sorted((str(path), "42") for path in paths)
        self.commands = {"42": "fake-holder"}
        self.error = error


class NoPullRequests:
    def lookup(self, primary, head):
        return "gh unavailable"


def close(task, at=NOW, status="✅ Done"):
    (task / "checklist.md").write_text(f"## Status: {status}\n**Closed at:** {retention.iso(at)}\n")


def classifier(root, now=LATER, uses=()):
    return storage_classify.Classifier(resolve_roots(root), now, POLICY, processes=Uses(uses),
                                       merged=NoPullRequests())


def build(root, now=LATER, uses=(), **options):
    return storage_report.build(root, now=now, policy=POLICY, classifier=classifier(root, now, uses),
                                scheduler=False, **options)


def items(report):
    found = {}
    for category in report["categories"].values():
        for item in category["candidates"] + category["keptLarge"]:
            found[item["path"]] = item
    return found


def blob(path, size=64 * 1024):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"x" * size)


def test_task_scratch_verdicts_follow_owner_and_category_expiry(workspace):
    root, task, scratch = workspace
    close(task)
    blob(scratch / "evidence/log.txt")
    blob(scratch / "disposable/build.bin")
    blob(scratch / "venv/pyvenv.cfg", 10)
    blob(scratch / "app/Demo.app/Contents/binary")
    check = classifier(root, now=NOW + timedelta(hours=7))
    assert check.classify(scratch / "evidence")["verdict"] == "kept"
    assert "inside the retention window" in check.classify(scratch / "evidence")["reasons"][0]
    disposable = check.classify(scratch / "disposable")
    assert (disposable["verdict"], disposable["category"]) == ("candidate", "disposableScratch")
    for bulk in (scratch / "venv", scratch / "app/Demo.app", scratch / "app/Demo.app/Contents"):
        item = check.classify(bulk)
        assert (item["kind"], item["verdict"]) == ("scratch-bulk", "candidate"), bulk
    assert classifier(root, now=NOW + timedelta(hours=1)).classify(scratch / "disposable")["verdict"] == "kept"
    assert classifier(root).classify(scratch / "evidence")["verdict"] == "candidate"
    owner = classifier(root).classify(scratch)["owner"]
    assert owner["task"] == task.name and owner["closedAt"] == retention.iso(NOW)


@pytest.mark.parametrize("state", ["active", "locked", "unclosed"])
def test_task_scratch_bulk_is_kept_for_active_locked_or_unproven_owners(workspace, state):
    root, task, scratch = workspace
    close(task)
    if state == "active":
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    elif state == "locked":
        (task / ".lock").write_text("owner")
    else:
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
    blob(scratch / "node_modules/package/index.js")
    item = classifier(root).classify(scratch / "node_modules")
    assert item["verdict"] == "kept" and item["reasons"]


def save_running_owner(task, heartbeat):
    (task / "kanban.json").write_text(json.dumps({
        "schemaVersion": 1, "currentLane": "Done", "ownerSession": "legacy-owner",
        "scheduler": {"runState": "running", "lastHeartbeat": retention.iso(heartbeat)},
    }))


def test_report_lists_stale_closed_owner_as_candidate_but_keeps_open_file(workspace):
    root, task, scratch = workspace
    close(task)
    save_running_owner(task, NOW)
    output = scratch / "evidence/log.txt"
    blob(output)
    expired = items(build(root))[str(scratch)]
    assert expired["verdict"] == "candidate"
    held = items(build(root, uses=[output]))[str(scratch)]
    assert held["verdict"] == "kept" and held["inUse"] == [{"pid": 42, "command": "fake-holder"}]
    save_running_owner(task, LATER - timedelta(hours=1))
    fresh = items(build(root))[str(scratch)]
    assert fresh["verdict"] == "kept"
    assert "owner task protected: live or unresolved session/scheduler" in fresh["reasons"]


def test_report_recognizes_cargo_home_markers_not_directory_name_or_symlinks(workspace):
    root, task, scratch = workspace
    close(task)
    home = scratch / "rust-toolchain"
    blob(home / "registry/index/data")
    blob(home / ".package-cache", 0)
    name_only = scratch / "cargo-home"
    blob(name_only / "registry/index/data")
    alias = scratch / "not-a-real-home"
    alias.mkdir()
    (alias / "registry").symlink_to(home / "registry", target_is_directory=True)
    blob(alias / ".package-cache", 0)
    now = NOW + timedelta(hours=1)
    row = items(build(root, now=now))[str(home)]
    assert (row["kind"], row["verdict"]) == ("scratch-bulk", "candidate")
    check = classifier(root, now=now)
    for path in (name_only, alias):
        assert not storage_classify.bulk_directory(path)
        assert check.classify(path)["verdict"] == "kept"


def test_unowned_and_internal_scratch(workspace):
    root, _, _ = workspace
    blob(root / "scratch.noindex/loose-run/output.bin")
    blob(root / "scratch.noindex/E0005/T0999/output.bin")
    blob(root / "scratch.noindex/E0099/T0001/output.bin")
    (root / "scratch.noindex/.pivan-maintenance").mkdir()
    check = classifier(root)
    assert check.classify(root / "scratch.noindex/loose-run")["unowned"] == "no-epic"
    assert check.classify(root / "scratch.noindex/E0005/T0999")["unowned"] == "no-task"
    assert check.classify(root / "scratch.noindex/E0099/T0001")["unowned"] == "no-epic"
    assert check.classify(root / "scratch.noindex/.pivan-maintenance")["verdict"] == "kept"
    used = classifier(root, uses=[root / "scratch.noindex/loose-run/output.bin"]).classify(root / "scratch.noindex/loose-run")
    assert used["verdict"] == "kept" and used["inUse"] == [{"pid": 42, "command": "fake-holder"}]
    unknown = storage_classify.Classifier(resolve_roots(root), LATER, POLICY, processes=Uses(error="lsof unavailable"),
                                          merged=NoPullRequests()).classify(root / "scratch.noindex/loose-run")
    assert unknown["verdict"] == "kept" and unknown["inUse"] == "unknown"


def test_artifacts_respect_the_shared_resource_list_and_never_count_as_gain(workspace):
    root, _, _ = workspace
    blob(root / "artifacts/skills/charts/SKILL.md")
    blob(root / "artifacts/E0005/T0001/output.bin")
    blob(root / "artifacts/E0005/T0002/output.bin")
    (root / "artifacts/README.md").write_text("Stored skill: `artifacts/skills/charts/`.\n")
    check = classifier(root)
    assert check.classify(root / "artifacts/README.md")["verdict"] == "kept"
    assert check.classify(root / "artifacts/skills/charts/SKILL.md")["verdict"] == "kept"
    assert "contains a shared" in check.classify(root / "artifacts/skills")["reasons"][0]
    owned = check.classify(root / "artifacts/E0005/T0001")
    assert owned["verdict"] == "candidate" and owned["owner"]["task"] == "T0001-example"
    assert check.classify(root / "artifacts/E0005/T0002")["unowned"] == "no-task"
    report = build(root)
    assert report["categories"]["artifacts"]["candidateCount"] == 2
    assert report["categories"]["artifacts"]["gainBytes"] == 0


def test_shared_tools_are_always_kept_and_never_listed_in_readme(workspace):
    root, _, _ = workspace
    blob(root / ".tools/charts-python/bin/python")
    blob(root / ".tools/README.md", 16)
    check = classifier(root)
    for path in (".tools/charts-python", ".tools/charts-python/bin/python", ".tools/README.md"):
        item = check.classify(root / path)
        assert (item["kind"], item["verdict"], item["category"]) == ("shared-tool", "kept", "artifacts"), path
        assert item["reasons"] == ["shared tool environment in .tools/"]
    with pytest.raises(storage_classify.Refusal):
        check.classify(root / ".tools")
    report = build(root)
    rows = {item["path"]: item for item in report["categories"]["artifacts"]["keptLarge"]}
    assert rows[str(root / ".tools/charts-python")]["verdict"] == "kept"
    assert report["categories"]["artifacts"]["candidateCount"] == 0


def test_main_repo_build_output_needs_ignored_untracked_unused_subtrees(resources):
    root, _, _, primary, _, _ = resources
    (primary / ".git/info/exclude").write_text("target/\nnode_modules/\n")
    blob(primary / "target/debug/app")
    blob(primary / "node_modules/package/index.js")
    blob(primary / "dist/bundle.js")
    check = classifier(root)
    with pytest.raises(storage_classify.Refusal, match="checkout is never removed"):
        check.classify(primary)
    assert check.classify(primary / "target")["verdict"] == "candidate"
    assert check.classify(primary / "dist")["reasons"] == ["not ignored by Git"]
    assert classifier(root, uses=[primary / "target/debug/app"]).classify(primary / "target")["verdict"] == "kept"
    git(primary, "add", "-f", "node_modules/package/index.js")
    assert check.classify(primary / "node_modules")["reasons"] == ["contains tracked files"]
    report = build(root, uses=[primary / "target/debug/app"])
    paths = items(report)
    assert str(primary / "target/debug") in paths and str(primary / "target") not in paths


def test_worktree_candidates_need_window_clean_checkout_and_merged_proof(resources):
    root, task, _, _, path, _ = resources
    check = classifier(root, now=NOW + timedelta(hours=7))
    item = check.classify(path)
    assert item["verdict"] == "candidate" and item["worktree"]["merged"] == "base contains HEAD"
    assert item["owner"]["task"] == task.name
    inside = classifier(root, now=NOW + timedelta(hours=1)).classify(path)
    assert inside["verdict"] == "kept" and "retention window" in inside["reasons"][0]
    assert classifier(root, uses=[path]).classify(path)["verdict"] == "kept"
    with pytest.raises(storage_classify.Refusal):
        check.classify(path / ".git")
    (path / "scratch.txt").write_text("uncommitted")
    assert check.classify(path)["reasons"] == ["uncommitted or untracked changes"]


def test_unmerged_worktree_is_kept_and_closed_untracked_worktrees_are_listed(resources):
    root, _, _, _, path, _ = resources
    git(path, "commit", "--allow-empty", "-m", "unmerged local work")
    item = classifier(root).classify(path)
    assert item["verdict"] == "kept" and "no pushed or merged proof" in item["reasons"][0]
    rows = [{**item, "allocatedBytes": 1}]
    listed = storage_report.closed_untracked(rows, {})
    assert listed[0]["reason"] == "scheduler retention does not track this worktree"
    skipped = storage_report.closed_untracked(rows, {str(path): {"state": "skipped", "reason": "missing receipt"}})
    assert "will not remove it: missing receipt" in skipped[0]["reason"]
    assert storage_report.closed_untracked(rows, {str(path): {"state": "retained"}}) == []


def test_gain_counts_each_inode_once_and_respects_kept_links(workspace):
    root, task, scratch = workspace
    close(task)
    blob(root / "scratch.noindex/first/payload.bin", 256 * 1024)
    (root / "scratch.noindex/second").mkdir()
    os.link(root / "scratch.noindex/first/payload.bin", root / "scratch.noindex/second/payload.bin")
    report = build(root)
    first, second = (items(report)[str(root / f"scratch.noindex/{name}")] for name in ("first", "second"))
    assert first["allocatedBytes"] >= 256 * 1024 and second["allocatedBytes"] >= 256 * 1024
    total = sum(item["allocatedBytes"] for item in items(report).values()
                if item["category"] == "otherScratch" and item["verdict"] == "candidate")
    assert report["categories"]["otherScratch"]["gainBytes"] == total - os.lstat(root / "scratch.noindex/first/payload.bin").st_blocks * 512
    blob(root / "artifacts/E0005/T0001/keep.bin", 10)
    os.link(root / "scratch.noindex/first/payload.bin", root / "artifacts/E0005/T0001/pinned.bin")
    pinned = build(root)["categories"]["otherScratch"]["gainBytes"]
    assert pinned == total - 2 * os.lstat(root / "scratch.noindex/first/payload.bin").st_blocks * 512


def test_bounded_measurement_reports_incomplete_lower_bounds(workspace, monkeypatch):
    root, _, _ = workspace
    for index in range(storage_measure.CHECK_EVERY * 2):
        blob(root / f"scratch.noindex/many/{index}.txt", 10)
    monkeypatch.setattr(storage_report, "ITEM_ENTRIES", 10)
    report = build(root)
    item = items(report)[str(root / "scratch.noindex/many")]
    assert item["complete"] is False and "lower bound" in item["incompleteReasons"][0]
    assert report["incomplete"][0]["path"] == str(root / "scratch.noindex/many")
    assert report["categories"]["otherScratch"]["gainComplete"] is False
    assert "+" in storage_report.render(report)


def test_report_is_read_only_and_tolerates_disappearing_items(workspace, monkeypatch):
    root, task, scratch = workspace
    close(task)
    blob(scratch / "disposable/build.bin")
    blob(root / "scratch.noindex/vanishing/file.bin")

    def snapshot():
        return sorted((str(path), path.lstat().st_mtime_ns) for path in root.rglob("*") if ".git" not in path.parts)

    before = snapshot()
    original = storage_report.Report.measure

    def vanish(self, path, split=None):
        if path == root / "scratch.noindex/vanishing":
            (path / "file.bin").unlink()
            path.rmdir()
        return original(self, path, split)

    monkeypatch.setattr(storage_report.Report, "measure", vanish)
    report = build(root, top=1)
    assert str(root / "scratch.noindex/vanishing") not in items(report)
    changed_by_test = {str(root / "scratch.noindex")}
    after = [entry for entry in before if "vanishing" not in entry[0] and entry[0] not in changed_by_test]
    assert [entry for entry in snapshot() if entry[0] not in changed_by_test] == after
    assert all(len(category["candidates"]) <= 1 for category in report["categories"].values())


def test_cli_json_and_usage(resources):
    root, task, _, _, path, _ = resources
    (root / "AGENTS.md").write_text("# fixture\n")
    (root / "README.md").write_text("# fixture\n")
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(root)}
    result = subprocess.run([sys.executable, str(CLI), "storage-report", "--json", "--top", "3"],
                            capture_output=True, text=True, env=env, timeout=300)
    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout)
    assert report["schemaVersion"] == 1 and report["top"] == 3
    assert set(report["categories"]) == {"mainRepos", "worktrees", "artifacts", "disposableScratch", "otherScratch"}
    assert "Allocated bytes are not reclaimable" in report["allocatedBytesNote"]
    assert not any("scheduler worktree retention view unavailable" in note for note in report["notes"])
    usage = subprocess.run([sys.executable, str(CLI), "storage-report", "--top", "0"],
                           capture_output=True, text=True, env=env, timeout=60)
    assert usage.returncode == 2 and "--top must be between 1 and 50" in usage.stderr
