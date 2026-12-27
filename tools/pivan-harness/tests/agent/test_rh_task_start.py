from concurrent.futures import ThreadPoolExecutor
import io
import json
from pathlib import Path
import runpy
import sys
import time
from types import SimpleNamespace

import pytest
from atomic_write import write_atomic
from harness_kit import build_task, build_workspace, channel, cli, isolated_env, scheduler_record
from task_start_policy import SelectionError, parse_selection

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


@pytest.fixture
def start(monkeypatch):
    shell = runpy.run_path(str(AGENT / "rh-task-start.py"))["main"]
    return shell, shell.__globals__


def test_unauthorized_start_does_not_change_recorded_worker(tmp_path):
    epic = build_workspace(tmp_path, "E0005-test")
    task = build_task(epic / "T0951-ready", status="🟡 In progress", lock_owner="fixture-worker",
                      metadata={"scheduler": scheduler_record(runState="running", runId="fixture-run",
                                                              piSession="fixture-session")})
    before = {str(p.relative_to(tmp_path)): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    env = isolated_env({"PYTHONDONTWRITEBYTECODE": "1"}, workspace=tmp_path)
    result = cli(AGENT.parents[1] / "cli.py", "--workspace", tmp_path, "task-start", task, env=env, timeout=10)
    assert result.returncode == 1 and result.stderr == ""
    payload = result.json
    assert payload["status"] == "rejected"
    assert "Only an epic assistant" in payload["message"]
    assert "fixture-worker" not in result.stdout and str(tmp_path) not in result.stdout
    assert {str(p.relative_to(tmp_path)): p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()} == before
    assert not list(tmp_path.rglob("request-*.json"))


@pytest.mark.parametrize("model,thinking,chain,action", [
    ("missing", None, False, "nonempty provider/model"),
    (None, "invalid", False, "Choose a Pi thinking level"),
    ("provider/model", None, True, "not chain actions"),
])
def test_selection_refusal_explains_how_to_fix_input(model, thinking, chain, action):
    with pytest.raises(SelectionError, match=action):
        parse_selection(model, thinking, chain)


@pytest.mark.parametrize("error", [ValueError("MARKER-SECRET"), KeyError("MARKER-SECRET"), TypeError("MARKER-SECRET"), OSError("MARKER-SECRET")])
@pytest.mark.parametrize("operator", [False, True])
def test_unclassified_errors_never_echo_private_text(monkeypatch, capsys, error, operator, start):
    main, shell = start
    def fail(*args, **kwargs):
        raise error
    monkeypatch.setitem(shell, "delegated_request", fail)
    monkeypatch.setitem(shell, "request", fail)
    monkeypatch.setattr(sys, "argv", ["task-start", "/unused"] + (["--operator-message", "latest"] if operator else []))
    assert main() == 1
    captured = capsys.readouterr()
    assert "MARKER-SECRET" not in captured.out + captured.err
    assert captured.err == ""
    result = json.loads(captured.out)
    assert result["status"] == "rejected"


@pytest.mark.parametrize("resume", [False, True])
@pytest.mark.parametrize("grant,capability", [(False, False), (True, False), (True, True)])
def test_coordinator_choices_require_a_grant_and_capability(monkeypatch, capsys, start, tmp_path, resume, grant, capability):
    from task_start import delegated_request

    main, shell = start
    calls = []
    adapters = delegated_request.__globals__
    directory = tmp_path / "session-watch-v1"
    context = {"coordinatorStart": 1, "startSelection": 1}
    if capability:
        context["coordinatorSelection"] = 1
    monkeypatch.setitem(adapters, "watch_inbox", lambda: directory)
    monkeypatch.setitem(adapters, "read_record", lambda _path: context)
    monkeypatch.setitem(adapters, "watch_request", lambda *_args, **_kwargs: {
        "status": "ok", "enabled": grant, "grantId": "f" * 32 if grant else None,
    })
    def submit(*args, **kwargs):
        calls.append((args, kwargs))
        return {"status": "started"}
    monkeypatch.setitem(adapters, "submit", submit)
    monkeypatch.setitem(shell, "handoff", lambda *_: pytest.fail("must not fall back"))
    monkeypatch.setattr(sys, "argv", ["task-start", "/canonical", "--model", "fixture/model", "--thinking-level", "high"] + (["--resume"] if resume else []))
    accepted = grant and capability
    assert main() == (0 if accepted else 1)
    assert json.loads(capsys.readouterr().out)["status"] == ("started" if accepted else "rejected")
    if accepted:
        assert calls == [((tmp_path, context, Path("/canonical"), "resume" if resume else "start", 15,
                           {"model": {"provider": "fixture", "id": "model"}, "thinkingLevel": "high"}, False),
                          {"grant_id": "f" * 32, "review_request": None})]
    else:
        assert calls == []


@pytest.mark.parametrize("status", ["unknown", "claimed", "launching", "started", "rejected", "skipped"])
def test_operator_message_results_and_exit_semantics_unchanged(monkeypatch, capsys, status, start):
    main, shell = start
    result = {"status": status, "message": "native result"}
    calls = []
    def request(*args):
        calls.append(args)
        return result
    monkeypatch.setitem(shell, "request", request)
    monkeypatch.setattr(sys, "argv", ["task-start", "/canonical", "--operator-message", "latest"])
    assert main() == (1 if status == "rejected" else 0)
    assert json.loads(capsys.readouterr().out) == result
    assert calls == [(Path("/canonical"), "latest", "start")]


@pytest.mark.parametrize("args,stdin,message", [
    (["--review"], b"Do it", None),
    (["--friction", "--stdin"], b"Do it", None),
    (["--stdin"], b"Do it", None),
    (["--review", "--stdin", "--resume"], b"Do it", None),
    (["--review", "--stdin"], b"  \n", "original request on stdin"),
    (["--review", "--stdin"], b"x" * 8193, "original request on stdin"),
    (["--review", "--stdin"], b"\xff", "valid UTF-8"),
])
def test_review_refuses_option_conflicts_and_unusable_requests(monkeypatch, capsys, start, args, stdin, message):
    main, shell = start
    for name in ("request", "delegated_request", "handoff"):
        monkeypatch.setitem(shell, name, lambda *_a, **_k: pytest.fail("must not publish"))
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(stdin)))
    monkeypatch.setattr(sys, "argv", ["task-start", "/canonical", *args])
    if message is None:
        with pytest.raises(SystemExit):
            main()
    else:
        assert main() == 1
        assert message in json.loads(capsys.readouterr().out)["message"]


@pytest.mark.parametrize("operator,capability,grant", [
    (True, True, False), (True, False, False), (False, True, True), (False, False, True), (False, True, False),
])
@pytest.mark.parametrize("action", ["review", "friction"])
def test_side_session_publishes_only_with_authority(
        monkeypatch, capsys, start, tmp_path, operator, capability, grant, action):
    from task_start import delegated_request

    main, shell = start
    adapters = delegated_request.__globals__
    context = {"coordinatorStart": 1, "startSelection": 1, "coordinatorSelection": 1, "workspaceRoot": str(tmp_path)}
    if capability:
        context["review"] = 1
    task = build_task(build_workspace(tmp_path, "E0005-test") / "T0951-ready", status="✅ Done")
    monkeypatch.setitem(adapters, "context", lambda: (tmp_path, context))
    monkeypatch.setitem(adapters, "watch_inbox", lambda: tmp_path / "session-watch-v1")
    monkeypatch.setitem(adapters, "read_record", lambda path: context if path.name == "start-context.json" else {"id": "a" * 64})
    monkeypatch.setitem(adapters, "watch_request", lambda *_a, **_k: {
        "status": "ok", "enabled": grant, "grantId": "f" * 32 if grant else None,
    })
    published = []
    monkeypatch.setitem(adapters, "publish", lambda _path, payload, **_k: published.append(payload))
    monkeypatch.setitem(adapters, "time", SimpleNamespace(monotonic=iter((0, 99)).__next__))
    monkeypatch.setitem(shell, "handoff", lambda *_: pytest.fail("must not fall back"))
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(b"Make it faster\n")))
    monkeypatch.setattr(sys, "argv", ["task-start", str(task), f"--{action}"]
                        + (["--stdin"] if action == "review" else [])
                        + (["--operator-message", "latest"] if operator else []))
    accepted = (action == "friction" or capability) and (operator or grant)
    assert main() == (0 if accepted else 1)
    result = json.loads(capsys.readouterr().out)
    if accepted:
        assert result["status"] == "unknown"
        [payload] = published
        assert (payload["action"], payload["snapshot"]) == (action, [])
        assert payload.get("reviewRequest") == ("Make it faster\n" if action == "review" else None)
        assert ("operatorMessageId" in payload) is operator
    else:
        assert result["status"] == "rejected" and published == []
