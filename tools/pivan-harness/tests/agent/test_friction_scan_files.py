import os
from pathlib import Path

import pytest

from friction_scan_files import (
    discover_friction_files,
    discover_session_dir,
    encode_workspace_root,
    iter_session_files,
    load_rows,
    read_friction_text,
)


@pytest.mark.parametrize(("workspace", "encoded"), [
    ("/Users/eyeone/IdeaProjects/pivan-workspace", "--Users-eyeone-IdeaProjects-pivan-workspace--"),
    ("/home/foo/proj", "--home-foo-proj--"),
])
def test_encode_workspace_root(workspace, encoded):
    assert encode_workspace_root(Path(workspace)) == encoded


@pytest.mark.parametrize(("folders", "expected"), [
    pytest.param([], None, id="no-match"),
    pytest.param(["---ws--"], "---ws--", id="fallback"),
    pytest.param(["---ws--", "--ws--"], "--ws--", id="prefer-direct"),
])
def test_discover_session_dir(tmp_path, folders, expected):
    for folder in folders:
        (tmp_path / folder).mkdir()
    assert discover_session_dir(Path("/ws"), tmp_path) == (tmp_path / expected if expected else None)


def test_discovery_missing_pi_root(tmp_path):
    assert discover_session_dir(Path("/ws"), tmp_path / "absent") is None


def test_iter_session_files_most_recent_first(tmp_path):
    for name, mtime in [("a.jsonl", 1), ("b.jsonl", 2), ("c.jsonl", 2), ("ignored.txt", 3)]:
        path = tmp_path / name
        path.write_text("{}")
        os.utime(path, (mtime, mtime))
    (tmp_path / "dir.jsonl").mkdir()
    assert [path.name for path in iter_session_files(tmp_path, 2)] == ["c.jsonl", "b.jsonl"]


def test_load_rows_skips_malformed_and_non_object_lines(tmp_path):
    path = tmp_path / "session.jsonl"
    path.write_bytes(b'{"type":"session"}\nnot json\n[]\n{"type":"\xff"}\n\n')
    assert load_rows(path) == [{"type": "session"}, {"type": "\ufffd"}]


def test_discover_friction_files_is_deterministic(tmp_path):
    a = tmp_path / "epics/E0001-x/T0001-a/friction.md"
    b = tmp_path / "epics/E0001-x/T0002-b/friction.md"
    for path in (b, a):
        path.parent.mkdir(parents=True)
        path.write_text("# friction\n")
    assert discover_friction_files(tmp_path) == [a, b]
    assert discover_friction_files(tmp_path, "") == []


def test_read_friction_text_replaces_invalid_utf8_and_tolerates_missing_file(tmp_path):
    path = tmp_path / "friction.md"
    assert read_friction_text(path) == ""
    path.write_bytes(b"first\r\nsecond \xff\n")
    assert read_friction_text(path) == "first\nsecond \ufffd\n"
