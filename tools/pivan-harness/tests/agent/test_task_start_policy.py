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
    with pytest.raises(ValueError):
        successor_reference({"successor": reference})


@pytest.mark.parametrize("model,thinking,chain", [
    ("missing", None, False),
    ("/model", None, False),
    ("provider/", None, False),
    ("bad space/model", None, False),
    (None, "high", True),
    (None, "MARKER-SECRET", False),
])
def test_invalid_or_wrong_mode_choices(model, thinking, chain):
    with pytest.raises(SelectionError) as error:
        parse_selection(model, thinking, chain)
    assert "MARKER-SECRET" not in str(error.value)


@pytest.mark.parametrize("model,thinking,expected", [
    (None, None, {}),
    (None, "high", {"thinkingLevel": "high"}),
    ("openai/family/model+v1", None, {"model": {"provider": "openai", "id": "family/model+v1"}}),
])
def test_accepted_choices(model, thinking, expected):
    assert parse_selection(model, thinking, False) == expected
