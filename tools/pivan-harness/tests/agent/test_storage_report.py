import json
import os
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest

import storage_classify
import storage_measure
import storage_report
from storage_classification_rules import Refusal
from harness_kit import cli, write_raw
from retention_workspace import NOW, git, retention, terminal_task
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
    terminal_task(task, at, status=status)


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
    evidence = check.classify(scratch / "evidence")
    assert (evidence["verdict"], evidence["eligibleAt"]) == (
        "kept", retention.iso(NOW + timedelta(seconds=POLICY.evidenceScratchSeconds)),
    )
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
    write_raw(task / "kanban.json", json.dumps({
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
    assert fresh["owner"]["task"] == expired["owner"]["task"] == task.name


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


def test_report_reads_shared_artifact_index_and_resolves_artifact_owners(workspace):
    root, _, _ = workspace
    blob(root / "artifacts/skills/charts/SKILL.md")
    blob(root / "artifacts/E0005/T0001/output.bin")
    blob(root / "artifacts/E0005/T0002/output.bin")
    (root / "artifacts/README.md").write_text("Stored skill: `artifacts/skills/charts/`.\n")
    check = classifier(root)
    assert check.classify(root / "artifacts/README.md")["verdict"] == "kept"
    assert check.classify(root / "artifacts/skills/charts/SKILL.md")["verdict"] == "kept"
    assert check.classify(root / "artifacts/skills")["verdict"] == "kept"
    owned = check.classify(root / "artifacts/E0005/T0001")
    assert owned["verdict"] == "candidate" and owned["owner"]["task"] == "T0001-example"
    assert check.classify(root / "artifacts/E0005/T0002")["unowned"] == "no-task"
    report = build(root)
    assert report["categories"]["artifacts"]["candidateCount"] == 2
    (root / "artifacts/README.md").write_text("# No shared artifacts\n")
    assert classifier(root).classify(root / "artifacts/skills")["verdict"] == "candidate"


def test_shared_tools_are_always_kept_and_never_listed_in_readme(workspace):
    root, _, _ = workspace
    blob(root / ".tools/charts-python/bin/python")
    blob(root / ".tools/README.md", 16)
    check = classifier(root)
    for path in (".tools/charts-python", ".tools/charts-python/bin/python", ".tools/README.md"):
        item = check.classify(root / path)
        assert (item["kind"], item["verdict"], item["category"]) == ("shared-tool", "kept", "artifacts"), path
    with pytest.raises(Refusal):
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
    with pytest.raises(Refusal, match="checkout is never removed"):
        check.classify(primary)
    assert check.classify(primary / "target")["verdict"] == "candidate"
    assert check.classify(primary / "dist")["verdict"] == "kept"
    (primary / ".git/info/exclude").write_text("target/\nnode_modules/\ndist/\n")
    assert check.classify(primary / "dist")["verdict"] == "candidate"
    assert classifier(root, uses=[primary / "target/debug/app"]).classify(primary / "target")["verdict"] == "kept"
    assert check.classify(primary / "node_modules")["verdict"] == "candidate"
    git(primary, "add", "-f", "node_modules/package/index.js")
    assert check.classify(primary / "node_modules")["verdict"] == "kept"
    report = build(root, uses=[primary / "target/debug/app"])
    paths = items(report)
    assert str(primary / "target/debug") in paths and str(primary / "target") not in paths


@pytest.mark.parametrize("ignored, tracked, expected_probes", [
    pytest.param(1, "", ["check-ignore", "ls-files"], id="not-ignored-still-probes-tracking"),
    pytest.param(0, "tracked\0", ["check-ignore", "ls-files"], id="tracked-skips-process-check"),
    pytest.param(0, "", ["check-ignore", "ls-files", "process"], id="candidate-checks-process-last"),
])
def test_main_repo_probe_order(tmp_path, monkeypatch, ignored, tracked, expected_probes):
    (tmp_path / "epics").mkdir()
    path = tmp_path / "primary/target"
    calls = []
    check = storage_classify.Classifier(SimpleNamespace(workspace=tmp_path), LATER, POLICY, processes=Uses())

    def git_probe(args):
        calls.append(args[3])
        if args[3] == "check-ignore":
            return SimpleNamespace(returncode=ignored, stdout="")
        return SimpleNamespace(returncode=0, stdout=tracked)

    def use_probe(path):
        calls.append("process")
        return None, []

    monkeypatch.setattr(storage_classify, "checkout_marker", lambda path: True)
    monkeypatch.setattr(storage_classify, "run", git_probe)
    monkeypatch.setattr(check.processes, "check", use_probe)
    location = SimpleNamespace(category_root=tmp_path, relative=("primary", "target"))
    item = check.main_repo(path, location)
    assert calls == expected_probes
    assert item["verdict"] == ("candidate" if "process" in expected_probes else "kept")


def test_worktree_candidates_need_window_clean_checkout_and_merged_proof(resources, monkeypatch):
    root, task, _, _, path, _ = resources
    check = classifier(root, now=NOW + timedelta(hours=7))
    monkeypatch.setattr(check.merged, "lookup", lambda *_: pytest.fail("base containment already proves merge"))
    item = check.classify(path)
    assert item["verdict"] == "candidate" and item["worktree"]["merged"] == "base contains HEAD"
    assert item["owner"]["task"] == task.name
    inside = classifier(root, now=NOW + timedelta(hours=1)).classify(path)
    assert (inside["verdict"], inside["eligibleAt"]) == (
        "kept", retention.iso(NOW + timedelta(seconds=POLICY.worktreeSeconds)),
    )
    assert classifier(root, uses=[path]).classify(path)["verdict"] == "kept"
    with pytest.raises(Refusal):
        check.classify(path / ".git")
    (path / "scratch.txt").write_text("uncommitted")
    dirty = check.classify(path)
    assert dirty["verdict"] == "kept" and dirty["worktree"]["clean"] is False
    assert dirty["worktree"]["head"] == item["worktree"]["head"]


def test_unmerged_worktree_checks_provider_once_and_is_kept(resources, monkeypatch):
    root, _, _, primary, path, _ = resources
    git(path, "commit", "--allow-empty", "-m", "unmerged local work")
    loaded = []
    merged = storage_classify.MergedPullRequests()

    def load(checkout):
        loaded.append(checkout)
        return "gh unavailable"

    monkeypatch.setattr(merged, "load", load)
    check = classifier(root)
    check.merged = merged
    for _ in range(2):
        item = check.classify(path)
        assert item["verdict"] == "kept" and item["worktree"]["clean"] is True
        assert not item["worktree"]["pushed"]
        assert item["worktree"]["merged"] == "gh unavailable"
    assert loaded == [primary]


def test_measure_reports_actual_hard_link_identity_in_each_tree(tmp_path):
    payload = tmp_path / "first/payload.bin"
    blob(payload, 256 * 1024)
    second = tmp_path / "second"
    second.mkdir()
    os.link(payload, second / "payload.bin")
    info = payload.lstat()
    for directory in (payload.parent, second):
        measurement, _ = storage_measure.measure(directory, storage_measure.Budget(10, 100))
        assert measurement.allocated >= 256 * 1024
        assert measurement.shared == {(info.st_dev, info.st_ino): info.st_blocks * 512}


def test_bounded_measurement_reports_incomplete_lower_bounds(workspace, monkeypatch):
    root, _, _ = workspace
    for index in range(storage_measure.CHECK_EVERY * 2):
        blob(root / f"scratch.noindex/many/{index}.txt", 10)
    monkeypatch.setattr(storage_report, "ITEM_ENTRIES", 10)
    report = build(root)
    item = items(report)[str(root / "scratch.noindex/many")]
    assert item["complete"] is False
    assert report["incomplete"][0]["path"] == str(root / "scratch.noindex/many")
    assert report["incomplete"][0]["allocatedBytes"] == item["allocatedBytes"]
    assert report["categories"]["otherScratch"]["gainComplete"] is False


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
    report = build(root)
    assert str(root / "scratch.noindex/vanishing") not in items(report)
    changed_by_test = {str(root / "scratch.noindex")}
    after = [entry for entry in before if "vanishing" not in entry[0] and entry[0] not in changed_by_test]
    assert [entry for entry in snapshot() if entry[0] not in changed_by_test] == after


def test_cli_json_and_usage(resources):
    root, task, _, _, path, _ = resources
    (root / "AGENTS.md").write_text("# fixture\n")
    (root / "README.md").write_text("# fixture\n")
    result = cli(CLI, "storage-report", "--json", "--top", "3", workspace=root, timeout=300)
    assert result.returncode == 0, result.stderr
    report = result.json
    assert report["schemaVersion"] == 1 and report["top"] == 3
    assert set(report["categories"]) == {"mainRepos", "worktrees", "artifacts", "disposableScratch", "otherScratch"}
    assert "Allocated bytes are not reclaimable" in report["allocatedBytesNote"]
    assert not any("scheduler worktree retention view unavailable" in note for note in report["notes"])
    usage = cli(CLI, "storage-report", "--top", "0", workspace=root, timeout=60)
    assert usage.returncode == 2 and "--top must be between 1 and 50" in usage.stderr
