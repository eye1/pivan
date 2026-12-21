import os
import subprocess
import sys
from pathlib import Path

import pytest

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
    progress, pending, age = line.split("; ")
    assert tuple(map(int, progress.split()[1].split("/"))) == (1, 2)
    prefix, title, _ = pending.split('"')
    assert (prefix.split()[-1], title) == ("1/2", "Second")
    assert age.endswith(reminder._age(3725) + ".")


def test_status_suffix_and_all_ticked():
    content = checklist("🟡 In progress — resumed", items=("- [x] First", "- [X] Second"))
    line, = lines(content, reminder.CLOSE)
    progress = line.split(";", 1)[0]
    assert tuple(map(int, progress.split()[1].split("/"))) == (2, 2)
    assert '"' not in line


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


@pytest.mark.parametrize("event", [reminder.DELIVERY])
def test_delivery_warns_only_with_no_ticks(event):
    assert len(lines(checklist(), event)) == 2
    assert len(lines(checklist(items=("- [x] First", "- [ ] Second")), event)) == 1


def test_close_warns_only_with_unchecked_items():
    assert len(lines(checklist(items=("- [x] First", "- [ ] Second")), reminder.CLOSE)) == 2
    assert len(lines(checklist(items=("- [x] First", "- [x] Second")), reminder.CLOSE)) == 1


@pytest.mark.parametrize("event,signals", [
    (reminder.DELIVERY, ("no checklist item is ticked",)),
    (reminder.CLOSE, ("actually finished", "Never tick an item just to pass")),
])
def test_operator_wording(event, signals):
    _, warning = lines(checklist(), event)
    assert all(signal in warning for signal in (*signals, "pivan-harness checklist check /t/checklist.md <phase>/<item>"))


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
    assert len(out) == 2
    assert out[0].endswith(reminder._age(120) + ".") and str(task_dir / "checklist.md") in out[1]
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
