import importlib.util
import io
import json
from pathlib import Path
import sys

import pytest
from agent.harness_kit import build_workspace, isolated_env, run
import task_create_session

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
    build_workspace(root, "E0005-pivan")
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


def test_help_requires_no_channel(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    result = run([sys.executable, str(MODULE), "--help"], check=True)
    assert result.stderr == ""


@pytest.mark.parametrize("kind", ["missing", "directory", "denied", "stdin"])
def test_input_io_names_the_resolved_path_but_not_the_os_error(kind, channel, main, tmp_path, monkeypatch):
    source = tmp_path / "inputs" / "missing.json"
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
    assert code == 1 and result["status"] == "rejected"
    assert (str(source) in result["message"]) == (kind != "stdin") and "Errno" not in result["message"]
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("status,code", [("started", 0), ("rejected", 1), ("unavailable", 1), ("uncertain", 0)])
def test_native_terminal_results_pass_through_unchanged(status, code, channel, main):
    outcome = {"requestId": REQUEST_ID, "status": status, "creatorSessionId": "fixture-creator", "message": "Native fixture result"}
    (channel / f"create-outcome-{REQUEST_ID}.json").write_text(json.dumps(outcome))
    assert main() == (code, outcome)
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE


def test_malformed_input_is_rejected_before_publication(channel, main):
    code, result = main(MALFORMED_INPUT)
    assert code == 1 and result["status"] == "rejected"
    assert not list(channel.glob("create-request-*"))


def test_public_cli_dispatch_preserves_escaped_stdin(channel, workspace):
    entry = MODULE.parents[2] / "cli.py"
    env = isolated_env({"PIVAN_TASK_START_CHANNEL": str(channel)}, workspace=workspace)
    args = [sys.executable, str(entry), "--workspace", str(workspace), "task-create-session",
            "--input", "-", "--request-id", REQUEST_ID]
    (channel / "create-context.json").write_text('{"taskCreateSession":1,"briefHint":1}')
    value = {**VALUE, "brief": 'See "billing" at a glance.'}
    raw = json.dumps({**value, "epicId": "E0005-pivan"})
    outcome = {"requestId": REQUEST_ID, "status": "started", "creatorSessionId": "fixture", "message": "Started fixture"}
    (channel / f"create-outcome-{REQUEST_ID}.json").write_text(json.dumps(outcome))
    result = run(args, input=raw, cwd=workspace, env=env, timeout=10)
    assert result.stderr == "" and SECRET not in result.stdout
    assert result.returncode == 0 and json.loads(result.stdout) == outcome
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == value
    assert not (channel / "nope").exists() and not (workspace / "nope").exists()


@pytest.mark.parametrize("epic", ["E0005-typo", "E9999"])
def test_unknown_epic_selectors_are_rejected_before_publication(epic, channel, main):
    code, result = main(json.dumps({**VALUE, "epicId": epic}).encode())
    assert code == 1 and result["status"] == "rejected"
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("kind,actions", [
    ("epic", ("ID (e.g. E0005) or exact folder name (e.g. E0005-pivan)",)),
    ("input-json", ("json.dumps", "line 1, column 17", "No request published")),
    ("channel", ("New AI Session → Create task",)),
    ("slug", ("upgrade app/runtime together or omit slug",)),
    ("brief", ("upgrade app/runtime together or omit brief",)),
    ("retained-conflict", ("exact request ID and unchanged input", "Never blindly retry with a new ID")),
])
def test_operator_wording(kind, actions, channel, main, monkeypatch):
    raw = json.dumps(VALUE).encode()
    if kind == "epic":
        raw = json.dumps({**VALUE, "epicId": "E9999"}).encode()
    elif kind == "input-json":
        raw = MALFORMED_INPUT
    elif kind == "channel":
        monkeypatch.delenv("PIVAN_TASK_START_CHANNEL")
    elif kind in {"slug", "brief"}:
        raw = json.dumps({**VALUE, kind: "billing"}).encode()
    elif kind == "retained-conflict":
        (channel / f"create-request-{REQUEST_ID}.json").write_bytes(b"{")
    code, result = main(raw)
    assert code == 1
    assert all(action in result["message"] for action in actions)


@pytest.mark.parametrize("extra", [("--input", "-"), ("--request-id", REQUEST_ID), ("--observe",)])
def test_questionnaire_rejects_submission_and_observation_flags(extra, monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", [str(MODULE), "--questionnaire", *extra])
    with pytest.raises(SystemExit) as error:
        creator.main()
    assert error.value.code == 2
    assert capsys.readouterr().out == ""


def test_questionnaire_falls_back_and_omits_stated_choices(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", [str(MODULE), "--questionnaire", "--omit", "planning-model", "--omit", "autostart"])
    monkeypatch.setattr(creator, "discover", lambda **_: {"status": "unavailable", "message": "No live model catalog."})
    assert creator.main() == 0
    result = capsys.readouterr()
    assert result.err == "No live model catalog.\n"
    questions = json.loads(result.out)["questions"]
    assert [question["id"] for question in questions] == ["implementationModel"]
    assert questions[0]["options"] == [{"value": "app-default", "label": "App default"}]
    assert questions[0]["allowOther"] is True


@pytest.mark.parametrize("omit_autostart", [False, True])
def test_skipping_both_model_questions_does_not_discover_or_read_history(monkeypatch, capsys, omit_autostart):
    args = [str(MODULE), "--questionnaire", "--omit", "planning-model", "--omit", "implementation-model"]
    if omit_autostart:
        args += ["--omit", "autostart"]
    monkeypatch.setattr(sys, "argv", args)
    monkeypatch.setattr(creator, "discover", lambda **_: pytest.fail("No catalog was needed"))
    assert creator.main() == 0
    result = capsys.readouterr()
    if omit_autostart:
        assert result.out == ""
    else:
        assert result.err == ""
        assert [q["id"] for q in json.loads(result.out)["questions"]] == ["autostart"]


def test_implementation_group_offers_dont_start_before_models(monkeypatch, capsys):
    monkeypatch.setattr(sys, "argv", [str(MODULE), "--questionnaire"])
    monkeypatch.setattr(creator, "discover", lambda **_: {"status": "ok", "models": [], "warnings": []})
    assert creator.main() == 0
    implementation = json.loads(capsys.readouterr().out)["questions"][1]
    assert implementation["id"] == "implementation"
    assert [option["value"] for option in implementation["options"]] == ["no-start", "app-default"]


@pytest.mark.parametrize(("warning", "recent"), [(None, False), ("Some task records are refreshing.", True)])
def test_questionnaire_requests_task_choices_once_for_both_rows(monkeypatch, capsys, warning, recent):
    monkeypatch.setattr(sys, "argv", [str(MODULE), "--questionnaire"])
    calls = []

    def discover(*, recent_task_models):
        calls.append(recent_task_models)
        models = [{"provider": "fixture", "id": "worker", "ref": "fixture/worker"}] if recent else []
        return {"status": "ok", "models": models, "warnings": [warning] if warning else []}

    monkeypatch.setattr(creator, "discover", discover)
    assert creator.main() == 0
    assert calls == [True]
    result = capsys.readouterr()
    assert result.err == (f"{warning}\n" if warning else "")
    expected = ["app-default"] + (["fixture/worker"] if recent else [])
    planning, implementation = json.loads(result.out)["questions"]
    assert [option["value"] for option in planning["options"]] == expected
    assert [option["value"] for option in implementation["options"]] == ["no-start", *expected]
    assert planning["allowOther"] and implementation["allowOther"]


@pytest.mark.parametrize("known", [True, False])
def test_manual_ref_can_select_a_catalog_model_without_recent_usage(channel, main, monkeypatch, known):
    monkeypatch.setattr(creator, "discover", lambda **_: pytest.fail("Submission never requests recent choices"))
    provider, model_id = "provider/nested", "model-2"
    ref = f"{provider}/{model_id}"
    models = [{"provider": provider, "id": model_id, "ref": ref}] if known else []
    monkeypatch.setattr(task_create_session, "discover", lambda: {"status": "ok", "models": models})
    outcome = {"requestId": REQUEST_ID, "status": "started", "creatorSessionId": "fixture-creator"}
    (channel / f"create-outcome-{REQUEST_ID}.json").write_text(json.dumps(outcome))
    value = {**VALUE, "planningOverrides": {"model": ref}}
    code, result = main(json.dumps(value).encode())
    if known:
        assert (code, result) == (0, outcome)
        wire = json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"]
        assert wire == {**value, "planningOverrides": {"model": {"provider": provider, "id": model_id}}}
    else:
        assert code == 1 and result["status"] == "rejected"
        assert ref not in result["message"]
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


def test_operator_wording_for_help(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    result = run([sys.executable, str(MODULE), "--help"], check=True)
    for guidance in ("optional slug", "Pass a proposed slug", "guided Create can refine it", "optional brief",
                     "not creator context", "epic ID (E0005) or exact folder name (E0005-pivan)"):
        assert guidance in result.stdout
