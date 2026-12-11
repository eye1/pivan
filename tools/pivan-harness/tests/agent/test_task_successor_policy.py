import json
from pathlib import Path

import pytest
from task_successor_policy import FIELDS, same_directory, validate_context

WIRE = json.loads((Path(__file__).parent.parent / "fixtures/task-successor-v1.json").read_text())


def test_saved_directory_bindings_ignore_device_but_not_inode_or_malformed_values():
    assert same_directory("16777232:99", "16777233:99")
    assert not same_directory("16777232:99", "16777232:100")
    for bad in ("99", "a:99", "1:2:3", None, ""):
        assert not same_directory(bad, "1:99")


@pytest.mark.parametrize("updates,error", [
    ({}, None), ({"schemaVersion": 2}, "incompatible"), ({"extra": 2}, "incompatible"),
    ({"runId": ""}, "invalid successor context"), ({"sessionPath": None}, "invalid successor context"),
])
def test_successor_wire_context(updates, error):
    assert set(WIRE["binding"]) == FIELDS
    context = {**WIRE["binding"], **updates}
    if error:
        with pytest.raises(ValueError, match=error):
            validate_context(context)
    else:
        validate_context(context)
