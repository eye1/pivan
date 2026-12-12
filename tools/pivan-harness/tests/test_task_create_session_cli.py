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

MALFORMED_INPUT = b'{"idea":"literal\nnewline"}'


@pytest.fixture
def channel(tmp_path, monkeypatch):
    root = tmp_path / SECRET
    root.mkdir()
    (root / "create-context.json").write_text('{"taskCreateSession":1}')
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(root))
    return root


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    (root / "epics/E0005-pivan").mkdir(parents=True)
    (root / "AGENTS.md").write_text("# Disposable workspace")
    (root / "README.md").write_text("# Disposable workspace")
    return root


@pytest.fixture
def main(tmp_path, monkeypatch, capsys, workspace):
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(workspace))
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
    assert "epic ID (E0005) or exact folder name (E0005-pivan)" in result.stdout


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


@pytest.mark.parametrize("status,code", [("started", 0), ("rejected", 1), ("unavailable", 1), ("uncertain", 0)])
def test_native_terminal_results_pass_through_unchanged(status, code, channel, main):
    outcome = {"requestId": REQUEST_ID, "status": status, "creatorSessionId": "fixture-creator", "message": "Native fixture result"}
    (channel / f"create-outcome-{REQUEST_ID}.json").write_text(json.dumps(outcome))
    assert main() == (code, outcome)
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE


@pytest.mark.parametrize("source", ["file", "stdin"])
def test_public_cli_dispatch_malformed_and_valid_escaped_input(source, channel, tmp_path, workspace):
    cli = MODULE.parents[2] / "cli.py"
    env = os.environ.copy()
    env["PIVAN_TASK_START_CHANNEL"] = str(channel)
    path = tmp_path / "input.json"
    args = [sys.executable, str(cli), "--workspace", str(workspace), "task-create-session", "--input", "-" if source == "stdin" else str(path), "--request-id", REQUEST_ID]
    folder_input = json.dumps({**VALUE, "epicId": "E0005-pivan"}).encode()
    for raw, expected in [(MALFORMED_INPUT, "rejected"), (folder_input, "started")]:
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


@pytest.mark.parametrize("epic", ["E0005-typo", "E9999"])
def test_unknown_epic_selectors_are_rejected_before_publication(epic, channel, main):
    code, result = main(json.dumps({**VALUE, "epicId": epic}).encode())
    assert code == 1 and result["status"] == "rejected"
    assert "ID (e.g. E0005) or exact folder name (e.g. E0005-pivan)" in result["message"]
    assert not list(channel.glob("create-request-*"))


def test_observe_and_revoked_diagnostics_are_secret_safe_and_never_publish(channel, main):
    code, result = main(extra=("--observe",))
    assert code == 1 and result["status"] == "not-found"
    assert not list(channel.glob("create-request-*"))
    (channel / "create-revoked.json").write_text('{"taskCreateSession":1,"revoked":true}')
    code, result = main()
    assert code == 1 and result["status"] == "unavailable"
    assert "New AI Session" in result["message"]
    assert not list(channel.glob("create-request-*"))
