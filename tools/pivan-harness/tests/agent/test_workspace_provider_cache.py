import subprocess
from collections import Counter
from unittest.mock import patch

import pytest
import remote_ci_observation as observation
import remote_ci_registration as registration



def test_deep_copy_exact_keys_saturation_and_exception_cleanup():
    calls = Counter()
    def query(args):
        calls[tuple(args)] += 1
        return {"nested": ["original"]}
    @observation.provider_cached
    def nested():
        value = observation.gh_json(["repo", "ref", "workflow", "sha"])
        value["nested"].append("changed")
        return observation.gh_json(["repo", "ref", "workflow", "sha"])
    @observation.provider_cached
    def operation():
        cache = observation._PROVIDER_CACHE
        assert nested() == {"nested": ["original"]}
        assert observation._PROVIDER_CACHE is cache
        for position in range(4):
            args = ["repo", "ref", "workflow", "sha"]
            args[position] += "-distinct"
            observation.gh_json(args)
        for index in range(130):
            observation.gh_json([str(index)])
        assert len(cache) == 128
        observation.gh_json(["129"])
        assert calls[("129",)] == 2
        raise ValueError("abort decision")
    with patch.object(observation, "_gh_json", side_effect=query):
        with pytest.raises(ValueError, match="abort decision"):
            operation()
        assert observation._PROVIDER_CACHE is None
        nested()
    assert calls[("repo", "ref", "workflow", "sha")] == 2


@pytest.mark.parametrize("error", [RuntimeError("provider unavailable"), subprocess.TimeoutExpired("gh", 30)])
def test_read_errors_are_shared_only_within_one_explicit_decision(error):
    @observation.provider_cached
    def unavailable():
        for _ in range(2):
            with pytest.raises(RuntimeError):
                observation.gh_json(["api", "repos/example/source"])
    with patch.object(observation, "_gh_json", side_effect=error) as provider:
        unavailable()
        assert provider.call_count == 1
    assert observation._PROVIDER_CACHE is None
    @observation.provider_cached
    def fresh():
        return observation.gh_json(["api", "repos/example/source"])
    with patch.object(observation, "_gh_json", return_value={"fresh": True}) as provider:
        assert fresh() == {"fresh": True}
        assert provider.call_count == 1


def test_uncached_provider_read_cannot_borrow_a_prior_decision_dto():
    @observation.provider_cached
    def operation():
        assert observation.gh_json(["api", "fixture"]) == {"version": 1}
        assert observation._gh_json(["api", "fixture"]) == {"version": 2}
        assert observation.gh_json(["api", "fixture"]) == {"version": 1}
    with patch.object(observation, "_gh_json", side_effect=[{"version": 1}, {"version": 2}]) as provider:
        operation()
        assert provider.call_count == 2
    assert observation._PROVIDER_CACHE is None
    assert not hasattr(registration, "gh_command")
