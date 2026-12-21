import json
from pathlib import Path

import pytest
from remote_ci_repair_fixture import repair as repair, incident as incident, provider, locator, create


def no_jobs(args):
    if "/jobs?" in args[1]:
        return {"total_count": 0, "jobs": []}
    return provider(args)


@pytest.mark.parametrize("conclusion", ["failure", "timed_out", "action_required"])
def test_complete_empty_run_is_explicit_and_revalidated(repair, incident, conclusion):
    ws, _, _ = incident
    def query(args):
        result = no_jobs(args)
        if "/actions/runs/100" in args[1] and "/jobs?" not in args[1]:
            result["conclusion"] = conclusion
        return result
    result = repair.inspect_protected(ws, locator(), query=query)
    expected = {"kind": "no-jobs", "status": "completed", "conclusion": conclusion,
                "runUrl": "https://github.com/example/source/actions/runs/100", "cause": None}
    assert result["failures"] == [] and result["runFailure"] == expected
    facts = json.loads(result["selection"])
    assert facts["runFailure"] == expected
    assert repair.verify_protected(ws, facts, query=query) == {k: v for k, v in facts.items() if k != "_destinations"}
    assert not (ws / ".git/pivan-remote-ci-repairs").exists()


@pytest.mark.parametrize("inventory", [None, {}, {"jobs": []}, {"total_count": 0},
    {"total_count": True, "jobs": []}, {"total_count": 1, "jobs": []},
    {"total_count": 1001, "jobs": []}])
def test_unavailable_malformed_truncated_or_oversize_is_not_empty(repair, incident, inventory):
    ws, task, _ = incident
    job_reads = []
    def query(args):
        if "/jobs?" not in args[1]:
            return provider(args)
        job_reads.append(args[1])
        return inventory
    with pytest.raises((ValueError, RuntimeError)):
        repair.inspect_protected(ws, locator(), query=query)
    path, = job_reads
    assert "/runs/100/attempts/2/jobs?" in path
    assert list(task.parent.glob("T*")) == [task]
    assert not (ws / ".git/pivan-remote-ci-repairs").exists()


def test_nonempty_without_adverse_jobs_is_not_no_jobs(repair, incident):
    ws, _, _ = incident
    def query(args):
        value = provider(args)
        if "/jobs?" in args[1]:
            value["jobs"][0]["conclusion"] = "success"
        return value
    with pytest.raises(ValueError, match="nonempty.*no repair-eligible"):
        repair.inspect_protected(ws, locator(), query=query)


def test_zero_job_packet_and_retained_owner_have_no_vacuous_job_repair(repair, incident):
    ws, task, _ = incident
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    selection = repair.inspect_protected(ws, locator(), query=no_jobs)["selection"]
    first = create(repair, ws, task, selection, query=no_jobs)
    again = create(repair, ws, task, selection, "create-and-start", query=no_jobs)
    assert first["publication"]["state"] == "published", first
    assert first["taskPath"] == again["taskPath"] and again["start"]["state"] == "not-requested"
    created = Path(first["taskPath"])
    for name in ("plan.md", "checklist.md", "tech-spec.md"):
        body = (created / name).read_text()
        assert "run-level failure" in body and "cause unavailable" in body
        assert "each originally failed job" not in body
        assert "job logs" in body and "workflow-file" in body
        assert '"jobId"' not in body
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


@pytest.mark.parametrize("status,conclusion,word", [("in_progress", None, "running"),
    ("completed", "success", "success"), ("completed", "failure", "failed")])
def test_newer_attempt_is_observed_without_rebinding(repair, incident, status, conclusion, word):
    ws, task, _ = incident
    selection = repair.inspect_protected(ws, locator(), query=no_jobs)["selection"]
    def changed(args):
        value = no_jobs(args)
        if "/actions/runs/100" in args[1] and "/jobs?" not in args[1]:
            value.update(run_attempt=3, status=status, conclusion=conclusion)
        return value
    with pytest.raises(ValueError, match=rf"attempt 2.*current attempt 3.*{word}"):
        create(repair, ws, task, selection, query=changed)
    assert len(list(task.parent.glob("T*"))) == 1


@pytest.mark.parametrize("race", ["new-attempt", "same-attempt-conclusion"])
def test_rerun_during_empty_acquisition_refuses(repair, incident, race):
    ws, _, _ = incident
    reads = []
    def query(args):
        value = no_jobs(args)
        if args[1].endswith("/actions/runs/100"):
            reads.append(1)
            if len(reads) == 2:
                if race == "new-attempt":
                    value.update(run_attempt=3, status="in_progress", conclusion=None)
                else:
                    value["conclusion"] = "timed_out"
        return value
    with pytest.raises(ValueError):
        repair.inspect_protected(ws, locator(), query=query)
    assert len(reads) == 2
    assert not (ws / ".git/pivan-remote-ci-repairs").exists()


@pytest.mark.parametrize("change", ["jobs-appeared", "conclusion", "cause", "protection"])
def test_same_attempt_no_job_evidence_never_silently_broadens(repair, incident, change):
    ws, task, _ = incident
    selected = repair.inspect_protected(ws, locator(), query=no_jobs)["selection"]
    if change == "cause":
        facts = json.loads(selected)
        facts["runFailure"]["cause"] = "guessed workflow error"
        selected = json.dumps(facts)
    def query(args):
        value = provider(args) if change == "jobs-appeared" else no_jobs(args)
        if change == "conclusion" and args[1].endswith("/actions/runs/100"):
            value["conclusion"] = "timed_out"
        if change == "protection" and "/branches?protected=true" in args[1]:
            return []
        return value
    with pytest.raises(ValueError, match="changed|stale|protected"):
        create(repair, ws, task, selected, query=query)
    assert len(list(task.parent.glob("T*"))) == 1


def test_recovery_after_publication_retains_task_and_refused_start(repair, incident):
    ws, task, _ = incident
    selection = repair.inspect_protected(ws, locator(), query=no_jobs)["selection"]
    reads = []
    def query(args):
        value = no_jobs(args)
        if args[1].endswith("/actions/runs/100"):
            reads.append(1)
            if len(reads) > 2:
                value.update(run_attempt=3, status="completed", conclusion="success")
        return value
    result = create(repair, ws, task, selection, "create-and-start", query=query)
    assert result["publication"]["state"] == "published" and result["start"]["state"] == "refused", result
    assert "current attempt 3" in result["start"]["message"]
    assert Path(result["taskPath"]).is_dir() and len(list(task.parent.glob("T*"))) == 2
    assert not (Path(result["taskPath"]) / ".lock").exists()
