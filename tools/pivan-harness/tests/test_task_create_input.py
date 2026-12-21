import json

import pytest
from creator_slug import SLUG_ERROR, valid_slug
from task_create_input import LIMIT, LocalError, decode_input, request_payload, validate_request_input

SECRET = "SENSITIVE_IDEA_PATH_CAPABILITY_SENTINEL"
REQUEST_ID = "f" * 32
VALUE = {"epicId": "E0005", "idea": 'escaped\n"quotes" \\ é `x` $(touch nope)'}

MALFORMED = [
    ('{"epicId":"E0005","idea":"' + SECRET + '\nliteral"}').encode(),
    ('{"idea":"' + SECRET).encode(),
    ('{"idea" "' + SECRET + '"}').encode(),
    ('{"idea":"' + SECRET + '" "epicId":"E0005"}').encode(),
    ('{"idea":"' + SECRET + '"').encode(),
    ('["' + SECRET + '"').encode(),
    b"", b"{} {}", b"{bad}", b'{"idea":"bad\\q"}', b'{"idea":"\\uZZZZ"}',
]


def validated(value, request_id=REQUEST_ID):
    return validate_request_input(value, request_id, valid_slug=valid_slug, slug_error=SLUG_ERROR)


@pytest.mark.parametrize("raw", MALFORMED)
def test_syntax_diagnostics_are_local_and_actionable(raw):
    with pytest.raises(LocalError) as caught:
        decode_input(raw)
    message = str(caught.value)
    assert SECRET not in message
    assert "invalid input JSON" in message
    with pytest.raises(json.JSONDecodeError) as error:
        json.loads(raw)
    assert f"line {error.value.lineno}, column {error.value.colno}" in message
    assert "json.dumps" in message and "validate" in message
    assert "No request published" in message
    assert "upgrade" not in message and "manual Create" not in message
    assert len(message) < 600


@pytest.mark.parametrize("raw,category", [
    (b'{"idea":"' + SECRET.encode() + b'\xff"}', "encoding"),
    (SECRET.encode() + b" " * LIMIT, "size"),
    (b"[" * 16000 + b"]" * 16000, "decoding limit"),
    (b"1" * 5000, "decoding limit"),
])
def test_non_syntax_input_failures_are_bounded(raw, category):
    with pytest.raises(LocalError) as error:
        decode_input(raw)
    assert SECRET not in str(error.value)
    assert category in str(error.value)
    assert "No request published" in str(error.value) or "no request published" in str(error.value)


@pytest.mark.parametrize("epic", ["E0005", "E0005-pivan"])
def test_epic_selector_normalizes_without_mutating_input(epic):
    value = {**VALUE, "epicId": epic}
    assert validated(value) == VALUE
    assert value["epicId"] == epic


@pytest.mark.parametrize("value,expected", [
    ([], "only documented fields"),
    ({**VALUE, "unknown": SECRET}, "only documented fields"),
    ({**VALUE, "epicId": SECRET}, "ID (e.g. E0005) or exact folder name (e.g. E0005-pivan)"),
    ({**VALUE, "idea": " "}, "idea must be nonblank"),
    ({**VALUE, "idea": "é" * 12001}, "24000 UTF-8 bytes"),
    ({**VALUE, "autostartImplementation": 1}, "must be Boolean"),
    ({**VALUE, "implementationOverrides": {}}, "requires explicit autostartImplementation"),
    ({**VALUE, "planningOverrides": {"unknown": SECRET}}, "Invalid planningOverrides shape"),
    ({**VALUE, "idea": "\ud800"}, "text must be valid UTF-8"),
])
def test_fixed_semantic_diagnostics_are_not_syntax_errors(value, expected):
    with pytest.raises(LocalError) as error:
        validated(value)
    assert SECRET not in str(error.value)
    assert expected in str(error.value)
    assert "Local input validation failed" in str(error.value)
    assert "invalid input JSON" not in str(error.value)


@pytest.mark.parametrize("extra", [
    {"idea": " "}, {"epicId": "E0005-"}, {"epicId": "E0005-pivan/.."},
    {"epicId": "E0005-pivan\n"}, {"epicId": 5}, {"unknown": True},
    {"autostartImplementation": 1}, {"implementationOverrides": {}},
    {"planningOverrides": {"arbitrary": True}},
    {"planningOverrides": {"model": {"provider": "bad value", "id": "x"}}},
    {"planningOverrides": {"thinkingLevel": []}},
    {"frictionLookbackSessions": True}, {"taskType": "friction-scan"},
    {"idea": "é" * 12001},
])
def test_additional_invalid_input(extra):
    with pytest.raises(LocalError):
        validated({"epicId": "E0005", "idea": "idea", **extra})


@pytest.mark.parametrize("slug", ["", "UPPER", "-edge", "edge-", "double--hyphen", "private_value", "å", "word\n", "x" * 65, 42])
def test_invalid_slug_does_not_echo_value(slug):
    with pytest.raises(LocalError) as error:
        validated({"epicId": "E0005", "idea": "idea", "slug": slug})
    assert str(error.value) == "Local input validation failed: " + SLUG_ERROR


@pytest.mark.parametrize("brief", [None, "Keep <billing> readable.", "é" * 160])
def test_optional_brief_preserves_literal_data_or_normalizes_null(brief):
    value = {**VALUE, "brief": brief}
    assert validated(value) == (VALUE if brief is None else value)
    assert value["brief"] == brief


@pytest.mark.parametrize("brief", [42, {}, "", "\u2003", f"{SECRET}\nnext", "word\tmore", "word\x7fmore",
                                   "word\x85more", "word\u2028next", "word\u2029next", "é" * 161])
def test_invalid_brief_is_rejected_without_echoing_input(brief):
    with pytest.raises(LocalError, match="brief must be nonblank") as error:
        validated({**VALUE, "brief": brief})
    assert SECRET not in str(error.value)


def test_independent_planning_and_implementation_choices():
    value = {"epicId": "E0005", "idea": "idea", "planningOverrides": {"thinkingLevel": "max"},
             "autostartImplementation": True, "implementationOverrides": {"model": {"provider": "openai", "id": "gpt-6-sol"}, "thinkingLevel": "off"}}
    assert validated(value) == value
    assert value["planningOverrides"] != value["implementationOverrides"]


def test_bom_and_envelope_size_are_independent():
    assert decode_input(b"\xef\xbb\xbf" + json.dumps(VALUE).encode()) == VALUE
    value = validated({**VALUE, "idea": "é" * 6000})
    with pytest.raises(LocalError, match="Creation request exceeds 32768"):
        request_payload(value, REQUEST_ID)


def test_arbitrary_decoder_reason_is_not_echoed(monkeypatch):
    def fail(*args, **kwargs):
        raise json.JSONDecodeError(SECRET, SECRET, 0)

    monkeypatch.setattr(json, "loads", fail)
    with pytest.raises(LocalError, match="invalid JSON syntax") as error:
        decode_input(b"{}")
    assert SECRET not in str(error.value)
