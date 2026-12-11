import pytest

import remote_ci_registration as registration
from test_exact_merge_delegation import queued, seed, stored, observe_inert_records


def test_shared_v2_wire_remains_strict_and_opaque_history_survives(queued):
    import merge_delegation
    wire = seed(queued, 2)
    merge_delegation.validate(wire)
    for change in [dict(version=1), dict(version=3), dict(history=[{**wire["history"][0], "messageId": "a" * 64}]),
                   dict(history=[{**wire["history"][0], "session": {}}])]:
        with pytest.raises(ValueError): merge_delegation.validate({**wire, **change})
    observe_inert_records(queued[0].parents[3])
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == wire


def test_unknown_after_old_admission_is_observed_not_replayed(queued):
    wire = seed(queued, 2, "executing", True)
    before = stored(queued)
    observe_inert_records(queued[0].parents[3])
    observe_inert_records(queued[0].parents[3])
    assert not hasattr(registration, "gh_command")
    assert stored(queued) == before
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == wire
