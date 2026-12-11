from contextlib import contextmanager

import pytest
import model_discovery as models
import task_channel_records as records


@pytest.mark.parametrize("native", ["timeout", "uncorrelated", "unexpected-field", "matching"])
def test_exchange_holds_slot_through_observation_and_cleanup(native, tmp_path, monkeypatch):
    monkeypatch.setattr(models, "channel_value", lambda _: str(tmp_path))
    events = []
    request = tmp_path / "models-request.json"
    outcome = tmp_path / "models-outcome.json"
    both_slots = request, outcome
    for slot in both_slots:
        slot.touch()
    result = {"status": "ok", "models": [], "warnings": []}

    @contextmanager
    def lock(channel):
        events.append("lock")
        assert all(slot.exists() for slot in both_slots)
        yield True
        assert not any(slot.exists() for slot in both_slots)
        events.append("unlock")

    def publish(path, payload, *, limit):
        assert path == request and limit == models.REQUEST_LIMIT
        assert not any(slot.exists() for slot in both_slots)
        events.append("publish")
        request.touch()
        if native != "timeout":
            outcome.touch()

    def read(path, *, limit):
        if path.name == "models-context.json":
            events.append("context")
            return {"models": 1}
        assert path == outcome and limit == models.OUTCOME_LIMIT
        events.append("outcome")
        identifier = "other" if native == "uncorrelated" else "b" * 32
        response = {**result, "secretField": "private"} if native == "unexpected-field" else result
        return {"requestId": identifier, "result": response}

    monkeypatch.setattr(models, "model_client_lock", lock)
    monkeypatch.setattr(models.uuid, "uuid4", lambda: type("Id", (), {"hex": "b" * 32})())
    monkeypatch.setattr(records, "publish", publish)
    monkeypatch.setattr(records, "read_record", read)
    actual = models.discover(wait=0)
    assert actual == (result if native == "matching" else {"status": "unknown", "message": models.RETRY})
    assert events == ["context", "context", "lock", "publish", *([] if native == "timeout" else ["outcome"]), "unlock"]
