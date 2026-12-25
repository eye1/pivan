from pathlib import Path

import pytest
import task_watch


def test_older_app_refuses_choices_without_publishing_a_message(monkeypatch):
    monkeypatch.setattr(task_watch, "inbox", lambda: Path("/fixture"))
    monkeypatch.setattr(task_watch, "read_record", lambda _path: {"taskSessionWatch": 1})
    monkeypatch.setattr(task_watch, "request", lambda *_args, **_kw: pytest.fail("must not publish"))
    with pytest.raises(ValueError, match="matching app/runtime upgrade"):
        task_watch.request_selection_message({"action": "message", "selection": {"thinkingLevel": "off"}})


@pytest.mark.parametrize("enabled", [False, True])
def test_choice_is_bound_to_the_native_grant_not_an_ordinary_message(monkeypatch, enabled):
    path = Path("/fixture")
    monkeypatch.setattr(task_watch, "inbox", lambda: path)
    monkeypatch.setattr(task_watch, "read_record", lambda p: {"taskMessageSelection": int(p == path / "message-selection.json")})
    calls = []
    grant = "a" * 32
    receipt = {"status": "rejected", "delivery": "withheld", "selectionStatus": "switched"}

    def request(payload, **options):
        calls.append((payload, options))
        if payload["action"] == "delegation":
            return {"status": "ok", "enabled": enabled, "grantId": grant if enabled else None}
        return receipt

    monkeypatch.setattr(task_watch, "request", request)
    payload = {"action": "message", "text": "Synthetic direction", "selection": {"thinkingLevel": "off"}}
    if enabled:
        assert task_watch.request_selection_message(payload) == receipt
        assert calls == [({"action": "delegation"}, {"directory": path}),
                         ({**payload, "coordinatorGrantId": grant}, {"directory": path, "wait": 24})]
    else:
        with pytest.raises(ValueError, match="Only an epic assistant"):
            task_watch.request_selection_message(payload)
        assert calls == [({"action": "delegation"}, {"directory": path})]
