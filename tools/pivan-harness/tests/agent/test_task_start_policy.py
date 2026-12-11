import json
from pathlib import Path

import pytest
from task_start_policy import SelectionError, parse_selection, successor_reference
from kanban_schema_runtime import validate as validate_runtime
from kanban_schema import ValidationError
from test_rh_kanban_json_validate import canonical

WIRE = json.loads((Path(__file__).parent.parent / "fixtures/task-chain-v1.json").read_text())


@pytest.mark.parametrize("reference", WIRE["valid"])
def test_schema_roundtrip(reference):
    value = canonical(successor=reference)
    validate_runtime(value, profile="active")
    validate_runtime(value, profile="terminal")
    assert json.loads(json.dumps(value))["successor"] == reference
    assert successor_reference(value) == reference


@pytest.mark.parametrize("reference", WIRE["invalid"])
def test_invalid_declaration(reference):
    with pytest.raises(ValidationError):
        validate_runtime(canonical(successor=reference), profile="terminal")
    with pytest.raises(ValueError, match="Invalid successor declaration"):
        successor_reference({"successor": reference})


@pytest.mark.parametrize("model,thinking,message,chain,expected", [
    ("missing", None, "latest", False, "nonempty provider/model"),
    ("/model", None, "latest", False, "nonempty provider/model"),
    ("provider/", None, "latest", False, "nonempty provider/model"),
    ("bad space/model", None, "latest", False, "nonempty provider/model"),
    ("provider/model", None, None, False, "operator-message immediate start"),
    (None, "high", "latest", True, "operator-message immediate start"),
    (None, "MARKER-SECRET", "latest", False, "Choose a Pi thinking level"),
])
def test_invalid_or_wrong_mode_choices(model, thinking, message, chain, expected):
    with pytest.raises(SelectionError, match=expected) as error:
        parse_selection(model, thinking, message, chain)
    assert "MARKER-SECRET" not in str(error.value)


@pytest.mark.parametrize("model,thinking,expected", [
    (None, None, {}),
    (None, "high", {"thinkingLevel": "high"}),
    ("openai/family/model+v1", None, {"model": {"provider": "openai", "id": "family/model+v1"}}),
])
def test_accepted_choices(model, thinking, expected):
    assert parse_selection(model, thinking, "latest", False) == expected
