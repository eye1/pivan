"""Race, provider and uncertain-effect contracts atop disposable bare origins."""
import json
import subprocess
from datetime import timedelta
import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401


def merged_pr(primary, head, merge, state="closed"):
    return {"state": state, "head": {"ref": "t0001-feature", "sha": head, "repo": {"id": 1, "full_name": "example/demo"}},
            "base": {"ref": "main", "repo": {"id": 1, "full_name": "example/demo"}},
            "merged_at": "2026-09-12T00:00:00Z" if merge else None, "merge_commit_sha": merge}


@pytest.mark.parametrize("mode", ["squash", "rebase", "closed", "wrong-head", "wrong-base", "unreachable", "duplicate"])
def test_exact_head_nonlinear_delivery(branch_fixture, mode):
    _, _, _, primary, _, _, provider = branch_fixture
    git(primary, "switch", "t0001-feature")
    (primary / "source.txt").write_text("feature\n")
    git(primary, "commit", "-am", "feature")
    head = git(primary, "rev-parse", "HEAD")
    git(primary, "push", "origin", "t0001-feature")
    git(primary, "switch", "main")
    if mode == "rebase":
        git(primary, "commit", "--allow-empty", "-m", "advance base")
        git(primary, "cherry-pick", head)
    else:
        git(primary, "merge", "--squash", "t0001-feature")
        git(primary, "commit", "-m", "squashed")
    merge = git(primary, "rev-parse", "HEAD")
    git(primary, "push", "origin", "main")
    pr = merged_pr(primary, head, merge)
    if mode == "closed":
        pr["merged_at"] = None
    elif mode == "wrong-head":
        pr["head"]["sha"] = merge
    elif mode == "wrong-base":
        pr["base"]["ref"] = "other"
    elif mode == "unreachable":
        pr["merge_commit_sha"] = head
    provider["prs"] = [pr, pr] if mode == "duplicate" else [pr]
    result = rows(branch_fixture, apply=True)
    # All delivery shapes are disposable under current closed-at policy.
    assert result[0]["state"] == "deleted", result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_repository_defaults_cannot_prune_or_push_unrelated_refs(branch_fixture):
    _, _, _, primary, remote, *_ = branch_fixture
    git(primary, "config", "fetch.prune", "true")
    git(primary, "config", "fetch.pruneTags", "true")
    git(primary, "config", "push.followTags", "true")
    git(primary, "tag", "-a", "local-only-note", "-m", "preserve")
    git(primary, "update-ref", "refs/remotes/origin/absent-but-preserved", git(primary, "rev-parse", "main"))
    local = git(primary, "show-ref")
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
    assert git(primary, "show-ref") == local
    assert not git(remote, "tag", "--list", "local-only-note")


def test_absent_local_head_is_not_required(branch_fixture):
    _, _, _, primary, *_ = branch_fixture
    git(primary, "branch", "-d", "t0001-feature")
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"


@pytest.mark.parametrize("case", ["truncated", "malformed", "foreign", "malformed-merge", "closed-unmerged-ancestry"])
def test_provider_evidence_is_exhaustive_qualified_and_not_saved_state(branch_fixture, case):
    _, _, _, primary, _, _, provider = branch_fixture
    head = git(primary, "rev-parse", "t0001-feature")
    pr = merged_pr(primary, head, None)
    if case == "truncated":
        provider["prs"] = [pr] * 100
    elif case == "malformed":
        provider["prs"] = {"items": []}
    elif case == "foreign":
        pr["head"]["repo"]["full_name"] = "foreign/demo"
        provider["prs"] = [pr]
    elif case == "malformed-merge":
        pr["merged_at"] = True
        provider["prs"] = [pr]
    else:
        provider["prs"] = [pr]
    row = rows(branch_fixture, apply=True)[0]
    # PR delivery data is not requested or consumed by scheduled cleanup.
    assert row["state"] == "deleted", row


@pytest.mark.parametrize("moment", ["after-plan", "server-lease", "reopen", "association", "local", "checkout", "origin", "same-head-origin", "provider-id", "reclose"])
def test_fresh_boundaries_preserve_replacements(branch_fixture, monkeypatch, tmp_path, moment):
    branches, root, task, primary, remote, metadata, _ = branch_fixture
    original = branches.apply
    head = git(primary, "rev-parse", "main")
    git(primary, "commit", "--allow-empty", "-m", "replacement")
    replacement = git(primary, "rev-parse", "HEAD")
    git(primary, "push", "origin", "HEAD:fixture-replacement")
    if moment == "server-lease":
        real_run = branches.run
        def race(budget, primary_path, *args, **kwargs):
            if "push" in args and any(str(arg).startswith("--force-with-lease=") for arg in args):
                git(remote, "update-ref", "refs/heads/t0001-feature", replacement)
            return real_run(budget, primary_path, *args, **kwargs)
        monkeypatch.setattr(branches, "run", race)
    else:
        def apply(*args):
            if moment == "after-plan":
                git(remote, "update-ref", "refs/heads/t0001-feature", replacement)
            elif moment == "reopen":
                (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            elif moment == "association":
                metadata["repositories"][0]["featureBranch"] = "rebound"
                (task / "kanban.json").write_text(json.dumps(metadata))
            elif moment == "local":
                git(primary, "update-ref", "refs/heads/t0001-feature", replacement)
            elif moment == "checkout":
                git(primary, "worktree", "add", str(tmp_path / "checkout"), "t0001-feature")
            elif moment == "origin":
                git(primary, "remote", "set-url", "origin", str(tmp_path / "missing.git"))
            elif moment == "same-head-origin":
                duplicate = tmp_path / "rebound.git"
                git(primary, "clone", "--bare", str(remote), str(duplicate))
                git(primary, "remote", "set-url", "origin", str(duplicate))
            elif moment == "provider-id":
                branch_fixture[-1]["id"] = 2
            elif moment == "reclose":
                for status in ("🟡 In progress", "✅ Done"):
                    (task / "checklist.md").write_text("## Status: " + status + "\n")
                    git(root, "add", ".")
                    git(root, "commit", "-m", status)
            return original(*args)
        monkeypatch.setattr(branches, "apply", apply)
    result = rows(branch_fixture, apply=True)
    if moment in ("after-plan", "server-lease", "origin", "same-head-origin"):
        assert result[0]["state"] != "deleted", result
        assert git(remote, "rev-parse", "refs/heads/t0001-feature") == (replacement if moment in ("after-plan", "server-lease") else head)
    else:
        # Accepted post-observation lifecycle/association/provider races and
        # activity/local-content changes do not reinstate permission proofs.
        assert result[0]["state"] == "deleted", result
        assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("effect", ["deleted", "not-started"])
def test_uncertain_push_reconciles_without_blind_replay(branch_fixture, monkeypatch, effect):
    branches, root, _, primary, _, _, _ = branch_fixture
    real_run = branches.run
    pushes = []
    def uncertain(budget, repo, *args, **kwargs):
        if "push" in args and any(str(arg).startswith("--force-with-lease=") for arg in args):
            pushes.append(args)
            if effect == "deleted":
                real_run(budget, repo, *args, **kwargs)
            raise subprocess.TimeoutExpired("fixture lost reply", 1)
        return real_run(budget, repo, *args, **kwargs)
    monkeypatch.setattr(branches, "run", uncertain)
    row = rows(branch_fixture, apply=True)[0]
    assert row["state"] == "failed" and "uncertain" in row["reason"], row
    ledger_path = root / "tmp/.pivan-maintenance/retention-v1.json"
    ledger = json.loads(ledger_path.read_text())
    assert len(ledger["originBranchEffects"]) == 1
    # Evict all reports: effect identity remains independently durable.
    ledger["reports"] = []
    ledger_path.write_text(json.dumps(ledger))
    reconciled = rows(branch_fixture, apply=True, now=NOW + timedelta(hours=1))[0]
    assert reconciled["state"] == "retained" and "reconciled" in reconciled["reason"], reconciled
    assert len(pushes) == 1
    assert not json.loads(ledger_path.read_text())["originBranchEffects"]
    assert bool(git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")) == (effect == "not-started")


def test_same_origin_other_clone_and_shared_base_are_excluded(branch_fixture, tmp_path):
    _, root, task, primary, remote, metadata, _ = branch_fixture
    other = task.parent / "T0002-other"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    clone = primary.parent / "alias"
    git(primary, "clone", str(remote), str(clone))
    metadata["repositories"][0]["name"] = "alias"
    (other / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "same origin other clone")
    assert all(row["state"] == "skipped" for row in rows(branch_fixture, apply=True))
    metadata["repositories"][0]["baseBranch"] = "t0001-feature"
    metadata["repositories"][0]["featureBranch"] = "other"
    (other / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "shared base")
    result = rows(branch_fixture, apply=True)
    assert next(row for row in result if row["ref"] == "refs/heads/t0001-feature")["state"] == "skipped", result
    assert not any(row.get("ref") == "refs/heads/other" for row in result)  # Absent refs spend no live slot.
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_cancelled_probe_budget_and_sibling_failure_do_not_mutate(branch_fixture, monkeypatch):
    branches, _, _, primary, *_ = branch_fixture
    monkeypatch.setattr(retention, "_CANCELLED", True)
    assert all(row["state"] != "deleted" for row in rows(branch_fixture, apply=True))
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    budget = branches.Budget(retention)
    with pytest.raises(ValueError, match="cancelled"):
        budget.timeout()
    monkeypatch.setattr(retention, "_CANCELLED", False)
    budget.deadline = 0
    with pytest.raises(ValueError, match="budget"):
        budget.timeout()


@pytest.mark.parametrize("change", ["removed-association", "deleted-file", "deleted-task"])
def test_pending_changes_cannot_hide_committed_shared_owner(branch_fixture, change):
    _, root, task, primary, _, metadata, _ = branch_fixture
    other = task.parent / "T0002-other"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    (other / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "shared canonical owner")
    if change == "removed-association":
        metadata["repositories"] = []
        (other / "kanban.json").write_text(json.dumps(metadata))
    else:
        (other / "kanban.json").unlink()
        if change == "deleted-task":
            (other / "checklist.md").unlink()
            other.rmdir()
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_task_writer_contention_is_not_a_disposable_resource_veto(branch_fixture):
    _, root, task, primary, *_ = branch_fixture
    from task_completion import task_writer
    with task_writer(task, root):
        result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_bounded_candidate_window_and_corrupt_uncertainty_ledger(branch_fixture, monkeypatch):
    branches, root, task, _, _, metadata, _ = branch_fixture
    from types import SimpleNamespace
    candidates = [(task, {**metadata["repositories"][0], "featureBranch": f"feature-{i}"}) for i in range(130)]
    monkeypatch.setattr(branches, "catalog", lambda *_: candidates)
    monkeypatch.setattr(branches, "remote_heads", lambda *_: {
        "refs/heads/" + repo["featureBranch"]: "a" * 40 for _, repo in candidates})
    seen = []
    def prove(_root, _task, repo, *_args):
        seen.append(repo["featureBranch"])
        return {"state": "retained", "reason": "fixture candidate", "ref": "refs/heads/" + repo["featureBranch"]}
    monkeypatch.setattr(branches, "proof", prove)
    context = SimpleNamespace(**retention.__dict__)
    first = branches.inspect(root, NOW, {}, context, branches.Budget(context))
    assert len(seen) == 64 and "window exhausted" in first[-1]["reason"]
    before = set(seen)
    seen.clear()
    branches.inspect(root, NOW + timedelta(hours=1), {}, context, branches.Budget(context))
    assert set(seen) - before
    with pytest.raises(ValueError, match="corrupt"):
        branches.validate_effects({"a" * 64: {"state": "succeeded"}})


@pytest.mark.parametrize("url", ["https://github.com/a/b.git", "git@github.com:a/b.git", "ssh://git@github.com/a/b.git"])
def test_provider_origin_parser(url):
    import task_retention_branches as branches
    assert branches.provider_repository(url) == "a/b"


@pytest.mark.parametrize("url", ["https://token@github.com/a/b", "https://evil.invalid/a/b", "/tmp/bare.git", "https://github.com/a/b?token=x", "ssh://other@github.com/a/b"])
def test_uncertain_or_secret_origin_is_rejected(url):
    import task_retention_branches as branches
    with pytest.raises(ValueError):
        branches.provider_repository(url)
