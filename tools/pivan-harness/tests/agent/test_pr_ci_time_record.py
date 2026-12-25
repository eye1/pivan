from __future__ import annotations

import json
from urllib.parse import parse_qs, urlsplit

import pytest
from harness_kit import build_task, build_workspace, pull_request_record, repository_record

import branch_health
import pr_ci_time_record as record
import remote_ci_registration as remote
import task_finalize as finalize
from pr_ci_time_rules import CiTimeError

REPO = "eye1/pivan"
NUMBER = 1941
SHA = "a" * 40
REPLACED = "b" * 40
BRANCH = "task/measure"
RUN = 51781591801


def at(time):
    return f"2026-12-25T{time}Z"


def pull(number=NUMBER, *, created="12:00:00", closed="12:15:00", head_repo=REPO, repo_id=7):
    return {"number": number, "merged": True, "merge_commit_sha": SHA, "created_at": at(created),
            "closed_at": at(closed), "merged_at": at(closed),
            "head": {"ref": BRANCH, "sha": SHA, "repo": {"id": repo_id, "full_name": head_repo}}}


def workflow(run=RUN, *, head=REPLACED, count=2, created="11:59:54", status="completed", conclusion="success", event="push"):
    return {"id": run, "run_attempt": count, "created_at": at(created), "status": status,
            "head_sha": head, "name": "CI", "head_branch": BRANCH, "head_repository": {"id": 7},
            "event": event, "pull_requests": [], "conclusion": conclusion}


def attempt(run=RUN, number=1, *, start="11:59:57", conclusion="failure", status="completed", head=REPLACED):
    return {"id": run, "run_attempt": number, "head_sha": head, "status": status,
            "run_started_at": at(start), "conclusion": conclusion}


def job(id_, number, start, end, *, conclusion="success", labels=("ubuntu-latest",)):
    return {"id": id_, "run_attempt": number, "started_at": at(start) if start else None,
            "completed_at": at(end) if end else None, "conclusion": conclusion, "labels": labels}


def page(key, *rows, total=None):
    return {"total_count": len(rows) if total is None else total, key: rows}


class Provider:
    def __init__(self, *, pr=None, closed=None, runs=(), attempts=None, jobs=None):
        self.pr = pr or pull()
        self.closed = [[]] if closed is None else closed
        self.runs = runs
        self.attempts = attempts or {}
        self.jobs = jobs or {}
        self.calls = []

    def __call__(self, args, stdin):
        assert args[:3] == ["api", "--hostname", "github.com"]
        flags = args[3:-1]
        parts = urlsplit(args[-1])
        path = parts.path
        query = parse_qs(parts.query)
        self.calls.append((path, query))
        head_repo = self.pr["head"]["repo"]["full_name"]
        match path.split("/")[3:]:
            case ["pulls", str(number)]:
                assert not flags and int(number) == NUMBER
                return json.dumps(self.pr)
            case ["pulls"]:
                assert flags == ["--paginate", "--slurp"]
                assert query["head"] == [f"{head_repo.split('/')[0]}:{BRANCH}"]
                return json.dumps(self.closed)
            case ["actions", "runs"]:
                assert path.startswith(f"repos/{head_repo}/")
                assert flags == ["--paginate", "--slurp"] and query["branch"] == [BRANCH]
                return json.dumps(self.runs)
            case ["actions", "runs", run_id, "attempts", number]:
                assert not flags
                return json.dumps(self.attempts[(int(run_id), int(number))])
            case ["actions", "runs", run_id, "jobs"]:
                assert flags == ["--paginate", "--slurp"] and query["filter"] == ["all"]
                return json.dumps(self.jobs[int(run_id)])
            case _:
                raise AssertionError(args)


def test_history_pagination_and_failed_jobs_rerun():
    provider = Provider(
        pr=pull(head_repo="fork/pivan"),
        closed=[[pull(9, repo_id=0)], [pull(10, created="11:00:00", closed="11:55:00")]],
        runs=[page("workflow_runs", workflow(1, created="11:55:00"), workflow(), total=5),
              page("workflow_runs", workflow(2, head=SHA, count=1), workflow(3, created="12:16:00"),
                   workflow(4, event="merge_group"), total=5)],
        attempts={(RUN, 1): attempt(), (RUN, 2): attempt(number=2, start="12:08:52", conclusion="success"),
                  (2, 1): attempt(2, head=SHA, conclusion="cancelled")},
        jobs={RUN: [page("jobs", job(1, 1, "11:59:57", "12:01:00"), job(2, 1, "12:00:09", "12:00:28"), total=6),
                    page("jobs", job(3, 2, "11:59:57", "12:01:00"), job(4, 2, "12:09:01", "12:09:20"),
                         job(5, 2, "12:09:38", "12:09:47", labels=("self-hosted", "macOS")),
                         job(6, 1, "12:00:09", "12:00:08", conclusion="skipped"), total=6)],
              2: [page("jobs", job(7, 1, None, None, conclusion="cancelled"))]},
    )
    measured = record.measure(provider, REPO, provider.pr)
    assert measured["headRepository"] == "fork/pivan"
    cancelled, first, second = measured["runs"]
    assert [(row["runId"], row["attempt"], row["headSha"], row["conclusion"]) for row in measured["runs"]] == [
        (2, 1, SHA, "cancelled"), (RUN, 1, REPLACED, "failure"), (RUN, 2, REPLACED, "success"),
    ]
    assert first["requestedAt"] == at("11:59:54") and first["completedAt"] == at("12:01:00")
    assert first["runners"] == [{"runner": "ubuntu-latest", "seconds": 82}]
    assert cancelled["completedAt"] is None and cancelled["runners"] == []
    assert second["requestedAt"] == at("12:08:52") and second["completedAt"] == at("12:09:47")
    assert second["runners"] == [{"runner": "self-hosted, macOS", "seconds": 9}, {"runner": "ubuntu-latest", "seconds": 19}]
    assert provider.calls[1][1]["created"] == [f"{at('11:55:00')}..{at('12:15:00')}"]


@pytest.mark.parametrize("runs,attempts,expected", [
    pytest.param([page("workflow_runs")], {}, [], id="no-runs"),
    pytest.param([page("workflow_runs", workflow(count=1, conclusion="skipped"))],
                 {(RUN, 1): attempt(conclusion="skipped")}, [], id="skipped"),
    pytest.param([page("workflow_runs", workflow(status="in_progress", conclusion=None))], {}, None, id="active-run"),
    pytest.param([page("workflow_runs", workflow(count=1))],
                 {(RUN, 1): attempt(status="in_progress", conclusion=None)}, None, id="active-attempt"),
    pytest.param([page("workflow_runs", total=1)], {}, None, id="incomplete-pages"),
])
def test_complete_or_unavailable(runs, attempts, expected):
    provider = Provider(runs=runs, attempts=attempts, jobs={RUN: [page("jobs")]})
    if expected is None:
        with pytest.raises(CiTimeError):
            record.measure(provider, REPO, provider.pr)
    else:
        assert record.measure(provider, REPO, provider.pr)["runs"] == expected


@pytest.mark.parametrize("route", ["monitor", "finalize"])
def test_merge_routes_retry_failures_and_only_write_to_the_exact_pr(tmp_path, monkeypatch, capsys, route):
    root = tmp_path / "workspace"
    epic = build_workspace(root)
    merged_pr = pull_request_record(f"https://github.com/{REPO}/pull/{NUMBER}",
                                    state="OPEN" if route == "monitor" else "merged")
    sibling = pull_request_record(f"https://github.com/eye1/other/pull/{NUMBER}", state="CLOSED")
    task = build_task(epic / "T0999-fixture", status="🟡 In progress", metadata={"repositories": [
        repository_record(REPO, feature=BRANCH, pull_requests=[merged_pr]),
        repository_record("eye1/other", pull_requests=[sibling]),
    ]})
    path = task / "kanban.json"
    before = path.read_bytes()
    unhealthy = Provider(runs=[page("workflow_runs", workflow(status="queued", conclusion=None))])
    healthy = Provider(runs=[page("workflow_runs")])
    provider = unhealthy
    monkeypatch.setattr(record.merge_records, "default_gh", lambda args, stdin, deadline: provider(args, stdin))
    rechecks = []
    if route == "monitor":
        health = {"schemaVersion": 2}
        monkeypatch.setattr(branch_health, "observe", lambda *a, **k: health)
        monkeypatch.setattr(remote, "record_merged_change_sizes", lambda *a, **k: None)

        def run_route():
            assert remote.observe_workspace_result(root) is health
    else:
        context = finalize.resolve_context(task)

        def run_route():
            result = finalize.FinalizeResult(outcome="finalized")
            finalize.backstop_ci_time(context, result, recheck=lambda: rechecks.append(True))
            assert result.outcome == "finalized" and not result.blockers

    run_route()
    assert path.read_bytes() == before and not rechecks
    assert f"WARNING: PR #{NUMBER}" in capsys.readouterr().err
    provider = healthy
    run_route()
    saved, unrelated = json.loads(path.read_text())["repositories"]
    timing = saved["pullRequests"][0].pop("ciTime")
    assert timing["mergeCommit"] == SHA and timing["runs"] == []
    assert saved["pullRequests"] == [merged_pr] and unrelated["pullRequests"] == [sibling]
    count = len(healthy.calls)
    run_route()
    assert len(healthy.calls) == count and len(rechecks) == int(route == "finalize")


def test_refused_recheck_leaves_record_missing(tmp_path):
    epic = build_workspace(tmp_path / "workspace")
    task = build_task(epic / "T0999-fixture", status="🟡 In progress", metadata={"repositories": [
        repository_record(REPO, pull_requests=[pull_request_record(f"https://github.com/{REPO}/pull/{NUMBER}", state="MERGED")]),
    ]})
    before = (task / "kanban.json").read_bytes()

    def recheck():
        raise ValueError("Lifecycle/control changed during close tail")

    result = record.record_merge(task, repository=REPO, number=NUMBER, recheck=recheck,
                                 gh=Provider(runs=[page("workflow_runs")]))
    assert result["record"] == "failed" and result["warnings"]
    assert (task / "kanban.json").read_bytes() == before
