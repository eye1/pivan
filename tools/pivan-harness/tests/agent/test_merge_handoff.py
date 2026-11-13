"""Stale/mixed participant handoffs are readable history, never new effects."""
import json
from pathlib import Path
from unittest.mock import patch

import pytest

from test_exact_merge_delegation import queued, mod, seed, stored, control, observe_inert_records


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
    assert not hasattr(mod, "gh_command")
    with patch.object(mod, "pr_view_for_request") as provider:
        with pytest.raises(RuntimeError, match="retired"): mod.merge_handoff(queued[0], payload)
        provider.assert_not_called()
    assert queued[0].read_bytes() == before


def test_unknown_after_old_admission_is_observed_not_replayed(queued):
    wire = seed(queued, 2, "executing", True)
    before = stored(queued)
    observe_inert_records(queued[0].parents[3])
    observe_inert_records(queued[0].parents[3])
    assert not hasattr(mod, "gh_command")
    assert stored(queued) == before
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == wire
