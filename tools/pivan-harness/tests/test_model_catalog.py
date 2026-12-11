import pytest
from model_catalog import valid_result

MODEL = {"provider": "fixture", "id": "scope/model", "ref": "fixture/scope/model",
         "reasoning": True, "thinkingLevels": ["low", "high"]}


@pytest.mark.parametrize("result,accepted", [
    pytest.param({"status": "ok", "models": [MODEL], "warnings": []}, True, id="catalog"),
    pytest.param({"status": "ok", "models": [], "warnings": ["partial"]}, True, id="partial"),
    pytest.param({"status": "unavailable", "message": "Check capability"}, True, id="unavailable"),
    pytest.param({"status": "rejected", "message": "Revoked"}, True, id="rejected"),
    pytest.param({"status": "rejected", "message": []}, False, id="invalid-message"),
    pytest.param({"status": "ok", "models": [{**MODEL, "authMethod": "private"}], "warnings": []}, False, id="unexpected-private-field"),
    pytest.param({"status": "ok", "models": [{**MODEL, "ref": "wrong/ref"}], "warnings": []}, False, id="wrong-ref"),
    pytest.param({"status": "ok", "models": [{**MODEL, "reasoning": 1}], "warnings": []}, False, id="nonboolean-reasoning"),
    pytest.param({"status": "ok", "models": [{**MODEL, "thinkingLevels": [1]}], "warnings": []}, False, id="invalid-level"),
    pytest.param({"status": "ok", "models": [], "warnings": [1]}, False, id="invalid-warning"),
    pytest.param([], False, id="nonobject"),
])
def test_catalog_wire_shape(result, accepted):
    assert valid_result(result) == accepted
