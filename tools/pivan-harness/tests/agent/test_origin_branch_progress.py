"""Integrated progress under deterministic elapsed time, never wall-clock sleeps."""
from copy import deepcopy
from datetime import timedelta
import json

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401


class Clock:
    def __init__(self):
        self.now = 0

    def advance(self, seconds):
        self.now += seconds

    def monotonic(self):
        return self.now


def costed_proofs(branches, monkeypatch, clock, seconds):
    original = branches.proof

    def proof(*args, **kwargs):
        clock.advance(seconds)
        args[5].timeout()
        return original(*args, **kwargs)

    monkeypatch.setattr(branches, "proof", proof)


@pytest.mark.parametrize("pressure", ["sibling", "planning"])
def test_integrated_effect_gets_time_after_sibling_or_planning_pressure(branch_fixture, monkeypatch, pressure):
    branches, root, task, primary, _, metadata, _ = branch_fixture
    clock = Clock()
    monkeypatch.setattr(branches.time, "monotonic", clock.monotonic)
    if pressure == "sibling":
        import task_retention_scheduled as scheduled
        original = scheduled.inspect

        def inspect(*args, **kwargs):
            clock.advance(300)  # Physical planning is not branch work.
            return original(*args, **kwargs)

        monkeypatch.setattr(scheduled, "inspect", inspect)
    else:
        # Repeated real present proofs fill the old plan-all-before-effect path.
        candidates = [(task, metadata["repositories"][0])] * 16
        original = branches.catalog
        first = True

        def catalog(*args):
            nonlocal first
            if first:
                first = False
                return candidates
            return original(*args)

        monkeypatch.setattr(branches, "catalog", catalog)
        costed_proofs(branches, monkeypatch, clock, 20)
    result = rows(branch_fixture, apply=True)
    assert any(row["state"] == "deleted" for row in result), result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert clock.now <= (540 if pressure == "sibling" else 240)


def mixed_catalog(fixture, count=160):
    branches, root, task, primary, _, metadata, _ = fixture
    present = {"t0001-feature"}
    for number in range(2, count + 1):
        other = task.parent / f"T{number:04d}-catalog"
        other.mkdir()
        saved = deepcopy(metadata)
        feature = f"absent-{number}"
        if number % 5 == 0:
            feature = None
        elif number % 17 == 0:
            feature = "invalid ref " + str(number)
        if number in (40, 100, 150):
            feature = f"present-{number}"
            git(primary, "branch", feature)
            git(primary, "push", "origin", feature)
            present.add(feature)
        saved["repositories"][0]["featureBranch"] = feature
        (other / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW - timedelta(days=7))}\n")
        (other / "kanban.json").write_text(json.dumps(saved))
    git(root, "add", ".")
    git(root, "commit", "-m", "mixed historical associations across candidate windows")
    # Provider transport only is synthetic, matching every real present ref.
    original = branches.api

    def api(budget, primary, endpoint):
        from urllib.parse import unquote
        if "/branches/" in endpoint and "/rules/" not in endpoint:
            branch = unquote(endpoint.split("/branches/", 1)[1])
            return {"name": branch, "protected": False,
                    "commit": {"sha": git(primary, "ls-remote", "origin", "refs/heads/" + branch).split()[0]}}
        return original(budget, primary, endpoint)

    return present, api


def test_mixed_catalog_makes_bounded_repeated_opportunity_progress(branch_fixture, monkeypatch):
    branches, root, _, primary, *_ = branch_fixture
    present, api = mixed_catalog(branch_fixture)
    # This scenario measures origin orchestration, not repetitions of the
    # unrelated per-task scratch/physical provenance scans. Those stay real in
    # the integrated sibling-pressure case and adjacent retention suites.
    import task_retention_scheduled as scheduled
    monkeypatch.setattr(retention, "inspect", lambda *_args, **_kwargs: ([], {}))
    monkeypatch.setattr(scheduled, "inspect", lambda *_args, **_kwargs: ([], {}))
    monkeypatch.setattr(branches, "api", api)
    clock = Clock()
    monkeypatch.setattr(branches.time, "monotonic", clock.monotonic)
    original = branches.run

    def run(budget, primary, *args, **kwargs):
        budget.timeout()
        # Fast absent refs still cost real transport time; provider proofs cost
        # additional time without changing any eligibility result.
        clock.advance(1 if "ls-remote" in args else 0.05)
        return original(budget, primary, *args, **kwargs)

    monkeypatch.setattr(branches, "run", run)
    local = git(primary, "show-ref")
    history = {p: p.read_bytes() for p in root.glob("epics/*/T*/*") if p.is_file()}
    deleted = set()
    # 128 nonempty candidates cross the real 64-candidate window. Three
    # opportunities at stride 63 cover wraparound and interleaved effects;
    # 1500 on-disk tasks/20 replays added volume, not a distinct decision.
    for hour in range(3):
        before = clock.now
        result = rows(branch_fixture, apply=True, now=NOW + timedelta(hours=hour))
        assert clock.now - before <= 240
        deleted.update(row["ref"].removeprefix("refs/heads/") for row in result if row["state"] == "deleted")
    assert deleted == present
    assert git(primary, "show-ref") == local
    assert all(path.read_bytes() == data for path, data in history.items())
    assert git(primary, "ls-remote", "origin", "refs/heads/main")


def test_exhausted_prefix_cannot_strand_rotating_residues(branch_fixture, monkeypatch):
    branches, root, task, primary, _, metadata, _ = branch_fixture
    clock = Clock()
    monkeypatch.setattr(branches.time, "monotonic", clock.monotonic)
    import task_retention_scheduled as scheduled
    monkeypatch.setattr(retention, "inspect", lambda *_args, **_kwargs: ([], {}))
    monkeypatch.setattr(scheduled, "inspect", lambda *_args, **_kwargs: ([], {}))
    candidates = [(task, {**metadata["repositories"][0], "featureBranch": f"slow-{i:03d}"}) for i in range(127)]
    candidates.append((task, metadata["repositories"][0]))
    # Live inventory order is canonical, independent of catalog array order.
    # Align first start to 0: coprime stride 63 visits 0,63,126, reaching the
    # real live candidate at sorted position 127 despite four slow prefixes.
    start_time = NOW + timedelta(hours=(-int(NOW.timestamp()) // 3600) % 128)
    monkeypatch.setattr(branches, "catalog", lambda *_: candidates)
    observed = git(primary, "rev-parse", "t0001-feature")
    monkeypatch.setattr(branches, "remote_heads", lambda *_: {
        "refs/heads/" + repo["featureBranch"]: observed for _, repo in candidates})
    original = branches.proof

    def proof(*args):
        if args[2]["featureBranch"].startswith("slow-"):
            clock.advance(60)
            args[5].timeout()
        return original(*args)

    monkeypatch.setattr(branches, "proof", proof)
    deleted = []
    for hour in range(3):
        before = clock.now
        result = rows(branch_fixture, apply=True, now=start_time + timedelta(hours=hour))
        assert clock.now - before <= 240
        deleted.extend(row for row in result if row["state"] == "deleted")
    assert len(deleted) == 1, deleted
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_stop_after_first_effect_prevents_next_effect(branch_fixture, monkeypatch):
    branches, _, task, primary, _, metadata, _ = branch_fixture
    # Two actual live resources, not duplicate observations of one association.
    git(primary, "branch", "t0001-second")
    git(primary, "push", "origin", "t0001-second")
    metadata["repositories"].append({**metadata["repositories"][0], "featureBranch": "t0001-second"})
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(branch_fixture[1], "add", ".")
    git(branch_fixture[1], "commit", "-m", "two independently owned live refs for Stop")
    from test_origin_branch_discovery import provider_for_live_heads
    provider_for_live_heads(branch_fixture, monkeypatch)
    original = branches.apply
    effects = []

    def apply(*args):
        original(*args)
        effects.append(args[4]["state"])
        retention._CANCELLED = True

    monkeypatch.setattr(branches, "apply", apply)
    monkeypatch.setattr(retention, "_CANCELLED", False)
    result = rows(branch_fixture, apply=True)
    assert effects == ["deleted"]
    assert any("cancelled" in row.get("reason", "") for row in result)
    assert sum(bool(git(primary, "ls-remote", "origin", "refs/heads/" + branch))
               for branch in ("t0001-feature", "t0001-second")) == 1


@pytest.mark.parametrize("inventory", ["not-a-head", "z" * 40 + "\trefs/heads/t0001-feature",
    ("a" * 40 + "\trefs/heads/t0001-feature\n") * 2])
def test_uncertain_inventory_preserves_origin(branch_fixture, monkeypatch, inventory):
    branches, _, _, primary, *_ = branch_fixture
    original = branches.git

    def probe(budget, primary, *args, **kwargs):
        if args[:2] == ("ls-remote", "--heads"):
            return inventory
        return original(budget, primary, *args, **kwargs)

    monkeypatch.setattr(branches, "git", probe)
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "skipped" and "inventory" in result[0]["reason"], result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_scratch_admission_refusal_does_not_block_branch_progress(branch_fixture):
    from task_resource_fence import admission
    _, _, _, primary, *_ = branch_fixture
    with admission(branch_fixture[1]):
        result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_single_candidate_exhaustion_never_restarts_allowance(branch_fixture, monkeypatch):
    branches, _, _, primary, *_ = branch_fixture
    clock = Clock()
    monkeypatch.setattr(branches.time, "monotonic", clock.monotonic)
    costed_proofs(branches, monkeypatch, clock, 40)
    original = branches.final_fence
    def fence(*args):
        clock.advance(40)
        args[-1].timeout()
        return original(*args)
    monkeypatch.setattr(branches, "final_fence", fence)
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "skipped" and "budget" in result[0]["reason"], result
    assert clock.now == 80  # Concrete effect checks share the original window.
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
