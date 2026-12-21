import json

import pytest
import task_create_session as creator
import task_channel_records as records
from agent.harness_kit import build_epic, build_workspace
from task_create_input import LIMIT

SECRET = "SENSITIVE_IDEA_PATH_CAPABILITY_SENTINEL"
REQUEST_ID = "f" * 32
VALUE = {"epicId": "E0005", "idea": 'escaped\n"quotes" \\ é `x` $(touch nope)'}


@pytest.fixture(autouse=True)
def workspace(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    build_workspace(root, "E0005-pivan")
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    return root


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


def test_creator_subscription_opt_out_is_part_of_exact_reconciliation(channel):
    (channel / "create-context.json").write_text('{"taskCreateSession":1,"watchHint":1}')
    first = creator.request(VALUE, REQUEST_ID, wait=0, no_subscribe=True)
    payload = json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())
    assert payload["noSubscribe"] is True
    assert creator.request(VALUE, REQUEST_ID, observe=True, no_subscribe=True) == first
    with pytest.raises(creator.LocalError, match="differs"):
        creator.request(VALUE, REQUEST_ID, observe=True)


@pytest.mark.parametrize("slug", [None, "a", "billing-r2", "9" * 64])
def test_optional_slug_survives_as_data_except_null_is_omitted(channel, slug):
    (channel / "create-context.json").write_text('{"taskCreateSession":1,"slugHint":1}')
    value = {"epicId": "E0005", "idea": "unchanged idea", "slug": slug}
    request_id = "a" * 32
    assert creator.request(value, request_id, wait=0)["status"] == "unknown"
    payload = json.loads((channel / f"create-request-{request_id}.json").read_text())
    expected = value if slug is not None else {"epicId": "E0005", "idea": "unchanged idea"}
    assert payload["input"] == expected


def test_older_app_accepts_no_hint_but_rejects_hint_before_writing(channel):
    value = {"epicId": "E0005", "idea": "idea"}
    with pytest.raises(creator.LocalError, match="upgrade app/runtime together or omit slug"):
        creator.request({**value, "slug": "billing"}, "a" * 32, wait=0)
    assert not list(channel.glob("create-request-*"))
    assert creator.request({**value, "slug": None}, "a" * 32, wait=0)["status"] == "unknown"


def test_older_app_refuses_brief_without_submitting_but_accepts_omission(channel):
    with pytest.raises(creator.LocalError, match="upgrade app/runtime together or omit brief. Nothing was submitted"):
        creator.request({**VALUE, "brief": "Keep billing readable."}, REQUEST_ID, wait=0)
    assert not list(channel.glob("create-request-*"))
    assert creator.request(VALUE, REQUEST_ID, wait=0)["status"] == "unknown"


def test_brief_is_part_of_exact_reconciliation_even_without_the_capability(channel):
    context = channel / "create-context.json"
    context.write_text('{"taskCreateSession":1,"briefHint":1}')
    value = {**VALUE, "brief": "Make billing easier to scan."}
    result = creator.request(value, REQUEST_ID, wait=0)
    path = channel / f"create-request-{REQUEST_ID}.json"
    original = path.read_bytes()
    context.write_text('{"taskCreateSession":1}')
    assert creator.request(value, REQUEST_ID, wait=0) == result
    assert creator.request(value, REQUEST_ID, observe=True) == result
    with pytest.raises(creator.LocalError, match="conflicts"):
        creator.request({**value, "brief": "A different brief."}, REQUEST_ID, wait=0)
    with pytest.raises(creator.LocalError, match="differs"):
        creator.request(VALUE, REQUEST_ID, observe=True)
    assert path.read_bytes() == original


@pytest.mark.parametrize("task_type", ["optimize-ci", "remove-dormant-code", "improve-architectural-guardrails", "dependency-audit"])
def test_built_in_type_identity_survives_immutable_request_readback_and_replay(channel, task_type):
    value = {"epicId": "E0005", "idea": "one investment\n`literal`", "taskType": task_type}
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


@pytest.mark.parametrize("epic,alternate", [("E0005", "E0005-pivan"), ("E0005-pivan", "E0005")])
def test_exact_replay_returns_retained_outcome_and_changed_payload_refuses(channel, epic, alternate):
    value = {"epicId": epic, "idea": "idea"}
    request_id = "b" * 32
    path = channel / f"create-request-{request_id}.json"
    assert creator.request(value, request_id, wait=0)["status"] == "unknown"
    original = path.read_bytes()
    assert json.loads(original)["input"] == {**value, "epicId": "E0005"}
    outcome = {"requestId": request_id, "status": "started", "creatorSessionId": "guided-create-task-request-" + request_id}
    (channel / f"create-outcome-{request_id}.json").write_text(json.dumps(outcome))
    for selection in (epic, alternate):
        same = {**value, "epicId": selection}
        assert creator.request(same, request_id, wait=0) == outcome
        assert creator.request(same, request_id, observe=True) == outcome
    with pytest.raises(creator.LocalError, match="conflicts"):
        creator.request({**value, "idea": "changed"}, request_id, wait=0)
    with pytest.raises(creator.LocalError, match="differs"):
        creator.request({**value, "idea": "changed"}, request_id, observe=True)
    assert path.read_bytes() == original


def test_epic_lookup_falls_back_to_current_directory(channel, workspace, monkeypatch):
    monkeypatch.delenv("PIVAN_WORKSPACE_ROOT")
    monkeypatch.chdir(workspace)
    assert creator.request({**VALUE, "epicId": "E0005-pivan"}, REQUEST_ID, wait=0)["status"] == "unknown"
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE


@pytest.mark.parametrize("epic", ["E0005", "E0005-pivan", "E0006", "E0006-link", "E0007-file"])
def test_ambiguous_or_non_directory_epics_publish_nothing(channel, workspace, epic):
    epics = workspace / "epics"
    build_epic(workspace, "E0005-other")
    (epics / "E0006-link").symlink_to(epics / "E0005-pivan", target_is_directory=True)
    (epics / "E0007-file").touch()
    with pytest.raises(creator.LocalError):
        creator.request({**VALUE, "epicId": epic}, REQUEST_ID, wait=0)
    assert not list(channel.glob("create-request-*"))


def test_two_refs_use_one_catalog_and_the_longest_exact_provider(channel, monkeypatch):
    calls = []

    def discover():
        calls.append(True)
        return {"status": "ok", "models": [
            {"provider": "vendor", "id": "sub/planner", "ref": "vendor/sub/planner"},
            {"provider": "vendor/sub", "id": "planner", "ref": "vendor/sub/planner"},
            {"provider": "vendor", "id": "worker", "ref": "vendor/worker"},
        ]}

    monkeypatch.setattr(creator, "discover", discover)
    value = {**VALUE, "autostartImplementation": True,
             "planningOverrides": {"model": "vendor/sub/planner", "thinkingLevel": "high"},
             "implementationOverrides": {"model": "vendor/worker"}}
    expected = {**value, "planningOverrides": {"model": {"provider": "vendor/sub", "id": "planner"}, "thinkingLevel": "high"},
                "implementationOverrides": {"model": {"provider": "vendor", "id": "worker"}}}
    result = creator.request(value, REQUEST_ID, wait=0)
    assert result["status"] == "unknown"
    path = channel / f"create-request-{REQUEST_ID}.json"
    assert json.loads(path.read_text())["input"] == expected
    assert creator.request(expected, REQUEST_ID, observe=True) == result
    assert calls == [True]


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


@pytest.mark.parametrize("stage", ["context", "inspection", "publication", "after-publication", "outcome"])
def test_transport_failures_keep_effect_order_and_report_uncertainty(stage, monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(creator, "channel_value", lambda _: str(tmp_path))

    def effect(step):
        calls.append(step)
        if step == stage:
            raise OSError(5, SECRET)

    def read_record(path, **kwargs):
        if path.name == "create-context.json":
            effect("context")
            return {"taskCreateSession": 1}
        effect("outcome")

    def count(path):
        effect("inspection")
        return 0

    def publish(path, payload, **kwargs):
        effect("publication")
        path.write_text(json.dumps(payload))
        effect("after-publication")

    monkeypatch.setattr(records, "read_record", read_record)
    monkeypatch.setattr(records, "publish", publish)
    monkeypatch.setattr(creator, "request_count", count)
    (tmp_path / f"create-outcome-{REQUEST_ID}.json").touch()
    with pytest.raises(creator.LocalError) as error:
        creator.request(VALUE, REQUEST_ID, wait=0)
    message = str(error.value)
    assert SECRET not in message
    if stage in {"publication", "after-publication", "outcome"}:
        assert "publication" in message
        assert "exact request ID and unchanged input" in message
        assert "Never blindly retry with a new ID" in message
        assert "No request published" not in message
    else:
        assert stage in message
    order = ["context", "context", "inspection", "publication", "after-publication", "outcome"]
    assert calls == order[:order.index(stage) + 1]
    assert (tmp_path / f"create-request-{REQUEST_ID}.json").exists() == (stage in {"after-publication", "outcome"})


@pytest.mark.parametrize("raw", [b"{" + SECRET.encode(), b"\xff" + SECRET.encode(), b"[]", b" " * (LIMIT + 1)])
def test_private_context_corruption_is_not_caller_json(raw, channel):
    (channel / "create-context.json").write_bytes(raw)
    with pytest.raises(creator.LocalError) as error:
        creator.request(VALUE, REQUEST_ID, wait=0)
    message = str(error.value)
    assert SECRET not in message
    assert "channel context read failed" in message
    assert "invalid input JSON" not in message
    assert not list(channel.glob("create-request-*"))


@pytest.mark.parametrize("raw", [b"{" + SECRET.encode(), b"\xff" + SECRET.encode(), b"[]", b'{"requestId":"foreign"}', b" " * (LIMIT + 1)])
def test_private_outcome_corruption_retains_exact_request_recovery(raw, channel):
    (channel / f"create-outcome-{REQUEST_ID}.json").write_bytes(raw)
    with pytest.raises(creator.LocalError) as error:
        creator.request(VALUE, REQUEST_ID, wait=0)
    message = str(error.value)
    assert SECRET not in message
    assert "outcome" in message
    assert "exact request ID and unchanged input" in message
    assert "invalid input JSON" not in message
    assert (channel / f"create-request-{REQUEST_ID}.json").exists()


@pytest.mark.parametrize("raw", [b"{" + SECRET.encode(), b"\xff" + SECRET.encode()])
def test_corrupt_retained_request_is_not_caller_json(raw, channel):
    path = channel / f"create-request-{REQUEST_ID}.json"
    path.write_bytes(raw)
    with pytest.raises(creator.LocalError) as error:
        creator.request(VALUE, REQUEST_ID, wait=0)
    message = str(error.value)
    assert SECRET not in message
    assert "publication failed or conflicts" in message
    assert "exact request ID and unchanged input" in message
    assert path.read_bytes() == raw


@pytest.mark.parametrize("kind,expected", [
    ("missing", "Creator request unavailable"),
    ("unsupported", "Unsupported creator capability"),
    ("absent", "channel access failed"),
    ("relative", "Invalid creator channel"),
    ("symlink", "Invalid creator channel"),
])
def test_capability_failures_remain_distinct(kind, expected, channel, monkeypatch, tmp_path):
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
    with pytest.raises(creator.LocalError, match=expected) as error:
        creator.request(VALUE, REQUEST_ID, wait=0)
    assert SECRET not in str(error.value)
    assert not list(channel.glob("create-request-*"))


def test_directory_fsync_failure_after_link_retains_request(channel, monkeypatch):
    import stat
    fsync = records.os.fsync

    def fail_directory(fd):
        if stat.S_ISDIR(records.os.fstat(fd).st_mode):
            raise OSError(5, SECRET, str(channel))
        return fsync(fd)

    monkeypatch.setattr(records.os, "fsync", fail_directory)
    with pytest.raises(creator.LocalError, match="publication may have occurred") as error:
        creator.request(VALUE, REQUEST_ID, wait=0)
    assert "exact request ID" in str(error.value) and SECRET not in str(error.value)
    assert json.loads((channel / f"create-request-{REQUEST_ID}.json").read_text())["input"] == VALUE
