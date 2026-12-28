from inspect import signature
import json
from pathlib import Path
import re

import pytest
import task_channel_records as records
import task_create_session
import task_start


def test_refusal_timing_matches_the_public_helpers_default_wait():
    source = Path(__file__).resolve().parents[4] / "src-tauri/src/task_start/refusal_timing.rs"
    threshold = re.search(r"^const HELPER_WAIT_SECS: u64 = (\d+);$", source.read_text(), re.MULTILINE)
    assert threshold, "Find the native helper-wait threshold used for quiet refusals"
    for helper in (task_start.request, task_start.delegated_request, task_create_session.request):
        assert signature(helper).parameters["wait"].default == int(threshold[1]), helper.__module__


@pytest.mark.parametrize("limit", [16384, 262144, 1048576])
@pytest.mark.parametrize("excess", [0, 1])
def test_encoded_reader_boundary(tmp_path, limit, excess):
    path = tmp_path / "record.json"
    prefix = '{"text":"é"}'.encode("utf-8")
    path.write_bytes(prefix + b" " * (limit + excess - len(prefix)))
    if excess:
        with pytest.raises(ValueError):
            records.read_record(path, limit=limit)
    else:
        assert records.read_record(path, limit=limit) == {"text": "é"}


@pytest.mark.parametrize("limit", [16384, 262144, 1048576])
def test_growth_after_stat_is_bounded_and_refused(tmp_path, monkeypatch, limit):
    from types import SimpleNamespace
    path = tmp_path / "record.json"
    path.write_bytes(b"{}" + b" " * (limit + 10))
    original = records.os.fstat
    monkeypatch.setattr(records.os, "fstat", lambda fd: SimpleNamespace(st_mode=original(fd).st_mode, st_size=2))
    fdopen = records.os.fdopen
    reads = []
    class Reader:
        def __init__(self, stream):
            self.stream = stream
        def __enter__(self):
            return self
        def __exit__(self, *args):
            self.stream.close()
        def fileno(self):
            return self.stream.fileno()
        def read(self, size=-1):
            reads.append(size)
            return self.stream.read(size)
    monkeypatch.setattr(records.os, "fdopen", lambda *args: Reader(fdopen(*args)))
    with pytest.raises(ValueError):
        records.read_record(path, limit=limit)
    assert reads == [limit + 1]


@pytest.mark.parametrize("limit", [16384, 262144])
def test_encoded_publication_and_replay_boundary(tmp_path, limit):
    path = tmp_path / "record.json"
    payload = {"text": "é" * (limit // 12)}
    size = len(json.dumps(payload).encode("utf-8"))
    payload["text"] += "a" * (limit - size)
    assert len(json.dumps(payload).encode("utf-8")) == limit
    records.publish(path, payload, limit=limit)
    original = (path.read_bytes(), path.stat().st_ino)
    records.publish(path, payload, limit=limit)
    assert (path.read_bytes(), path.stat().st_ino) == original
    oversized = {"text": payload["text"] + "é"}
    for target in (path, tmp_path / "new.json"):
        with pytest.raises(ValueError):
            records.publish(target, oversized, limit=limit)
    assert (path.read_bytes(), path.stat().st_ino) == original
    assert sorted(p.name for p in tmp_path.iterdir()) == ["record.json"]
