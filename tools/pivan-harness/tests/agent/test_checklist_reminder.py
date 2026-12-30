import os
import subprocess
import sys
from pathlib import Path

import pytest
from harness_kit import build_task, build_workspace, cli, git, init_repository, isolated_env
from task_scratch import task_scratch_path
from task_worktree_owner import claim_new, registration

import checklist_reminder as reminder

SCRIPT = Path(reminder.__file__)


def checklist(status="🟡 In progress", items=("- [ ] First", "- [ ] Second"), extra=""):
    body = "\n".join(items)
    return (f"# Task\n\n## Status: {status}\n\n## Phases\n\n### Phase 1 — Build\n\n{body}\n"
            f"{extra}\n## Notes\n\n- [ ] Not a phase item\n")


def lines(content, event=None, age=0.0):
    return reminder.reminder_lines(content, event=event, checklist="/t/checklist.md", seconds_since_change=age)


@pytest.mark.parametrize("status", ["🟡 Not started", "🔴 Blocked", "✅ Done", "❌ Cancelled", None])
@pytest.mark.parametrize("event", reminder.EVENTS)
def test_silent_unless_in_progress(status, event):
    content = checklist(status) if status else checklist().replace("## Status: 🟡 In progress\n", "")
    assert lines(content, event) == []


def test_progress_line_names_count_next_selector_and_age():
    content = checklist(items=("- [x] First", "- [ ] Second", "  - [ ] Child"))
    line, = lines(content, age=3725)
    assert line == ('CHECKLIST: 1/2 ticked; next 1/2 "Second"; '
                    'checklist.md last changed 1h 2m ago.')


def test_status_suffix_and_all_ticked():
    content = checklist("🟡 In progress — resumed", items=("- [x] First", "- [X] Second"))
    line, = lines(content, reminder.CLOSE)
    assert line.startswith("CHECKLIST: 2/2 ticked; all items ticked;") and '"' not in line


@pytest.mark.parametrize("age,label", [(30, "just now"), (600, "10m ago"), (3 * 86400, "3d ago")])
def test_age_labels(age, label):
    assert reminder._age(age) == label


def test_long_item_text_is_single_line_and_truncated():
    text = "word " * 40
    line = lines(checklist(items=(f"- [ ] {text}",)))[0]
    quoted = line.split('"')[1]
    assert len(quoted) == reminder.ITEM_TEXT_LIMIT and quoted.endswith("…") and "  " not in quoted


def test_fenced_examples_are_masked():
    fence = "\n```markdown\n- [x] Fenced example\n```\n"
    assert lines(checklist(extra=fence)) == lines(checklist())


@pytest.mark.parametrize("event,first,second,signals", [
    (reminder.DELIVERY, " ", " ", ("no checklist item is ticked",)),
    (reminder.CLOSE, "x", "x", ("1 checklist item(s) remain unchecked", "actually finished", "Never tick an item just to pass")),
])
def test_advisory_only_warns_when_work_remains(event, first, second, signals):
    _, warning = lines(checklist(items=(f"- [{first}] First", "- [ ] Second")), event)
    assert warning.startswith("WARN: ")
    assert all(signal in warning for signal in (*signals, "pivan-harness checklist check /t/checklist.md <phase>/<item>"))
    assert len(lines(checklist(items=("- [x] First", f"- [{second}] Second")), event)) == 1


def test_plain_progress_never_warns():
    assert len(lines(checklist())) == 1


@pytest.mark.parametrize("content", [
    "## Status: 🟡 In progress\n",
    "## Status: 🟡 In progress\n\n## Phases\n\n### Phase 1\n\n- [-] Cancelled only\n",
    "## Status: 🟡 In progress\n\n## Phases\n\n### Phase a/b\n\n- [ ] Unaddressable\n",
])
def test_malformed_or_empty_checklists_are_silent(content):
    assert lines(content, reminder.CLOSE) == []


def test_unknown_event_is_a_programming_error():
    with pytest.raises(ValueError):
        lines(checklist(), "stage")


def task(tmp_path, content=None, kanban=True):
    task_dir = tmp_path / "T0001-test"
    task_dir.mkdir()
    if content is not None:
        (task_dir / "checklist.md").write_bytes(content if isinstance(content, bytes) else content.encode())
    if kanban:
        (task_dir / "kanban.json").write_text("{}\n")
    return task_dir


def test_collect_reads_files_and_is_read_only(tmp_path):
    task_dir = task(tmp_path, checklist())
    before = {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in task_dir.iterdir()}
    mtime = (task_dir / "checklist.md").stat().st_mtime
    out = reminder.collect(task_dir, reminder.DELIVERY, now=mtime + 120)
    progress, warning = out
    assert progress.endswith("2m ago.") and str(task_dir / "checklist.md") in warning
    assert {p.name: (p.read_bytes(), p.stat().st_mtime_ns) for p in task_dir.iterdir()} == before


@pytest.mark.parametrize("content,kanban", [(None, True), (checklist(), False), (b"\xff\xfe broken", True)])
def test_collect_missing_or_unreadable_inputs_are_silent(tmp_path, capsys, content, kanban):
    assert reminder.collect(task(tmp_path, content, kanban)) == []
    assert capsys.readouterr() == ("", "")


def test_collect_turns_internal_errors_into_one_stderr_note(tmp_path, capsys, monkeypatch):
    task_dir = task(tmp_path, checklist())
    monkeypatch.setattr(reminder, "reminder_lines", lambda *a, **k: 1 / 0)
    assert reminder.collect(task_dir) == []
    captured = capsys.readouterr()
    assert captured.out == "" and captured.err.count("\n") == 1 and "checklist reminder unavailable" in captured.err


@pytest.mark.parametrize("args,expected_lines", [
    (["--event", "delivery"], 2), (["--event", "close"], 2), ([], 1), (["--event", "bogus"], 0), (["a", "b"], 0)])
def test_shell_entry_point_never_fails(tmp_path, args, expected_lines):
    task_dir = task(tmp_path, checklist())
    result = subprocess.run([sys.executable, str(SCRIPT), str(task_dir), *args], text=True,
                            capture_output=True, check=False, env={**os.environ, "PYTHONPATH": str(SCRIPT.parent)})
    assert result.returncode == 0
    assert len(result.stdout.splitlines()) == expected_lines


@pytest.fixture
def quiet_task(tmp_path):
    workspace = tmp_path.resolve() / "workspace"
    epic = build_workspace(workspace, "E0001-tools")
    task_dir = build_task(epic / "T0001-quiet", status="🟡 In progress")
    (task_dir / "checklist.md").write_text(checklist())
    return workspace, task_dir


def test_quiet_checklist_gate_and_automatic_wording(quiet_task):
    workspace, task_dir = quiet_task
    assert reminder.quiet_lines(task_dir, workspace, 0, False) == []
    line, = reminder.quiet_lines(task_dir, workspace, 0, True)
    progress, = reminder.collect(task_dir)
    assert line.startswith(progress + " Note from Pivan, not tool output:")
    assert "pivan-harness checklist check <checklist> <phase>/<item>" in line
    assert "if nothing is, carry on" in line
    assert "\n" not in line and "\r" not in line
    (task_dir / "checklist.md").write_text(checklist(items=("- [x] Finished",)))
    assert reminder.quiet_lines(task_dir, workspace, 0, True) == []
    assert reminder.collect(task_dir)[0].startswith("CHECKLIST: 1/1")
    (task_dir / "checklist.md").write_text(checklist(status="✅ Done"))
    assert reminder.quiet_lines(task_dir, workspace, 0, True) == []
    (task_dir / "checklist.md").write_text(checklist())
    (task_dir / "kanban.json").unlink()
    assert reminder.quiet_lines(task_dir, workspace, 0, True) == []


@pytest.fixture
def source(quiet_task, tmp_path, monkeypatch):
    workspace, task_dir = quiet_task
    root = tmp_path.resolve() / "worktrees"
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(root))
    repo = init_repository(tmp_path / "primary", name="Fixture", email="fixture@example.invalid")
    (repo / "tracked").write_text("base\n")
    git(repo, "add", "tracked")
    git(repo, "commit", "-m", "seed")
    checkout = root / "demo" / "quiet-branch"
    git(repo, "worktree", "add", "-b", "quiet-branch", str(checkout))
    claim_new(checkout, task_dir, created=True)
    aliases = task_scratch_path(task_dir, workspace) / "source-worktrees"
    aliases.mkdir(parents=True)
    (aliases / "demo").symlink_to(checkout, target_is_directory=True)
    return workspace, task_dir, checkout


@pytest.mark.parametrize("change", ["modify", "delete", "untracked", "commit", "ignored"])
def test_source_probe_observes_only_recent_worktree_changes(source, change):
    workspace, task_dir, checkout = source
    assert reminder.quiet_lines(task_dir, workspace, 0, False) == []
    if change == "modify":
        evidence = checkout / "tracked"
        evidence.write_text("new\n")
    elif change == "delete":
        (checkout / "tracked").unlink()
        evidence = checkout
    elif change == "untracked":
        evidence = checkout / "new file"
        evidence.write_text("new\n")
    elif change == "commit":
        git(checkout, "commit", "--allow-empty", "-m", "new head")
        evidence = registration(checkout) / "logs/HEAD"
    else:
        git(checkout, "config", "core.excludesFile", str(checkout.parent / "ignore"))
        (checkout.parent / "ignore").write_text("ignored\n")
        evidence = checkout / "ignored"
        evidence.write_text("not a source change\n")
    info = evidence.stat()
    before = min(info.st_mtime_ns, info.st_ctime_ns) // 1_000_000 - 1
    after = max(info.st_mtime_ns, info.st_ctime_ns) // 1_000_000 + 1
    assert bool(reminder.quiet_lines(task_dir, workspace, before, False)) == (change != "ignored")
    assert reminder.quiet_lines(task_dir, workspace, after, False) == []


def test_quiet_shell_probe_does_not_follow_redirected_alias(quiet_task, tmp_path):
    workspace, task_dir = quiet_task
    scratch = task_scratch_path(task_dir, workspace, create=True)
    (scratch / "source-worktree").symlink_to(tmp_path)
    env = isolated_env({"PIVAN_WORKTREE_ROOT": str(tmp_path / "worktrees")})
    result = cli(SCRIPT, task_dir, "--quiet", workspace, "0", "worktree", env=env)
    assert result.returncode == 0 and result.stdout == ""
    assert "outside the worktree root" in result.stderr
