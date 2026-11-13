from __future__ import annotations

import importlib.util
import io
import os
import subprocess
import sys
from datetime import datetime
from pathlib import Path

import pytest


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

    entry = rh_trace.append_trace(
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
def test_append_uses_canonical_eof_separation(
    tmp_path: Path, existing: bytes, separator: bytes
):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, existing)

    entry = rh_trace.append_trace(
        target,
        workspace=ws,
        bullets=["boundary"],
        now=datetime(2026, 7, 14, 20, 46),
    ).encode("utf-8")

    assert target.read_bytes() == existing + separator + entry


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
    text_entry = rh_trace.append_trace(target, body_text=body, **options)
    target.write_bytes(b"old\n")
    file_entry = rh_trace.append_trace(target, body_file=body_file, **options)
    assert text_entry == file_entry == "### 2026-07-14 20:45 — same\n\n- `literal` $HOME café\n- result  \n"
    assert target.read_bytes() == b"old\n\n" + text_entry.encode("utf-8")
    for modes in ({}, {"body_text": body, "bullets": ["valid"]},
                  {"body_text": body, "body_file": body_file},
                  {"body_text": body, "body_file": body_file, "bullets": ["valid"]}):
        before = target.read_bytes()
        with pytest.raises(rh_trace.TraceError):
            rh_trace.append_trace(target, **modes, **options)
        assert target.read_bytes() == before


def test_malformed_history_and_later_timestamp_are_preserved(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    existing = b"not a heading\nfree form\n### 2099-01-01 00:00\n\n- future\n\n"
    target = trace_file(ws, existing)

    rh_trace.append_trace(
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
def test_invalid_note_or_bullets_do_not_mutate(
    tmp_path: Path, note: str | None, bullets: list[str]
):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original bytes\n")

    with pytest.raises(rh_trace.TraceError):
        rh_trace.append_trace(target, workspace=ws, note=note, bullets=bullets)

    assert target.read_bytes() == b"original bytes\n"


@pytest.mark.parametrize("body", ["", "plain text\n", "- \n", "  - nested\n"])
def test_invalid_body_file_does_not_mutate(tmp_path: Path, body: str):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")
    body_file = tmp_path / "body.md"
    body_file.write_text(body, encoding="utf-8")

    with pytest.raises(rh_trace.TraceError):
        rh_trace.append_trace(target, workspace=ws, body_file=body_file)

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
        with pytest.raises(rh_trace.TraceError):
            rh_trace.append_trace(target, workspace=ws, **body_args)
        assert (target.read_bytes() if target.exists() else None) == before


@pytest.mark.parametrize("body_args", [{"bullets": ["blocked"]}, {"body_text": "- blocked\n"}])
def test_symlink_escape_is_rejected_without_mutation(tmp_path: Path, body_args):
    ws = workspace(tmp_path / "workspace")
    outside = tmp_path / "outside.md"
    outside.write_bytes(b"outside\n")
    link = ws / "epics" / "trace.md"
    link.symlink_to(outside)

    with pytest.raises(rh_trace.TraceError):
        rh_trace.append_trace(link, workspace=ws, **body_args)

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
    assert "canonical" in result.stderr and "Traceback" not in result.stderr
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
    assert b"cannot read UTF-8 stdin" in result.stderr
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


@pytest.mark.parametrize("status,kanban,expected", [
    ("🟡 In progress", True, 'CHECKLIST: 0/1 ticked; next 1/1 "Build it"'),
    ("🟡 Not started", True, None),  # guided Create appends stay silent
    ("🟡 In progress", False, None),  # non-Kanban tasks stay silent
])
def test_append_prints_checklist_progress_only_for_in_progress_kanban_tasks(tmp_path: Path, status, kanban, expected):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"# Trace\n")
    checklist = target.parent / "checklist.md"
    checklist.write_text(f"## Status: {status}\n\n## Phases\n\n### Phase 1\n\n- [ ] Build it\n", encoding="utf-8")
    if kanban:
        (target.parent / "kanban.json").write_text("{}\n", encoding="utf-8")
    before = checklist.read_bytes()

    result = run_trace(ws, "append", str(target), "--bullet", "progress")

    assert result.returncode == 0, result.stderr
    lines = result.stdout.splitlines()
    assert lines[0].startswith("appended trace entry: ")
    assert lines[1:] == ([] if expected is None else [lines[1]])
    if expected:
        assert lines[1].startswith(expected) and "WARN" not in result.stdout
    assert checklist.read_bytes() == before
    assert target.read_text(encoding="utf-8").endswith("- progress\n")
