from __future__ import annotations

import importlib.util
import io
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import pytest

from trace_append import append_trace
from trace_entry_rules import TraceError, append_payload, body_lines, bullet_mode, single_line


HARNESS_ROOT = Path(__file__).resolve().parents[2]
TRACE_SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-trace.py"
SPEC = importlib.util.spec_from_file_location("rh_trace", TRACE_SCRIPT)
assert SPEC and SPEC.loader
rh_trace = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rh_trace)


def workspace(root: Path) -> Path:
    (root / "epics").mkdir(parents=True)
    (root / "AGENTS.md").write_text("# rules\n", encoding="utf-8")
    (root / "README.md").write_text("# tasks\n", encoding="utf-8")
    return root


def trace_file(root: Path, content: bytes = b"") -> Path:
    path = root / "epics" / "E0001-test" / "T0001-test" / "trace.md"
    path.parent.mkdir(parents=True)
    path.write_bytes(content)
    return path


def run_trace(ws: Path, *args: str, input: str | None = None) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(ws)
    return subprocess.run(
        [sys.executable, str(TRACE_SCRIPT), *args],
        cwd=ws,
        env=env,
        text=True,
        input=input,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


def test_appends_multiple_bullets_with_deterministic_local_timestamp(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"# Trace\n")

    entry = append_trace(
        target,
        workspace=ws,
        note="validated",
        bullets=["first", "second"],
        now=datetime(2026, 7, 14, 20, 45),
    )

    assert entry == "### 2026-07-14 20:45 — validated\n\n- first\n- second\n"
    assert target.read_bytes() == (
        b"# Trace\n\n### 2026-07-14 20:45 \xe2\x80\x94 validated\n\n- first\n- second\n"
    )


@pytest.mark.parametrize(
    ("existing", "separator"),
    [
        (b"", b""),
        (b"history", b"\n\n"),
        (b"history\n", b"\n"),
        (b"history\n\n", b""),
    ],
)
def test_append_uses_canonical_eof_separation(existing: bytes, separator: bytes):
    entry = b"### 2026-07-14 20:46\n\n- boundary\n"
    assert append_payload(existing, entry) == separator + entry


def test_body_file_preserves_shell_sensitive_markdown_and_ignores_blank_lines(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws)
    body = tmp_path / "body.md"
    body.write_text("- Used `code` and $HOME safely.\n\n- Result: a | b.\n", encoding="utf-8")

    result = run_trace(ws, "append", str(target), "--body-file", str(body))

    assert result.returncode == 0, result.stderr
    text = target.read_text(encoding="utf-8")
    assert text.startswith("### ")
    assert "\n\n- Used `code` and $HOME safely.\n- Result: a | b.\n" in text


def test_text_and_file_bodies_share_canonical_append_semantics(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"old\n")
    body = "- `literal` $HOME café\r\n\r\n- result  \r\n"
    body_file = tmp_path / "body.md"
    body_file.write_text(body, encoding="utf-8")
    options = dict(workspace=ws, note="same", now=datetime(2026, 7, 14, 20, 45))
    text_entry = append_trace(target, body_text=body, **options)
    target.write_bytes(b"old\n")
    file_entry = append_trace(target, body_file=body_file, **options)
    assert text_entry == file_entry == "### 2026-07-14 20:45 — same\n\n- `literal` $HOME café\n- result  \n"
    assert target.read_bytes() == b"old\n\n" + text_entry.encode("utf-8")
    for modes in ({}, {"body_text": body, "bullets": ["valid"]},
                  {"body_text": body, "body_file": body_file},
                  {"body_text": body, "body_file": body_file, "bullets": ["valid"]}):
        before = target.read_bytes()
        with pytest.raises(TraceError):
            append_trace(target, **modes, **options)
        assert target.read_bytes() == before


def test_malformed_history_and_later_timestamp_are_preserved(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    existing = b"not a heading\nfree form\n### 2099-01-01 00:00\n\n- future\n\n"
    target = trace_file(ws, existing)

    append_trace(
        target,
        workspace=ws,
        bullets=["append actual time anyway"],
        now=datetime(2026, 1, 2, 3, 4),
    )

    assert target.read_bytes() == existing + b"### 2026-01-02 03:04\n\n- append actual time anyway\n"


@pytest.mark.parametrize(
    ("note", "bullets"),
    [
        ("", ["valid"]),
        ("two\nlines", ["valid"]),
        (None, []),
        (None, [""]),
        (None, ["two\nlines"]),
    ],
)
def test_invalid_note_or_bullets(note: str | None, bullets: list[str]):
    with pytest.raises(TraceError):
        if note is not None:
            single_line(note, "note")
        else:
            bullet_mode(bullets, None, None)


def test_invalid_note_does_not_mutate(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original bytes\n")
    with pytest.raises(TraceError):
        append_trace(target, workspace=ws, note="", bullets=["valid"])
    assert target.read_bytes() == b"original bytes\n"


@pytest.mark.parametrize("body", ["", "plain text\n", "- \n", "  - nested\n"])
def test_invalid_canonical_body(body: str):
    with pytest.raises(TraceError):
        body_lines(body, "body file")


def test_invalid_body_file_does_not_mutate(tmp_path: Path):
    body = "- valid\nplain text\n"
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")
    body_file = tmp_path / "body.md"
    body_file.write_text(body, encoding="utf-8")

    with pytest.raises(TraceError):
        append_trace(target, workspace=ws, body_file=body_file)

    assert target.read_bytes() == b"original\n"


@pytest.mark.parametrize("body_args", [{"bullets": ["blocked"]}, {"body_text": "- blocked\n"}])
def test_target_must_be_existing_trace_inside_workspace(tmp_path: Path, body_args):
    ws = workspace(tmp_path / "workspace")
    outside = tmp_path / "outside" / "trace.md"
    outside.parent.mkdir()
    outside.write_bytes(b"outside\n")
    wrong_name = ws / "notes.md"
    wrong_name.write_bytes(b"notes\n")
    missing = ws / "epics" / "trace.md"

    for target in (outside, wrong_name, missing):
        before = target.read_bytes() if target.exists() else None
        with pytest.raises(TraceError):
            append_trace(target, workspace=ws, **body_args)
        assert (target.read_bytes() if target.exists() else None) == before


@pytest.mark.parametrize("body_args", [{"bullets": ["blocked"]}, {"body_text": "- blocked\n"}])
def test_symlink_escape_is_rejected_without_mutation(tmp_path: Path, body_args):
    ws = workspace(tmp_path / "workspace")
    outside = tmp_path / "outside.md"
    outside.write_bytes(b"outside\n")
    link = ws / "epics" / "trace.md"
    link.symlink_to(outside)

    with pytest.raises(TraceError):
        append_trace(link, workspace=ws, **body_args)

    assert outside.read_bytes() == b"outside\n"


@pytest.mark.parametrize("modes", [
    ("--bullet", "valid", "--body-file", "{body}"),
    ("--stdin", "--bullet", "valid"),
    ("--stdin", "--body-file", "{body}"),
    ("--stdin", "--bullet", "valid", "--body-file", "{body}"),
    (),
])
def test_cli_rejects_combined_or_missing_modes_without_mutation(tmp_path: Path, modes):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")
    body = tmp_path / "body.md"
    body.write_text("- valid\n", encoding="utf-8")

    result = run_trace(ws, "append", str(target), *(arg.format(body=body) for arg in modes))

    assert result.returncode == 2
    assert target.read_bytes() == b"original\n"


def test_stdin_preserves_literal_body_and_history_without_extra_files(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    history = b"malformed history\n### 2099-01-01 00:00\n\n- future"
    target = trace_file(ws, history)
    before = set(ws.rglob("*"))
    body = "- `code` $HOME $(not-a-command) ' \" a | b — café\r\n\r\n- second  \r\n"

    result = run_trace(ws, "append", str(target), "--stdin", "--note", "literal", input=body)

    assert result.returncode == 0, result.stderr
    appended = target.read_bytes().removeprefix(history + b"\n\n")
    assert appended.startswith(b"### ")
    assert appended.endswith((" — literal\n\n" + body.replace("\r\n\r\n", "\n").replace("\r\n", "\n")).encode())
    assert set(ws.rglob("*")) == before


@pytest.mark.parametrize("body", ["", " \t\n", "plain text\n", "- \n", "  - nested\n", "- valid\ninvalid later\n"])
def test_invalid_stdin_does_not_mutate(tmp_path: Path, body: str):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")

    result = run_trace(ws, "append", str(target), "--stdin", input=body)

    assert result.returncode == 1
    assert "Traceback" not in result.stderr
    assert result.stdout == ""
    assert target.read_bytes() == b"original\n"


def test_invalid_utf8_stdin_does_not_mutate(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PYTHONIOENCODING": "ascii"}
    result = subprocess.run(
        [sys.executable, str(TRACE_SCRIPT), "append", str(target), "--stdin"],
        input=b"- valid\n- invalid \xff\n", capture_output=True, env=env,
    )
    assert result.returncode == 1
    assert result.stdout == b""
    assert b"Traceback" not in result.stderr
    assert target.read_bytes() == b"original\n"


@pytest.mark.parametrize("error", [OSError("stream unavailable"), ValueError("read of closed file")])
def test_stdin_read_error_does_not_mutate(tmp_path: Path, monkeypatch, error):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")

    class BrokenInput:
        @property
        def buffer(self):
            return self

        def read(self):
            raise error

    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    monkeypatch.setattr(sys, "stdin", BrokenInput())
    assert rh_trace.main(["append", str(target), "--stdin"]) == 1
    assert target.read_bytes() == b"original\n"


@pytest.mark.parametrize("mode", ["bullet", "file"])
def test_legacy_modes_never_read_stdin(tmp_path: Path, monkeypatch, mode):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws)
    body = tmp_path / "body.md"
    body.write_text("- valid\n", encoding="utf-8")
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(ws))
    monkeypatch.setattr(sys, "stdin", io.StringIO("not a binary stream"))
    args = ["--bullet", "valid"] if mode == "bullet" else ["--body-file", str(body)]
    assert rh_trace.main(["append", str(target), *args]) == 0
    assert target.read_bytes().endswith(b"\n\n- valid\n")


@pytest.mark.parametrize("status,kanban,reported", [
    ("🟡 In progress", True, True), ("🟡 Not started", True, False), ("🟡 In progress", False, False),
])
def test_append_prints_checklist_progress_only_for_in_progress_kanban_tasks(tmp_path: Path, status, kanban, reported):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"# Trace\n")
    checklist = target.parent / "checklist.md"
    checklist.write_text(f"## Status: {status}\n\n## Phases\n\n### Phase 1\n\n- [ ] Build it\n", encoding="utf-8")
    if kanban:
        (target.parent / "kanban.json").write_text("{}\n", encoding="utf-8")
    before = checklist.read_bytes()

    result = run_trace(ws, "append", str(target), "--bullet", "progress")

    assert result.returncode == 0, result.stderr
    confirmation, *reminders = result.stdout.splitlines()
    assert str(target) in confirmation
    assert len(reminders) == int(reported)
    if reported:
        assert '"Build it"' in reminders[0]
    assert checklist.read_bytes() == before
    assert target.read_text(encoding="utf-8").endswith("- progress\n")


def epic_dir(root: Path, name: str = "E0002-demo", *, with_epic_md: bool = True) -> Path:
    path = root / "epics" / name
    path.mkdir(parents=True)
    if with_epic_md:
        (path / "epic.md").write_text("# Epic\n", encoding="utf-8")
    return path


def test_first_append_creates_decision_log_with_header_then_appends(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    epic = epic_dir(ws)
    target = epic / "decisions.md"

    append_trace(target, workspace=ws, note="Checkpoint", bullets=["first"],
                          now=datetime(2026, 12, 11, 9, 30))
    append_trace(target, workspace=ws, bullets=["second"],
                          now=datetime(2026, 12, 11, 9, 31))

    assert target.read_text(encoding="utf-8") == (
        "\u2190 [epic](epic.md)\n\n# Decisions \u2014 E0002\n\n"
        "### 2026-12-11 09:30 \u2014 Checkpoint\n\n- first\n\n"
        "### 2026-12-11 09:31\n\n- second\n"
    )


def test_review_appends_dated_verdicts_without_replacing_the_first(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    folder = epic_dir(ws) / "T0001-task"
    folder.mkdir()
    (folder / "checklist.md").write_text("# Checklist\n", encoding="utf-8")
    target = folder / "review.md"

    body = "**Keep.** A clear result.\n\n**Findings.**\n\n1. First point\n   - Detail\n"
    result = run_trace(ws, "append", str(target), "--note", "Review", "--stdin", input=body)
    assert result.returncode == 0, result.stderr
    first = target.read_bytes()
    prefix = "← [checklist](checklist.md)\n\n# Review — T0001-task\n\n### "
    assert first.startswith(prefix.encode())
    assert first.endswith((" — Review\n\n" + body).encode())

    append_trace(target, workspace=ws, note="Review", bullets=["Verdict: Reopen"],
                 now=datetime(2026, 12, 25, 10, 30))
    assert target.read_bytes() == first + "\n### 2026-12-25 10:30 — Review\n\n- Verdict: Reopen\n".encode()
    assert not (folder / "trace.md").exists()


def test_markdown_body_file_is_review_only(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    trace = trace_file(ws, b"# Trace\n")
    trace.with_name("checklist.md").touch()
    review = trace.with_name("review.md")
    body = tmp_path / "body.md"
    text = "**Keep.** A clear result.\n\n**Why.** No extra steps.\n"
    body.write_text(text, encoding="utf-8")

    result = run_trace(ws, "append", str(review), "--body-file", str(body))
    assert result.returncode == 0, result.stderr
    assert review.read_text(encoding="utf-8").endswith("\n\n" + text)
    result = run_trace(ws, "append", str(trace), "--body-file", str(body))
    assert result.returncode == 1
    assert trace.read_bytes() == b"# Trace\n"


@pytest.mark.parametrize("body", [" \t\n", "**Keep.**\n\n### 2099-01-01 00:00 — Fake\n"])
def test_review_refuses_blank_body_or_forged_heading(tmp_path: Path, body: str):
    ws = workspace(tmp_path / "workspace")
    trace = trace_file(ws)
    trace.with_name("checklist.md").touch()
    review = trace.with_name("review.md")
    review.write_bytes(b"Existing review\n")

    result = run_trace(ws, "append", str(review), "--stdin", input=body)
    assert result.returncode == 1
    assert review.read_bytes() == b"Existing review\n"


def test_review_requires_a_task_checklist_and_refuses_a_linked_target(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    epic = epic_dir(ws)
    (epic / "checklist.md").touch()
    folder = epic / "T0001-task"
    folder.mkdir()
    target = folder / "review.md"
    for invalid in (epic / "review.md", target):
        with pytest.raises(TraceError):
            append_trace(invalid, workspace=ws, bullets=["blocked"])
        assert not invalid.exists()

    (folder / "checklist.md").touch()
    other = folder / "trace.md"
    other.write_bytes(b"Do not append here\n")
    target.symlink_to(other)
    with pytest.raises(TraceError):
        append_trace(target, workspace=ws, bullets=["blocked"])
    assert other.read_bytes() == b"Do not append here\n"


def test_cli_creates_decision_log_from_relative_path_and_stays_silent_on_checklist(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    epic = epic_dir(ws)

    result = run_trace(ws, "append", "epics/E0002-demo/decisions.md", "--stdin", input="- done\n")

    assert result.returncode == 0, result.stderr
    assert len(result.stdout.splitlines()) == 1
    assert (epic / "decisions.md").read_text(encoding="utf-8").endswith("\n\n- done\n")


@pytest.mark.parametrize("existing", [None, b"# Own header\n"])
def test_epic_root_trace_is_refused_and_names_the_decision_log(tmp_path: Path, existing: bytes | None):
    ws = workspace(tmp_path / "workspace")
    epic = epic_dir(ws)
    target = epic / "trace.md"
    if existing is not None:
        target.write_bytes(existing)

    result = run_trace(ws, "append", "epics/E0002-demo/trace.md", "--bullet", "blocked")

    assert result.returncode == 1
    assert str(epic / "decisions.md") in result.stderr
    assert (target.read_bytes() if target.exists() else None) == existing
    assert not (epic / "decisions.md").exists()


def test_missing_trace_or_misplaced_decision_log_is_refused(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    no_epic_md = epic_dir(ws, "E0003-bare", with_epic_md=False)
    epic = epic_dir(ws)
    (epic / "T0001-task").mkdir()
    (epic / "sub").mkdir()
    outside = tmp_path / "elsewhere"
    outside.mkdir()
    (outside / "epic.md").write_text("# x\n", encoding="utf-8")
    bad_name = ws / "epics" / "notanepic"
    bad_name.mkdir()
    (bad_name / "epic.md").write_text("# x\n", encoding="utf-8")
    directories = [no_epic_md, epic / "T0001-task", epic / "sub", outside, bad_name, ws / "epics"]
    targets = [directory / "decisions.md" for directory in directories]
    targets += [epic / "T0001-task" / "trace.md", epic / "sub" / "trace.md", outside / "trace.md",
                epic / ".." / "E0002-demo" / "sub" / ".." / ".." / "trace.md"]
    for target in targets:
        with pytest.raises(TraceError):
            append_trace(target, workspace=ws, bullets=["blocked"])
    assert not list(ws.rglob("trace.md")) and not list(ws.rglob("decisions.md"))
    assert not list(outside.glob("*trace.md")) and not list(outside.glob("decisions.md"))


def test_decision_log_refuses_symlinks(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    real = tmp_path / "real-epic"
    real.mkdir()
    (real / "epic.md").write_text("# x\n", encoding="utf-8")
    (ws / "epics" / "E0004-linked").symlink_to(real)
    epic = epic_dir(ws)
    outside = tmp_path / "outside.md"
    (epic / "decisions.md").symlink_to(outside)

    for target in (ws / "epics" / "E0004-linked" / "decisions.md", epic / "decisions.md"):
        with pytest.raises(TraceError):
            append_trace(target, workspace=ws, bullets=["blocked"])
    assert not (real / "decisions.md").exists() and not outside.exists()
