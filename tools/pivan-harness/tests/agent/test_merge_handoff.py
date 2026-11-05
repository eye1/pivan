"""Stale/mixed participant handoffs are readable history, never new effects."""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from test_exact_merge_delegation import queued, mod, seed, stored, control


@pytest.mark.parametrize("support", [None, 1])
@pytest.mark.parametrize("action", ["grant", "handoff"])
def test_cli_refuses_before_channel_or_submission_even_with_old_capability(queued, monkeypatch, support, action):
    path, request, _ = queued
    channel = path.parents[3] / "channel"
    channel.mkdir()
    (channel / "start-context.json").write_text(json.dumps({"schemaVersion": 1, "mergeHandoff": support}))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    spec = importlib.util.spec_from_file_location("task_merge_cli", Path(mod.__file__).with_name("rh-task-merge.py"))
    cli = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cli)
    args = SimpleNamespace(task=path.parent, action=action, request_id=request["requestId"])
    before = path.read_bytes()
    with pytest.raises(ValueError, match="retired"): cli.submit(args)
    assert list(channel.glob("*-request-*")) == [] and path.read_bytes() == before


def test_shared_v2_wire_remains_strict_and_opaque_history_survives(queued):
    import merge_delegation
    wire = seed(queued, 2)
    merge_delegation.validate(wire)
    for change in [dict(version=1), dict(version=3), dict(history=[{**wire["history"][0], "messageId": "a" * 64}]),
                   dict(history=[{**wire["history"][0], "session": {}}])]:
        with pytest.raises(ValueError): merge_delegation.validate({**wire, **change})
    assert control(queued, "inspect")["control"] == wire


@pytest.mark.parametrize("payload", [{}, {"generation": "0"}, {"pendingRefusal": "Required check pending", "rpcSessionId": "old-live-worker"}])
def test_direct_handoff_refuses_before_provider_or_write(queued, payload):
    before = queued[0].read_bytes()
    with patch.object(mod, "pr_view_for_request") as provider, patch.object(mod, "gh_command") as merge:
        with pytest.raises(RuntimeError, match="retired"): mod.merge_handoff(queued[0], payload)
        provider.assert_not_called()
        merge.assert_not_called()
    assert queued[0].read_bytes() == before


def test_unknown_after_old_admission_is_observed_not_replayed(queued):
    wire = seed(queued, 2, "executing", True)
    before = stored(queued)
    with patch.object(mod, "pr_view_for_request", return_value=queued[2]), patch.object(mod, "gh_command") as merge:
        mod.observe_kanban(queued[0])
        mod.observe_kanban(queued[0])
        merge.assert_not_called()
    assert stored(queued) == before
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == wire
