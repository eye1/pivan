"""Trainer uses the same provider contract, never an installed topology decoder."""
import json
from types import SimpleNamespace

import pytest

import repo_ci_expectations as setup
from test_required_hosted_checks import HEAD, Provider, exercise_merge_entrypoints
from test_exact_merge_delegation import queued, stored, execute, mod, seed

REPOSITORY = "codexa-bh/ai-garmin-trainer"


class TrainerProvider(Provider):
    completion_context = 'Validate'

    def __init__(self):
        super().__init__(workflow=True, repository=REPOSITORY)
        self.requirements[0]["context"] = self.check["name"] = self.jobs[0]["name"] = "Validate"
        self.run["event"] = "pull_request"
        self.run["path"] = self.workflow_info["path"] = ".github/workflows/ci.yml"


def test_trainer_uses_saved_setup_with_fresh_actual_results():
    provider = TrainerProvider()
    result = provider.observe()
    assert result["state"] == "success" and result["checks"] == ["Validate"], result
    assert result["run"] == 20 and result["attempt"] == 2
    provider.requirements = []
    # Normal observation keeps explicit saved setup, never rediscovers remote settings.
    assert provider.observe()['state'] == 'success'
    assert not any('/branches/' in call for call in provider.calls)
    # Explicit acquisition cannot infer CI=no from empty configuration.
    with pytest.raises(RuntimeError, match='operator must supply CI yes/no'):
        setup.discover(provider.query, REPOSITORY, 'main')


@pytest.mark.parametrize("fault,state", [("success", "success"), ("linked-pr", "success"),
    ("wrong-linked-pr", "unknown"), ("wrong-linked-base", "unknown"), ("missing-pr-links", "unknown"),
    ("failure", "failed"), ("neutral", "failed"), ("pending", "pending")])
def test_trainer_foreground_and_inert_legacy_paths(tmp_path, monkeypatch, capsys, fault, state):
    provider = TrainerProvider()
    if fault.startswith("wrong-linked") or fault == "linked-pr":
        provider.run["pull_requests"] = [dict(number=42, head=dict(ref="feature", sha=HEAD, repo={"id": 99}),
                                              base=dict(ref="main", repo={"id": 99}))]
        if fault == "wrong-linked-pr": provider.run["pull_requests"][0]["number"] = 99
        if fault == "wrong-linked-base": provider.run["pull_requests"][0]["base"]["ref"] = "other"
    if fault == "missing-pr-links": provider.run.pop("pull_requests")
    if fault in {"failure", "neutral"}: provider.set_required("completed", fault)
    if fault == "pending": provider.set_required("in_progress", None)
    exercise_merge_entrypoints(tmp_path, monkeypatch, capsys, provider, state)
    assert not any("nightly" in call or "/git/" in call for call in provider.calls)


@pytest.mark.parametrize("outcome", ["success", "pending", "failure", "empty"])
def test_legacy_trainer_handoff_never_executes(queued, monkeypatch, outcome):
    path, request, pr = queued
    provider = TrainerProvider()
    request.update(mod.build_request(kanban_path=path, owner="codexa-bh", name="ai-garmin-trainer",
        repo_label="ai-garmin-trainer", kind="feature", workflow={"name": "CI", "path": None, "id": None},
        required_checks=[], target_branch="feature", target_ref="refs/heads/feature", required_sha=HEAD,
        pull_request={"number": 42, "url": provider.pr["url"]},
        registered_at="2026-11-04T00:00:00Z", state="merge-pending"))
    data = stored(queued)
    data["remoteCi"]["activeRequests"] = [request]
    path.write_text(json.dumps(data))
    pr.update(provider.pr)
    saved = seed(queued, 2)
    assert saved["version"] == 2 and saved["history"][0]["action"] == "handoff"
    monkeypatch.setattr(mod, "_gh_json", lambda _: pytest.fail("retired execution queried provider"))
    monkeypatch.setattr(mod, "pr_view_for_request", lambda *args, **kwargs: pr)
    effects = []
    monkeypatch.setattr(mod, "gh_command", lambda args: effects.append(args) or SimpleNamespace(returncode=0))
    before = path.read_bytes()
    with pytest.raises(RuntimeError, match="retired"): execute(queued)
    assert effects == [] and path.read_bytes() == before
    assert stored(queued)["remoteCi"]["activeRequests"][0]["mergeDelegation"] == saved
