"""Live refs and current exact or repository-scoped task-name associations."""
from collections import Counter
from copy import deepcopy
from datetime import timedelta
import json
import subprocess
from types import SimpleNamespace
from urllib.parse import unquote

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401


class Probes:
    """Count launched processes separately from semantic proof observations."""

    def __init__(self, fixture, monkeypatch):
        branches = fixture[0]
        import task_retention_worktrees as worktrees
        self.counts = Counter()
        parse = worktrees.read_references

        def parsing(*args, **kwargs):
            self.counts["claimMetadataParse"] += 1
            return parse(*args, **kwargs)

        monkeypatch.setattr(worktrees, "read_references", parsing)
        popen = subprocess.Popen

        def launch(argv, *args, **kwargs):
            command = list(argv)
            category = "other"
            if command[0] == "git":
                command = command[3:] if command[1:2] == ["-C"] else command[1:]
                category = "git:" + ("push" if "push" in command else command[0])
                if command[:2] == ["ls-remote", "--heads"]:
                    category = "git:inventory"
            self.counts[category] += 1
            return popen(argv, *args, **kwargs)

        monkeypatch.setattr(subprocess, "Popen", launch)
        for owner, name, key in ((branches, "catalog", "catalogPass"),
                                 (branches, "proof", "proof"),
                                 (retention, "read_task", "lifecycle"),
                                 (branches, "api", "provider")):
            original = getattr(owner, name)

            def observed(*args, _original=original, _key=key, **kwargs):
                self.counts[_key] += 1
                return _original(*args, **kwargs)

            monkeypatch.setattr(owner, name, observed)
        validator = retention.kanban_validator()
        validate = validator.validate

        def validation(*args, **kwargs):
            self.counts["fullSchemaValidation"] += 1
            return validate(*args, **kwargs)

        monkeypatch.setattr(validator, "validate", validation)

    def report(self, scenario, **inputs):
        print(json.dumps({"scenario": scenario, **inputs, "probes": dict(self.counts)}, sort_keys=True))


def provider_for_live_heads(fixture, monkeypatch):
    branches, _, _, primary, *_ = fixture
    original = branches.api

    def api(budget, repo, endpoint):
        if "/branches/" in endpoint and "/rules/" not in endpoint:
            branch = unquote(endpoint.split("/branches/", 1)[1])
            return {"name": branch, "protected": False, "commit": {
                "sha": git(primary, "ls-remote", "origin", "refs/heads/" + branch).split()[0]}}
        return original(budget, repo, endpoint)

    monkeypatch.setattr(branches, "api", api)


def save(root, task, metadata, message):
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", message)


def inspect(fixture, now=NOW):
    branches, root, *_ = fixture
    context = SimpleNamespace(**retention.__dict__)
    return branches.inspect(root, now, {}, context, branches.Budget(context))


def test_stale_associations_spend_no_live_candidate_slots(branch_fixture, monkeypatch):
    branches, root, task, primary, _, metadata, _ = branch_fixture
    stale_count = 2048
    malformed = 0
    for number in range(2, stale_count + 2):
        other = task.parent / f"T{number:04d}-stale"
        other.mkdir()
        saved = deepcopy(metadata)
        feature = f"absent-{number}"
        if number % 17 == 0:
            feature = "invalid ref " + str(number)
            malformed += 1
        saved["repositories"][0]["featureBranch"] = feature
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        (other / "kanban.json").write_text(json.dumps(saved))
    git(root, "add", ".")
    git(root, "commit", "-m", "thousands of absent and malformed associations")
    local = git(primary, "show-ref")
    history = git(root, "rev-parse", "HEAD")
    before = {p: p.read_bytes() for p in root.glob("epics/*/T*/*") if p.is_file()}
    probes = Probes(branch_fixture, monkeypatch)
    result = inspect(branch_fixture)
    probes.report("stale-volume", associations=stale_count + 1, malformed=malformed,
                  liveHeads=2, liveTaskCandidates=1,
                  eligible=sum(row["state"] == "eligible" for row in result),
                  absenceRows=sum("already absent" in row.get("reason", "") for row in result))
    assert git(primary, "show-ref") == local
    assert git(root, "rev-parse", "HEAD") == history
    assert all(path.read_bytes() == data for path, data in before.items())
    assert not (root / "tmp/.pivan-maintenance").exists()
    assert any(row.get("ref") == "refs/heads/t0001-feature" and row["state"] == "eligible"
               for row in result), result
    assert not any("already absent" in row.get("reason", "") for row in result), result
    assert probes.counts["git:inventory"] == 1
    assert probes.counts["fullSchemaValidation"] < 10  # Global claims are lightweight, not full schemas.


def test_replaced_feature_keeps_committed_positive_ownership(branch_fixture, monkeypatch):
    _, root, task, primary, _, metadata, _ = branch_fixture
    git(primary, "branch", "t0001-followup")
    git(primary, "push", "origin", "t0001-followup")
    metadata["repositories"][0]["featureBranch"] = "t0001-followup"
    save(root, task, metadata, "followup replaces only current repository metadata")
    provider_for_live_heads(branch_fixture, monkeypatch)
    before = (task / "kanban.json").read_bytes()
    probes = Probes(branch_fixture, monkeypatch)
    result = inspect(branch_fixture)
    probes.report("historical-replacement", associations=1, liveTaskCandidates=2,
                  eligible=sum(row["state"] == "eligible" for row in result))
    assert (task / "kanban.json").read_bytes() == before
    assert not (root / "tmp/.pivan-maintenance").exists()
    assert {row["ref"] for row in result if row["state"] == "eligible"} == {
        "refs/heads/t0001-feature", "refs/heads/t0001-followup"}, result


def test_task_id_hint_without_association_never_grants_ownership(branch_fixture, monkeypatch):
    _, _, _, primary, *_ = branch_fixture
    git(primary, "branch", "t0001-pretender")
    git(primary, "push", "origin", "t0001-pretender")
    provider_for_live_heads(branch_fixture, monkeypatch)
    result = rows(branch_fixture, apply=True)
    assert any(row["state"] == "deleted" and row["ref"] == "refs/heads/t0001-feature" for row in result)
    assert any(row["state"] == "deleted" and row["ref"] == "refs/heads/t0001-pretender" for row in result)
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-pretender")


def test_real_live_windows_progress_after_inventory_membership_shrinks(branch_fixture, monkeypatch):
    _, root, task, primary, _, metadata, _ = branch_fixture
    features = ["t0001-feature"] + [f"t0001-window-{number:03d}" for number in range(70)]
    for branch in features[1:]:
        git(primary, "branch", branch)
    git(primary, "push", "origin", *features[1:])
    template = metadata["repositories"][0]
    metadata["repositories"] = [{**template, "featureBranch": branch} for branch in features]
    save(root, task, metadata, "more real live refs than one candidate window")
    provider_for_live_heads(branch_fixture, monkeypatch)
    local = git(primary, "show-ref")
    config = (primary / ".git/config").read_bytes()
    packet = (task / "kanban.json").read_bytes()
    probes = Probes(branch_fixture, monkeypatch)
    deletions = []
    for hour in range(2):
        result = rows(branch_fixture, apply=True, now=NOW + timedelta(hours=hour))
        deletions.append([row["ref"] for row in result if row["state"] == "deleted"])
    probes.report("repeated-real-live-window", liveCandidates=71,
                  deletionsPerOpportunity=list(map(len, deletions)))
    assert list(map(len, deletions)) == [64, 7], deletions
    assert {ref.removeprefix("refs/heads/") for group in deletions for ref in group} == set(features)
    assert probes.counts["git:inventory"] == 2
    assert probes.counts["git:push"] == 71
    assert git(primary, "show-ref") == local
    assert (primary / ".git/config").read_bytes() == config
    assert (task / "kanban.json").read_bytes() == packet
    assert git(primary, "ls-remote", "origin", "refs/heads/main")


@pytest.mark.parametrize("branch", ["t0001-feature", "custom-t0999-work", "custom-no-token", "custom-t0001-t0999"])
def test_unique_exact_owner_wins_over_incidental_cross_epic_hints(branch_fixture, branch):
    _, root, task, primary, _, metadata, _ = branch_fixture
    other = root / "epics/E0001-tools" / task.name
    other.mkdir(parents=True)
    (other / "checklist.md").write_text((task / "checklist.md").read_text())
    saved = deepcopy(metadata)
    saved["repositories"][0]["featureBranch"] = "other-branch"
    (other / "kanban.json").write_text(json.dumps(saved))
    if branch != "t0001-feature":
        git(primary, "branch", branch)
        git(primary, "push", "origin", branch)
    metadata["repositories"][0]["featureBranch"] = branch
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = git(primary, "show-ref"), (primary / ".git/config").read_bytes()
    result = rows(branch_fixture, apply=True)
    assert any(row.get("ref") == "refs/heads/" + branch and row["state"] == "deleted" for row in result), result
    assert before == (git(primary, "show-ref"), (primary / ".git/config").read_bytes())


@pytest.mark.parametrize("branch,eligible", [
    ("e0005-t0001-old", True), ("repair/E0005-T0001/old", True),
    ("repair-t0001-old", False), ("e0001-t0001-old", True),
    ("e0005-t00010-old", False), ("xe0005-t0001-old", False),
    ("e0005-t0001-e0001-t0001", False), ("e0005-t0001-t0002", False),
    ("e0005-other-t0001", False), ("e9999-t0001-old", False),
])
def test_full_pair_fallback_and_conservative_legacy_collision(branch_fixture, branch, eligible):
    _, root, task, primary, _, metadata, _ = branch_fixture
    other = root / "epics/E0001-tools" / task.name
    other.mkdir(parents=True)
    (other / "checklist.md").write_text((task / "checklist.md").read_text())
    saved = deepcopy(metadata)
    saved["repositories"][0]["featureBranch"] = "other-branch"
    (other / "kanban.json").write_text(json.dumps(saved))
    git(primary, "branch", branch)
    git(primary, "push", "origin", branch)
    result = inspect(branch_fixture)
    found = [row for row in result if row.get("ref") == "refs/heads/" + branch]
    assert any(row["state"] == "eligible" for row in found) == eligible, found


@pytest.mark.parametrize("claim", ["same-owner", "explicit-other", "base", "null-base", "selected-null-base"])
def test_same_origin_alias_exact_discovery_and_protective_claims(branch_fixture, monkeypatch, claim):
    branches, root, task, primary, _, metadata, _ = branch_fixture
    original = branches.repository
    monkeypatch.setattr(branches, "repository", lambda budget, name, root: original(budget, "demo" if name == "z-alias" else name, root))
    branch = "custom-without-id"
    git(primary, "branch", branch)
    git(primary, "push", "origin", branch)
    metadata["repositories"][0]["featureBranch"] = "other-record"
    alias = {**metadata["repositories"][0], "name": "z-alias", "featureBranch": branch}
    if claim == "same-owner":
        metadata["repositories"].append(alias)
    else:
        metadata["repositories"][0]["featureBranch"] = branch
        other = root / "epics/E0001-tools" / task.name
        other.mkdir(parents=True)
        (other / "checklist.md").write_text((task / "checklist.md").read_text())
        if claim == "base":
            alias.update(baseBranch="origin/" + branch, featureBranch=None)
        elif claim == "null-base":
            alias.update(baseBranch=None, featureBranch=None)
        elif claim == "selected-null-base":
            metadata["repositories"][0]["baseBranch"] = None
            alias.update(featureBranch=None)
        (other / "kanban.json").write_text(json.dumps({**metadata, "repositories": [alias]}))
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = git(primary, "show-ref"), (primary / ".git/config").read_bytes()
    packet = (task / "kanban.json").read_bytes()
    result = rows(branch_fixture, apply=True)
    found = [row for row in result if row.get("ref") == "refs/heads/" + branch]
    assert any(row["state"] == "deleted" for row in found) == (claim in ("same-owner", "null-base")), found
    if claim == "selected-null-base":
        assert any("malformed essential" in row.get("reason", "") for row in found)
    assert before == (git(primary, "show-ref"), (primary / ".git/config").read_bytes())
    assert packet == (task / "kanban.json").read_bytes()


@pytest.mark.parametrize("claim", ["historical-feature", "base", "epic-id-collision"])
def test_competing_claims_preserve_exact_live_ref(branch_fixture, monkeypatch, claim):
    _, root, task, primary, _, metadata, _ = branch_fixture
    if claim == "epic-id-collision":
        other = root / "epics/E0001-history/T0001-collision"
    else:
        other = task.parent / "T0002-owner"
    other.mkdir(parents=True)
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    saved = deepcopy(metadata)
    if claim == "base":
        saved["repositories"][0].update(baseBranch="origin/t0001-feature", featureBranch=None)
    save(root, other, saved, "exact competing owner record")
    if claim == "historical-feature":
        saved["repositories"][0]["featureBranch"] = "t0002-followup"
        save(root, other, saved, "competing owner moves to followup")
    before = git(primary, "ls-remote", "origin")
    probes = Probes(branch_fixture, monkeypatch)
    result = rows(branch_fixture, apply=True)
    probes.report(claim, deleted=sum(row["state"] == "deleted" for row in result))
    if claim == "historical-feature":
        assert result[0]["state"] == "deleted", result
        assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    else:
        assert not any(row["state"] == "deleted" for row in result), result
        assert git(primary, "ls-remote", "origin") == before
