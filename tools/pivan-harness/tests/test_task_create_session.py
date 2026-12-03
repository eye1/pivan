import importlib.util
import json
from pathlib import Path
import pytest

MODULE = Path(__file__).resolve().parents[1] / "runtime/agent/rh-task-create-session.py"
spec = importlib.util.spec_from_file_location("creator_request", MODULE)
creator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(creator)


@pytest.fixture
def channel(tmp_path, monkeypatch):
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(tmp_path))
    (tmp_path / "create-context.json").write_text('{"taskCreateSession":1}')
    return tmp_path


def test_defaults_preserve_idea_as_data_without_implying_implementation(channel):
    idea = 'hello `quoted` $(touch nope)\nUnicode: é'
    result = creator.request({"epicId": "E0005", "idea": idea}, "a" * 32, wait=0)
    assert result["status"] == "unknown"
    assert result["requestId"] == "a" * 32
    payload = json.loads((channel / ("create-request-" + "a" * 32 + ".json")).read_text())
    assert payload["input"] == {"epicId": "E0005", "idea": idea}
    assert not list(channel.glob("epics/*"))
    assert not (channel / "nope").exists()


def test_optimize_ci_identity_survives_immutable_request_readback_and_replay(channel):
    value = {"epicId": "E0005", "idea": "one investment\n`literal`", "taskType": "optimize-ci"}
    request_id = "f" * 32
    result = creator.request(value, request_id, wait=0)
    assert result["status"] == "unknown"
    path = channel / f"create-request-{request_id}.json"
    original = path.read_bytes()
    payload = json.loads(original)
    assert payload == {"version": 1, "id": request_id, "input": value}
    assert "autostartImplementation" not in payload["input"]
    assert creator.request(value, request_id, wait=0) == result
    assert path.read_bytes() == original
    assert len(list(channel.glob("create-request-*.json"))) == 1
    assert not list(channel.glob("epics/*"))


@pytest.mark.parametrize("task_type", ["improve-architectural-guardrails", "dependency-audit"])
def test_new_built_in_types_are_accepted(task_type, channel):
    value = {"epicId": "E0005", "idea": "one investment", "taskType": task_type}
    assert creator.request(value, "d" * 32, wait=0)["status"] == "unknown"


def test_exact_replay_returns_retained_outcome_and_changed_payload_refuses(channel):
    value = {"epicId": "E0005", "idea": "idea"}
    creator.request(value, "b" * 32, wait=0)
    outcome = {"requestId": "b" * 32, "status": "started", "creatorSessionId": "guided-create-task-request-" + "b" * 32}
    (channel / ("create-outcome-" + "b" * 32 + ".json")).write_text(json.dumps(outcome))
    assert creator.request(value, "b" * 32, wait=0) == outcome
    with pytest.raises(ValueError, match="conflicts"):
        creator.request({**value, "idea": "changed"}, "b" * 32, wait=0)


@pytest.mark.parametrize("extra", [
    {"idea": " "}, {"epicId": "foreign"}, {"unknown": True},
    {"autostartImplementation": 1}, {"implementationOverrides": {}},
    {"planningOverrides": {"arbitrary": True}},
    {"planningOverrides": {"model": {"provider": "bad value", "id": "x"}}},
    {"planningOverrides": {"thinkingLevel": []}},
    {"frictionLookbackSessions": True}, {"taskType": "friction-scan"},
    {"idea": "é" * 12001},
])
def test_invalid_input_never_publishes(extra, tmp_path, monkeypatch):
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(tmp_path))
    with pytest.raises(ValueError):
        creator.request({"epicId": "E0005", "idea": "idea", **extra}, "c" * 32, wait=0)
    assert not list(tmp_path.iterdir())


def test_independent_planning_and_implementation_choices():
    value = {"epicId": "E0005", "idea": "idea", "planningOverrides": {"thinkingLevel": "max"},
             "autostartImplementation": True, "implementationOverrides": {"model": {"provider": "openai", "id": "gpt-6-sol"}, "thinkingLevel": "off"}}
    assert creator.validate(value) == value
    assert value["planningOverrides"] != value["implementationOverrides"]


def test_no_live_capability_reports_manual_recovery(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    with pytest.raises(ValueError, match="New AI Session"):
        creator.request({"epicId": "E0005", "idea": "idea"}, "d" * 32, wait=0)


def test_capacity_and_uncorrelated_outcomes_never_imply_startup(channel):
    for index in range(64):
        (channel / f"create-request-{index:032x}.json").write_text("{}")
    with pytest.raises(ValueError, match="capacity"):
        creator.request({"epicId": "E0005", "idea": "idea"}, "e" * 32, wait=0)
    existing = "0" * 32
    (channel / f"create-request-{existing}.json").write_text(json.dumps({"version": 1, "id": existing, "input": {"epicId": "E0005", "idea": "idea"}}))
    (channel / f"create-outcome-{existing}.json").write_text('{"requestId":"foreign","status":"started"}')
    with pytest.raises(ValueError, match="Uncorrelated"):
        creator.request({"epicId": "E0005", "idea": "idea"}, existing, wait=0)


def _origin(parent, name, *, revoked=None):
    origin = parent / name
    origin.mkdir()
    (origin / "create-context.json").write_text('{"taskCreateSession":1}')
    if revoked is not None:
        (origin / "create-revoked.json").write_text(json.dumps({"taskCreateSession": 1, "revoked": True, **revoked}))
    return origin.resolve()


def test_revoked_origin_without_fresh_capability_publishes_nothing(tmp_path, monkeypatch):
    old = _origin(tmp_path, "session-old", revoked={})
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(old))
    result = creator.request({"epicId": "E0005", "idea": "idea"}, "1" * 32, wait=0)
    assert result["status"] == "unavailable" and "Nothing was published" in result["message"]
    assert not list(old.glob("create-request-*"))


def test_fresh_capability_receives_new_requests_while_old_ids_stay_in_their_origin(tmp_path, monkeypatch):
    fresh = _origin(tmp_path, "session-fresh")
    old = _origin(tmp_path, "session-old", revoked={"successor": str(fresh)})
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(old))
    value = {"epicId": "E0005", "idea": "idea"}
    original = "2" * 32
    (old / f"create-request-{original}.json").write_text(json.dumps({"version": 1, "id": original, "input": value}))
    assert creator.request(value, original, wait=0)["status"] == "unknown"
    assert not (fresh / f"create-request-{original}.json").exists()
    with pytest.raises(ValueError, match="conflicts"):
        creator.request({**value, "idea": "changed"}, original, wait=0)
    (old / f"create-outcome-{original}.json").write_text(json.dumps({"requestId": original, "status": "rejected", "message": "native"}))
    assert creator.request(value, original, wait=0, observe=True)["message"] == "native"
    assert creator.request(value, "3" * 32, wait=0)["status"] == "unknown"
    assert (fresh / ("create-request-" + "3" * 32 + ".json")).exists()
    assert not (old / ("create-request-" + "3" * 32 + ".json")).exists()


def test_observe_never_submits_and_rejects_changed_input(channel):
    value = {"epicId": "E0005", "idea": "idea"}
    assert creator.request(value, "4" * 32, wait=0, observe=True)["status"] == "not-found"
    assert not list(channel.glob("create-request-*"))
    creator.request(value, "4" * 32, wait=0)
    with pytest.raises(ValueError, match="differs"):
        creator.request({**value, "idea": "other"}, "4" * 32, wait=0, observe=True)


@pytest.mark.parametrize("successor", ["relative", "/elsewhere/session-x", "self", "loop"])
def test_invalid_successor_links_fail_closed_without_publication(tmp_path, monkeypatch, successor):
    old = _origin(tmp_path, "session-old")
    other = _origin(tmp_path, "session-other")
    link = {"self": str(old), "loop": str(other), "relative": "session-x"}.get(successor, successor)
    (old / "create-revoked.json").write_text(json.dumps({"taskCreateSession": 1, "revoked": True, "successor": link}))
    (other / "create-revoked.json").write_text(json.dumps({"taskCreateSession": 1, "revoked": True, "successor": str(old)}))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(old))
    with pytest.raises(ValueError, match="link"):
        creator.request({"epicId": "E0005", "idea": "idea"}, "5" * 32, wait=0)
    assert not list(tmp_path.glob("*/create-request-*"))


def test_unsettled_request_in_revoked_origin_stays_unknown_not_rejected(tmp_path, monkeypatch):
    old = _origin(tmp_path, "session-old")
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(old))
    value = {"epicId": "E0005", "idea": "idea"}
    creator.request(value, "6" * 32, wait=0)
    (old / "create-revoked.json").write_text('{"taskCreateSession":1,"revoked":true}')
    result = creator.request(value, "6" * 32, wait=0)
    assert result["status"] == "unknown" and "not refused" in result["message"]
