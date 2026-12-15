import json
import os
import time

import pytest
import task_create_model_history as history


def row(kind, **fields):
    return json.dumps({"type": kind, **fields}).encode() + b"\n"


def turn(model="used", **fields):
    return row("message", message={"role": "assistant", "provider": "fixture", "model": model,
                                   "timestamp": 1_800_000_000_000, "stopReason": "stop", **fields})


@pytest.fixture
def origin(monkeypatch, tmp_path):
    workspace = tmp_path / "north:zone" / "project"
    workspace.mkdir(parents=True)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("HOME", str(tmp_path))
    channel = tmp_path / "origin"
    channel.mkdir()
    (channel / "create-context.json").write_bytes(row("context", taskCreateSession=1, workspaceRoot=str(workspace)))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    sessions = tmp_path / ".pi/agent/sessions"
    sessions.mkdir(parents=True)
    expected = sessions / ("--" + "-".join(tmp_path.parts[1:]) + "-north-zone-project--")
    return workspace, expected


def test_scoped_tail_keeps_real_turns_in_a_long_lived_session(origin, monkeypatch):
    workspace, bucket = origin
    bucket.mkdir()
    monkeypatch.setattr(history, "TAIL_BYTES", 900)
    header = row("session", cwd=str(workspace), timestamp="2024-01-01T00:00:00Z")
    body = row("message", message={"role": "user", "content": "x" * 1024})
    body += row("model_change", provider="fixture", modelId="selected-only")
    body += row("compaction", summary=turn("copied").decode())
    body += turn("not-completed", stopReason="error") + turn("aborted", stopReason="aborted")
    body += turn("invalid-clock", timestamp=True) + turn() + turn("uncommitted-line").rstrip(b"\n")
    session = bucket / "long-lived.jsonl"
    session.write_bytes(header + body)
    os.utime(session, (1, 1))
    (bucket / "colliding-workspace.jsonl").write_bytes(row("session", cwd=str(workspace.parent.parent / "north-zone-project")) + turn("foreign"))
    (bucket.parent / "unrelated--").mkdir()
    (bucket.parent / "unrelated--" / "elsewhere.jsonl").write_bytes(header + turn("elsewhere"))
    assert history.workspace_model_uses() == ([("fixture", "used", 1_800_000_000_000)], False)


def test_malformed_and_unsafe_records_do_not_hide_verified_turns(origin, tmp_path):
    workspace, bucket = origin
    bucket.mkdir()
    header = row("session", cwd=str(workspace))
    outside = tmp_path / "unrelated.jsonl"
    outside.write_bytes(header + turn("do-not-follow"))
    (bucket / "symlink.jsonl").symlink_to(outside)
    os.link(outside, bucket / "hardlink.jsonl")
    os.mkfifo(bucket / "pipe.jsonl")
    (bucket / "bad.jsonl").write_bytes(b"not a header\n" + turn("unverified"))
    (bucket / "good.jsonl").write_bytes(header + b"\xff\n" + turn() + b"{partial")
    assert history.workspace_model_uses() == ([("fixture", "used", 1_800_000_000_000)], False)


def test_missing_or_symlinked_bucket_is_unavailable_not_empty(origin, tmp_path):
    workspace, bucket = origin
    assert history.workspace_model_uses() == ([], False)
    target = tmp_path / "outside"
    target.mkdir()
    (target / "foreign.jsonl").write_bytes(row("session", cwd=str(workspace)) + turn())
    bucket.symlink_to(target, target_is_directory=True)
    assert history.workspace_model_uses() == ([], False)


def test_complete_empty_bucket_with_foreign_header(origin):
    _, bucket = origin
    bucket.mkdir()
    (bucket / "foreign.jsonl").write_bytes(row("session", cwd="/somewhere-else") + turn())
    assert history.workspace_model_uses() == ([], True)


@pytest.mark.parametrize("limit", ["MAX_ENTRIES", "MAX_BYTES"])
def test_scan_stops_at_its_bound(origin, monkeypatch, limit):
    workspace, bucket = origin
    bucket.mkdir()
    for number in range(2):
        (bucket / f"{number}.jsonl").write_bytes(row("session", cwd=str(workspace)) + turn())
    monkeypatch.setattr(history, limit, 0)
    assert history.workspace_model_uses() == ([], False)


def test_read_rejects_a_file_that_changed_after_its_snapshot(origin, monkeypatch):
    workspace, bucket = origin
    bucket.mkdir()
    session = bucket / "growing.jsonl"
    session.write_bytes(row("session", cwd=str(workspace)) + turn())
    pread = os.pread

    def grow(fd, size, offset):
        result = pread(fd, size, offset)
        if offset:
            with session.open("ab") as stream:
                stream.write(turn("concurrent", timestamp=time.time_ns() // 1_000_000))
        return result

    monkeypatch.setattr(history.os, "pread", grow)
    assert history.workspace_model_uses() == ([], False)
