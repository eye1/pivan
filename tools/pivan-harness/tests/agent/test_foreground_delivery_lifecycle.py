"""Actual foreground helper -> public finalizer/base enrollment; provider boundary faked."""
import json
from types import SimpleNamespace

from hosted_check_fixtures import no_workflows
from test_attributed_task_completion import completion_task, public_finalize
from test_rh_task_pr_merge import POLICY, Fixture
from test_required_hosted_checks import PR
from test_rh_kanban_remote_ci import mod


def test_confirmed_foreground_delivery_closes_with_base_ci_still_pending(completion_task, tmp_path, monkeypatch, capsys):
    workspace, task = completion_task
    source = tmp_path / "source"
    source.mkdir()
    git = Fixture(source)
    monkeypatch.setenv('PIVAN_WORKSPACE_ROOT', str(git.task.parents[2]))
    monkeypatch.setenv('PIVAN_TASK_PATH', str(git.task))
    pr = {**PR, "headRefOid": git.head}
    state = dict(pr)
    calls = []
    actual = POLICY.run
    def run(args, cwd, **kwargs):
        if args[0] != "gh": return actual(args, cwd, **kwargs)
        calls.append(args)
        if args[1] == "api":
            value = no_workflows(pr)(args[1:])
        else:
            if args[1:3] == ["pr", "merge"]:
                assert args[-2:] == ["--match-head-commit", git.head]
                assert "--admin" not in args and "--auto" not in args
                state.update(state="MERGED", mergedAt="2026-11-05T00:00:00Z", mergeCommit={"oid": git.head})
            value = state
        return SimpleNamespace(stdout=json.dumps(value), stderr="", returncode=0)
    monkeypatch.setattr(POLICY, "run", run)
    assert POLICY.main(["--repo", str(git.feature), "--pr", "42", "--head", git.head,
                        "--base", "main", "--squash", "--skip-main-sync"]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["merge"]["status"] == "merged" and report["merge"]["state"] == "MERGED"
    assert sum(args[1:3] == ["pr", "merge"] for args in calls) == 1
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    feature = mod.build_request(kanban_path=path, owner="example", name="fixture", repo_label="fixture",
        kind="feature", workflow={"name":"CI", "path":None,"id":None}, required_checks=[],
        target_branch="feature", target_ref="refs/heads/feature", required_sha=git.head,
        pull_request={"number":42,"url":pr["url"]}, registered_at="2026-11-05T00:00:00Z", state="pending")
    metadata["remoteCi"] = {"activeRequests":[feature],"runHistory":[]}
    metadata["repositories"] = [{"name":"fixture","baseBranch":"main","featureBranch":"feature","deployTarget":None,
        "pullRequests":[{"number":42,"url":pr["url"],"state":"MERGED","ci":"success","taskLink":str(task)}]}]
    scheduler = metadata["scheduler"]
    path.write_text(json.dumps(metadata))
    proof = tmp_path / "merged-provider.json"
    proof.write_text(json.dumps(state))
    result = public_finalize(workspace, task, "--close-authorized", "--pr-json", str(proof),
                             "--judgment", "Fixture foreground delivery confirmed; base CI stays asynchronous.")
    assert result.returncode == 0, result.stdout + result.stderr
    closed = json.loads(path.read_text())
    assert closed["currentLane"] == "Done" and closed["scheduler"] == scheduler
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert closed["remoteCi"] == metadata["remoteCi"]  # Legacy packet remains historical, byte-values unchanged.
    from branch_health_store import Store
    enrolled = Store(workspace).load()
    assert "example/fixture" in enrolled["repositories"]
    associations = list(enrolled["tasks"].values())
    assert len(associations) == 1
    assert associations[0]["revision"] == git.head and associations[0]["base"] == "main"
    assert associations[0]["result"] is None  # Enrollment/Done is not a fabricated CI pass.
