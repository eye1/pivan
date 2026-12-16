import pytest
from harness_kit import AGENT, HARNESS_ROOT, build_task, build_workspace, cli, snapshot


def test_sync_script_resolves_short_selectors_and_updates_summaries(tmp_path):
    epic = tmp_path / "epics/E9999-demo"
    checklist = epic / "T0001-one/checklist.md"
    checklist.parent.mkdir(parents=True)
    checklist.write_text("## Status: ✅ Done\n")
    index = epic / "INDEX.md"
    index.write_text("# Index\n| # | Slug | Progress | Status |\n|---|---|---|---|\n")
    (epic / "epic.md").write_text("# Demo\n")
    (tmp_path / "README.md").write_text("## Initiatives\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n")
    result = cli(AGENT / "rh-sync-progress.py", "E9999", "1", cwd=tmp_path, workspace=tmp_path)
    assert result.returncode == 0
    assert "| T0001 | [one](T0001-one/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |" in index.read_text()
    assert "**Status:** ✅ Done" in (epic / "epic.md").read_text()
    assert "| ✅ Done | 1 done |" in (tmp_path / "README.md").read_text()


@pytest.mark.parametrize("count", [0, 2])
def test_operator_wording_for_non_unique_short_epic(tmp_path, count):
    for number in range(count):
        (tmp_path / f"epics/E9999-demo-{number}").mkdir(parents=True)
    result = cli(AGENT / "rh-sync-progress.py", "E9999", "1", cwd=tmp_path, workspace=tmp_path)
    assert result.returncode == 1
    assert result.stdout == ""
    assert result.stderr == f"Error: epic ID E9999 matches {count} epic folders; pass the full folder name\n"


@pytest.fixture
def checked_workspace(tmp_path):
    root = tmp_path.resolve() / "workspace"
    epic = build_workspace(root, "E9999-demo")
    task = build_task(epic / "T0001-one", status="🟡 In progress", index_task=False,
                      items=(("x", "Checked."), (" ", "Pending.")),
                      blocked_by=("E9999/T0002 — Fixture dependency",),
                      notes="Moved from:\n\n**Epic:** E9998-previous")
    build_task(epic / "T0002-two", status="✅ Done")
    return root, task, [epic / "INDEX.md", root / "README.md", epic / "epic.md"]


def test_checked_dispatch_uses_caller_directory_and_matches_legacy_summary(checked_workspace):
    root, task, summaries = checked_workspace
    originals = [path.read_bytes() for path in summaries]
    task_files = snapshot(task)
    legacy = cli(AGENT / "rh-sync-progress.py", task.parent.name, "T0001", workspace=root)
    assert legacy.returncode == 0, legacy.stderr
    expected = [path.read_bytes() for path in summaries]
    assert expected != originals
    for path, content in zip(summaries, originals):
        path.write_bytes(content)
    checked = cli(HARNESS_ROOT / "cli.py", "sync-progress", ".", cwd=task, workspace=root)
    assert checked.returncode == 0, checked.stderr
    assert [path.read_bytes() for path in summaries] == expected
    assert snapshot(task) == task_files
    assert checked.stdout.splitlines()[1:] == legacy.stdout.splitlines()
    repeated = cli(AGENT / "rh-sync-progress.py", task.relative_to(root), cwd=root.parent, workspace=root)
    assert repeated.returncode == 0, repeated.stderr
    assert [path.read_bytes() for path in summaries] == expected


@pytest.mark.parametrize("problem", ["schema", "mismatch", "epic-mismatch", "missing", "utf8", "checklist-link",
                                    "non-file", "stale-slug", "checklist-argument", "outside", "task-link", "epic-link",
                                    "duplicate", "malformed"])
def test_checked_refusal_keeps_summaries_unchanged(checked_workspace, problem):
    root, task, summaries = checked_workspace
    checklist = task / "checklist.md"
    target = task
    if problem == "schema":
        checklist.write_text(checklist.read_text().replace("## Goal", "## Not a goal"))
    elif problem == "mismatch":
        checklist.write_text(checklist.read_text().replace("# Task T0001", "# Task T0002"))
    elif problem == "epic-mismatch":
        checklist.write_text(checklist.read_text().replace("**Epic:** E9999-demo", "**Epic:** E9998-other"))
    elif problem == "missing":
        checklist.unlink()
    elif problem == "utf8":
        checklist.write_bytes(b"\xff")
    elif problem == "checklist-link":
        checklist.unlink()
        checklist.symlink_to(task.parent / "T0002-two/checklist.md")
    elif problem == "non-file":
        checklist.unlink()
        checklist.mkdir()
    elif problem == "stale-slug":
        target = task.with_name("T0001-old")
    elif problem == "checklist-argument":
        target = checklist
    elif problem == "outside":
        other = build_workspace(root.parent / "other", task.parent.name)
        target = build_task(other / task.name)
    elif problem == "task-link":
        target = task.with_name("T0003-alias")
        target.symlink_to(task, target_is_directory=True)
    elif problem == "epic-link":
        alias = task.parent.with_name("E9998-alias")
        alias.symlink_to(task.parent, target_is_directory=True)
        target = alias / task.name
    elif problem == "duplicate":
        task.with_name("T0001-duplicate").mkdir()
    elif problem == "malformed":
        target = task.with_name("T0000-invalid")
        target.mkdir()
    original = [(path.read_bytes(), path.stat().st_mtime_ns) for path in summaries]
    result = cli(AGENT / "rh-sync-progress.py", target, workspace=root)
    assert result.returncode == 1
    assert not result.stdout
    assert [(path.read_bytes(), path.stat().st_mtime_ns) for path in summaries] == original
