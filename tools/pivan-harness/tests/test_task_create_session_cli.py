import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

MODULE = Path(__file__).resolve().parents[1] / "runtime/agent/rh-task-create-session.py"
spec = importlib.util.spec_from_file_location("creator_cli", MODULE)
creator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(creator)
SECRET = "SENSITIVE_IDEA_PATH_CAPABILITY_SENTINEL"
REQUEST_ID = "f" * 32
VALUE = {"epicId": "E0005", "idea": 'escaped\n"quotes" \\ é `x` $(touch nope)'}


@pytest.fixture
def channel(tmp_path, monkeypatch):
    root = tmp_path / SECRET
    root.mkdir()
    (root / "create-context.json").write_text('{"taskCreateSession":1}')
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(root))
    return root


@pytest.fixture
def main(tmp_path, monkeypatch, capsys):
    request = creator.request
    monkeypatch.setattr(creator, "request", lambda value, request_id, **options: request(value, request_id, **options, wait=0))

    def invoke(raw=None, *, source="file", request_id=REQUEST_ID, extra=()):
        if raw is None:
            raw = json.dumps(VALUE).encode()
        if source == "stdin":
            path = "-"
            monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(raw)))
        elif source == "file":
            path = str(tmp_path / (SECRET + ".json"))
            Path(path).write_bytes(raw)
        else:
            path = str(source)
        monkeypatch.setattr(sys, "argv", [str(MODULE), "--input", path, "--request-id", request_id, *extra])
        code = creator.main()
        captured = capsys.readouterr()
        assert captured.err == ""
        assert SECRET not in captured.out
        result = json.loads(captured.out)
        assert result["requestId"] == request_id
        return code, result

    return invoke


def test_help_recommends_an_optional_refinable_slug_without_channel(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    result = subprocess.run([sys.executable, str(MODULE), "--help"], capture_output=True, text=True, check=True)
    assert "optional slug" in result.stdout
    assert "Pass a proposed slug" in result.stdout
    assert "guided Create can refine it" in result.stdout


MALFORMED = [
    ('{"epicId":"E0005","idea":"' + SECRET + '\nliteral"}').encode(),
    ('{"idea":"' + SECRET).encode(),
    ('{"idea" "' + SECRET + '"}').encode(),
    ('{"idea":"' + SECRET + '" "epicId":"E0005"}').encode(),
    ('{"idea":"' + SECRET + '"').encode(),
    ('["' + SECRET + '"').encode(),
    b"", b"{} {}", b"{bad}", b'{"idea":"bad\\q"}', b'{"idea":"\\uZZZZ"}',
]


@pytest.mark.parametrize("raw", MALFORMED)
@pytest.mark.parametrize("source", ["file", "stdin"])
@pytest.mark.parametrize("live_channel", [False, True])
def test_cli_syntax_is_local_actionable_and_never_publishes(raw, source, live_channel, channel, monkeypatch, main):
    if not live_channel:
        monkeypatch.delenv("PIVAN_TASK_START_CHANNEL")
    code, result = main(raw, source=source)
    assert code == 1 and result["status"] == "rejected"
    message = result["message"]
    assert "invalid input JSON" in message
    with pytest.raises(json.JSONDecodeError) as error:
        json.loads(raw)
    assert f"line {error.value.lineno}, column {error.value.colno}" in message
    assert "json.dumps" in message and "validate" in message
    assert "No request published" in message
    assert "upgrade" not in message and "manual Create" not in message
    assert len(message) < 600
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("source", ["file", "stdin"])
@pytest.mark.parametrize("raw,category", [
    (b'{"idea":"' + SECRET.encode() + b'\xff"}', "encoding"),
    (SECRET.encode() + b" " * creator.LIMIT, "size"),
    (b"[" * 16000 + b"]" * 16000, "decoding limit"),
    (b"1" * 5000, "decoding limit"),
])
def test_non_syntax_input_failures_are_bounded(raw, category, source, channel, main):
    code, result = main(raw, source=source)
    assert code == 1
    assert category in result["message"]
    assert "No request published" in result["message"] or "no request published" in result["message"]
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("value,expected", [
    ([], "only documented fields"),
    ({**VALUE, "unknown": SECRET}, "only documented fields"),
    ({**VALUE, "epicId": SECRET}, "epicId must identify"),
    ({**VALUE, "idea": " "}, "idea must be nonblank"),
    ({**VALUE, "idea": "é" * 12001}, "24000 UTF-8 bytes"),
    ({**VALUE, "autostartImplementation": 1}, "must be Boolean"),
    ({**VALUE, "implementationOverrides": {}}, "requires explicit autostartImplementation"),
    ({**VALUE, "planningOverrides": {"unknown": SECRET}}, "Invalid planningOverrides shape"),
    ({**VALUE, "idea": "\ud800"}, "text must be valid UTF-8"),
])
def test_fixed_semantic_diagnostics_are_not_syntax_errors(value, expected, channel, main):
    code, result = main(json.dumps(value, ensure_ascii=False).encode("utf-8", errors="backslashreplace"))
    assert code == 1
    assert expected in result["message"]
    assert "Local input validation failed" in result["message"]
    assert "invalid input JSON" not in result["message"]
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("kind", ["missing", "directory", "denied", "stdin"])
def test_input_io_does_not_echo_os_error_or_path(kind, channel, main, tmp_path, monkeypatch):
    source = tmp_path / SECRET / "missing.json"
    if kind == "directory":
        source = tmp_path
    elif kind == "denied":
        def denied(*args, **kwargs):
            raise PermissionError(13, SECRET, str(source))
        monkeypatch.setattr("builtins.open", denied)
    elif kind == "stdin":
        class BrokenInput:
            def read(self, *args):
                raise OSError(5, SECRET)
        monkeypatch.setattr(sys, "stdin", type("Stdin", (), {"buffer": BrokenInput()})())
        source = "-"
    code, result = main(source=source)
    assert code == 1 and "Local input read failed" in result["message"]
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("raw", [b"{" + SECRET.encode(), b"\xff" + SECRET.encode(), b"[]", b" " * (creator.LIMIT + 1)])
def test_private_context_corruption_is_not_caller_json(raw, channel, main):
    (channel / "create-context.json").write_bytes(raw)
    code, result = main()
    assert code == 1 and "channel context read failed" in result["message"]
    assert "invalid input JSON" not in result["message"]
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("kind,expected", [
    ("missing", "Creator request unavailable"),
    ("unsupported", "Unsupported creator capability"),
    ("absent", "channel access failed"),
    ("relative", "Invalid creator channel"),
    ("symlink", "Invalid creator channel"),
])
def test_capability_failures_remain_distinct(kind, expected, channel, monkeypatch, main, tmp_path):
    if kind == "missing":
        monkeypatch.delenv("PIVAN_TASK_START_CHANNEL")
    elif kind == "unsupported":
        (channel / "create-context.json").write_text('{"taskCreateSession":0}')
    elif kind == "absent":
        monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel / "absent"))
    elif kind == "relative":
        monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", SECRET)
    elif kind == "symlink":
        alias = tmp_path / "alias"
        alias.symlink_to(channel, target_is_directory=True)
        monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(alias))
    code, result = main()
    assert code == 1 and expected in result["message"]
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("stage", ["context", "inspection", "publication", "after-publication", "outcome"])
def test_sensitive_os_failures_preserve_stage_and_publication_uncertainty(stage, channel, monkeypatch, main):
    records = creator.protocol()
    read, publish = records.read_record, records.publish

    def fail(*args, **kwargs):
        raise OSError(5, SECRET, str(channel))

    def read_record(path, **kwargs):
        if stage == "context" or (stage == "outcome" and path.name.startswith("create-outcome-")):
            fail()
        return read(path, **kwargs)

    def publish_record(path, payload, **kwargs):
        if stage == "publication":
            fail()
        publish(path, payload, **kwargs)
        if stage == "after-publication":
            fail()

    records.read_record, records.publish = read_record, publish_record
    monkeypatch.setattr(creator, "protocol", lambda: records)
    if stage == "inspection":
        monkeypatch.setattr(creator.os, "scandir", fail)
    if stage == "outcome":
        (channel / f"create-outcome-{REQUEST_ID}.json").write_text("{}")
    code, result = main()
    assert code == 1
    message = result["message"]
    if stage in {"publication", "after-publication", "outcome"}:
        assert "publication" in message
        assert "exact request ID and unchanged input" in message
        assert "Never blindly retry with a new ID" in message
        assert "No request published" not in message
    else:
        assert stage in message
    assert (channel / f"create-request-{REQUEST_ID}.json").exists() == (stage in {"after-publication", "outcome"})


@pytest.mark.parametrize("raw", [b"{" + SECRET.encode(), b"\xff" + SECRET.encode(), b"[]", b'{"requestId":"foreign"}', b" " * (creator.LIMIT + 1)])
def test_private_outcome_corruption_retains_exact_request_recovery(raw, channel, main):
    (channel / f"create-outcome-{REQUEST_ID}.json").write_bytes(raw)
    code, result = main()
    assert code == 1
    assert "outcome" in result["message"]
    assert "exact request ID and unchanged input" in result["message"]
    assert "invalid input JSON" not in result["message"]
    assert (channel / f"create-request-{REQUEST_ID}.json").exists()


@pytest.mark.parametrize("status,code", [("started", 0), ("rejected", 1), ("unavailable", 1), ("uncertain", 0)])
def test_native_terminal_results_pass_through_unchanged(status, code, channel, main):
    outcome = {"requestId": REQUEST_ID, "status": status, "creatorSessionId": "fixture-creator", "message": "Native fixture result"}
    (channel / f"create-outcome-{REQUEST_ID}.json").write_text(json.dumps(outcome))
    assert main() == (code, outcome)
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE


@pytest.mark.parametrize("pending", [None, "claimed", "launching"])
def test_unknown_exact_reconciliation_and_conflicting_input(pending, channel, main):
    outcome_path = channel / f"create-outcome-{REQUEST_ID}.json"
    if pending:
        outcome_path.write_text(json.dumps({"requestId": REQUEST_ID, "status": pending}))
    code, result = main()
    assert code == 0 and result["status"] == "unknown"
    request_path = channel / f"create-request-{REQUEST_ID}.json"
    original = request_path.read_bytes()
    outcome = {"requestId": REQUEST_ID, "status": "started", "creatorSessionId": "fixture", "message": "Started fixture"}
    outcome_path.write_text(json.dumps(outcome))
    assert main() == (0, outcome)
    assert request_path.read_bytes() == original
    code, result = main(json.dumps({**VALUE, "idea": SECRET}).encode())
    assert code == 1 and "conflicts" in result["message"]
    assert "exact request ID" in result["message"]
    assert request_path.read_bytes() == original
    assert len(list(channel.glob("create-request-*"))) == 1


def test_utf8_bom_is_accepted_and_wire_envelope_limit_remains_enforced(channel, main):
    code, result = main(b"\xef\xbb\xbf" + json.dumps(VALUE).encode())
    assert code == 0 and result["status"] == "unknown"
    original = (channel / f"create-request-{REQUEST_ID}.json").read_bytes()
    code, result = main(json.dumps({**VALUE, "idea": "é" * 6000}, ensure_ascii=False).encode())
    assert code == 1 and "Creation request exceeds 32768" in result["message"]
    assert (channel / f"create-request-{REQUEST_ID}.json").read_bytes() == original


@pytest.mark.parametrize("raw", [b"{" + SECRET.encode(), b"\xff" + SECRET.encode()])
def test_corrupt_retained_request_is_not_caller_json(raw, channel, main):
    path = channel / f"create-request-{REQUEST_ID}.json"
    path.write_bytes(raw)
    code, result = main()
    assert code == 1 and "publication failed or conflicts" in result["message"]
    assert "exact request ID and unchanged input" in result["message"]
    assert path.read_bytes() == raw


def test_directory_fsync_failure_after_link_retains_request(channel, monkeypatch, main):
    import stat
    records = creator.protocol()
    fsync = records.os.fsync

    def fail_directory(fd):
        if stat.S_ISDIR(os.fstat(fd).st_mode):
            raise OSError(5, SECRET, str(channel))
        return fsync(fd)

    monkeypatch.setattr(records.os, "fsync", fail_directory)
    monkeypatch.setattr(creator, "protocol", lambda: records)
    code, result = main()
    assert code == 1 and "publication may have occurred" in result["message"]
    assert "exact request ID" in result["message"]
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE


def test_arbitrary_decoder_reason_is_not_echoed(monkeypatch, tmp_path):
    path = tmp_path / "input.json"
    path.write_text("{}")

    def fail(*args, **kwargs):
        raise json.JSONDecodeError(SECRET, SECRET, 0)

    monkeypatch.setattr(creator.json, "loads", fail)
    with pytest.raises(creator.LocalError, match="invalid JSON syntax") as error:
        creator.read_input(path)
    assert SECRET not in str(error.value)


@pytest.mark.parametrize("source", ["file", "stdin"])
def test_public_cli_dispatch_malformed_and_valid_escaped_input(source, channel, tmp_path):
    cli = MODULE.parents[2] / "cli.py"
    env = os.environ.copy()
    env["PIVAN_TASK_START_CHANNEL"] = str(channel)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable workspace")
    (workspace / "README.md").write_text("# Disposable workspace")
    (workspace / "epics").mkdir()
    path = tmp_path / "input.json"
    args = [sys.executable, str(cli), "--workspace", str(workspace), "task-create-session", "--input", "-" if source == "stdin" else str(path), "--request-id", REQUEST_ID]
    for raw, expected in [(MALFORMED[0], "rejected"), (json.dumps(VALUE).encode(), "started")]:
        path.write_bytes(raw)
        if expected == "started":
            (channel / f"create-outcome-{REQUEST_ID}.json").write_text(json.dumps({"requestId": REQUEST_ID, "status": "started", "creatorSessionId": "fixture", "message": "Started fixture"}))
        result = subprocess.run(args, input=raw if source == "stdin" else None, capture_output=True, env=env, timeout=10)
        assert result.stderr == b"" and SECRET.encode() not in result.stdout
        assert result.returncode == (1 if expected == "rejected" else 0)
        assert json.loads(result.stdout)["status"] == expected
        if expected == "rejected":
            assert not list(channel.glob("create-request-*"))
        else:
            assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE
    assert not (channel / "nope").exists()


def test_observe_and_revoked_diagnostics_are_secret_safe_and_never_publish(channel, main):
    code, result = main(extra=("--observe",))
    assert code == 1 and result["status"] == "not-found"
    assert not list(channel.glob("create-request-*"))
    (channel / "create-revoked.json").write_text('{"taskCreateSession":1,"revoked":true}')
    code, result = main()
    assert code == 1 and result["status"] == "unavailable"
    assert "New AI Session" in result["message"]
    assert not list(channel.glob("create-request-*"))
