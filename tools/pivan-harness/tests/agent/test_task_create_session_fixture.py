import json
from pathlib import Path

import pytest


def unexpected_steer():
    pytest.fail("This fixture prompt does not hold a turn for steering")


@pytest.mark.parametrize("idea_block", [
    "Operator's rough idea:\nFixture ticket",
    "### Operator additions — rough idea from creation dialog\n\nFixture ticket\n\nEnd of operator additions.",
])
def test_actual_guided_prompt_opens_fixture_questionnaire(tmp_path, monkeypatch, idea_block):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "fixtures"))
    import task_create_session_rpc_driver as driver
    monkeypatch.setattr(driver, "pending_prompt", None)
    events = []
    prompt = "# Guided task creation\n\n" + idea_block
    driver.handle(tmp_path, tmp_path, prompt, events.append, tmp_path / "creator.jsonl", {"id": "smoke"}, "medium", unexpected_steer)
    assert driver.pending_prompt == prompt
    assert json.loads((tmp_path / "creators.jsonl").read_text())["autostart"] is False
    assert "Create fixture ticket" in json.dumps(events)


def test_ordinary_caller_prompt_does_not_become_guided_creation(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "fixtures"))
    import task_create_session_rpc_driver as driver
    monkeypatch.setattr(driver, "pending_prompt", None)
    events = []
    driver.handle(tmp_path, tmp_path, "hello", events.append, tmp_path / "caller.jsonl", {"id": "smoke"}, "medium", unexpected_steer)
    assert driver.pending_prompt is None
    assert not (tmp_path / "creators.jsonl").exists()
    assert "Caller ready" in json.dumps(events)
