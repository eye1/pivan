from __future__ import annotations

import importlib.util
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
    path = root / "epics" / "E0001-test" / "T001-test" / "v1" / "trace.md"
    path.parent.mkdir(parents=True)
    path.write_bytes(content)
    return path


def run_trace(ws: Path, *args: str) -> subprocess.CompletedProcess[str]:
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(ws)
    return subprocess.run(
        [sys.executable, str(TRACE_SCRIPT), *args],
        cwd=ws,
        env=env,
        text=True,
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


def test_target_must_be_existing_trace_inside_workspace(tmp_path: Path):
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
            rh_trace.append_trace(target, workspace=ws, bullets=["blocked"])
        assert (target.read_bytes() if target.exists() else None) == before


def test_symlink_escape_is_rejected_without_mutation(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    outside = tmp_path / "outside.md"
    outside.write_bytes(b"outside\n")
    link = ws / "epics" / "trace.md"
    link.symlink_to(outside)

    with pytest.raises(rh_trace.TraceError):
        rh_trace.append_trace(link, workspace=ws, bullets=["blocked"])

    assert outside.read_bytes() == b"outside\n"


def test_cli_rejects_combined_modes_without_mutation(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    target = trace_file(ws, b"original\n")
    body = tmp_path / "body.md"
    body.write_text("- valid\n", encoding="utf-8")

    result = run_trace(
        ws,
        "append",
        str(target),
        "--bullet",
        "valid",
        "--body-file",
        str(body),
    )

    assert result.returncode != 0
    assert target.read_bytes() == b"original\n"
