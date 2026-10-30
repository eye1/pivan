"""Provider-proven reruns settle exact immutable contracts, not raw failures."""
import copy
import json
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as remote
from fixtures import real_ci_incidents, successful_reruns
import remote_ci_attempts as attempts

mod = remote.mod


@pytest.mark.parametrize("task_id, count", [("T1368", 1), ("T1372", 2)])
def test_captured_reruns_settle_each_original_id_and_equivalent_registration(tmp_path, task_id, count):
    task = successful_reruns.setup(tmp_path)[task_id]
    before = json.loads((task / "kanban.json").read_text())
    requests = copy.deepcopy(before["remoteCi"]["activeRequests"])
    responses = successful_reruns.load()["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
        assert (result["active"], result["failed"], result["resolved"]) == (0, 0, count), result
        after = json.loads((task / "kanban.json").read_text())
        assert {k:v for k,v in before.items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}
        for original in before["remoteCi"]["runHistory"]:
            assert original in after["remoteCi"]["runHistory"]
        for request in requests:
            receipts = [h for h in after["remoteCi"]["runHistory"] if request["requestId"] in h["requestIds"]]
            assert any(h["attempt"] == 2 and h["conclusion"] == "success" for h in receipts)
            assert any(h["attempt"] is None and h["conclusion"] == "failure" for h in receipts)
            assert mod.retained_contract_passed(after, request)
        settled = (task / "kanban.json").read_bytes()
        assert not mod.observe_kanban(task / "kanban.json")["changed"]
        for request in requests:
            assert not mod.upsert_request(task / "kanban.json", request)["changed"]
        assert (task / "kanban.json").read_bytes() == settled


@pytest.mark.parametrize("fault", ["attempt", "bool-attempt", "head", "branch", "repository", "workflow", "pending", "failure", "missing-jobs", "count", "duplicate", "mixed-attempt", "old-job", "missing-legacy", "foreign-legacy", "skip-failed", "unsupported-tree"])
def test_captured_rerun_insufficient_proof_never_clears(tmp_path, fault):
    task = successful_reruns.setup(tmp_path)["T1372"]
    data = successful_reruns.load()
    responses = data["responses"]
    for key, response in responses.items():
        args, raw = json.loads(key), response["data"]
        if isinstance(raw, dict) and raw.get("id") == 39397192280 and raw.get("run_attempt") == 2 and "/jobs?" not in args[-1]:
            changes = {"attempt": ("run_attempt", 1), "bool-attempt": ("run_attempt", True), "head": ("head_sha", "foreign"),
                       "branch": ("head_branch", "foreign"), "repository": ("repository", {"full_name": "foreign/repo"}),
                       "workflow": ("workflow_id", 1), "pending": ("status", "in_progress"), "failure": ("conclusion", "failure")}
            if fault in changes:
                field, value = changes[fault]; raw[field] = value
        if "/attempts/2/jobs?" in args[-1] and "39397192280" in args[-1]:
            if fault == "missing-jobs": raw["jobs"].pop()
            elif fault == "count": raw["total_count"] = True
            elif fault == "duplicate": raw["jobs"][1] = raw["jobs"][0]
            elif fault == "mixed-attempt": raw["jobs"][0]["run_attempt"] = 1
            elif fault == "old-job": raw["jobs"][0]["head_sha"] = "foreign"
            elif fault == "skip-failed": raw["jobs"][0]["conclusion"] = "skipped"
        if "/attempts/1" in args[-1] and fault == "missing-legacy":
            response.clear(); response["error"] = "earlier attempt unavailable"
        if "/attempts/1/jobs?" in args[-1] and fault == "foreign-legacy": raw["jobs"][0]["html_url"] += "foreign"
        if "/git/trees/" in args[-1] and fault == "unsupported-tree":
            next(i for i in raw["tree"] if i["path"] == ".github/workflows/ci.yaml")["sha"] = "unknown"
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        result = mod.observe_kanban(task / "kanban.json")
        recovered = fault in {"skip-failed", "unsupported-tree"}  # T1465 outcome, not old-job/input equivalence.
        assert result["resolved"] == (2 if recovered else 0), result
        assert result["active"] == (0 if recovered else 2)


def test_history_dedupe_distinguishes_attempts_and_never_rewrites_legacy():
    entry = successful_reruns.load()["contracts"]["T1372"]["remoteCi"]["runHistory"][0]
    history = [entry]
    for number, conclusion in [(2, "success"), (3, "failure"), (4, "success"), (5, "success")]:
        history = mod.dedupe_history(history, {**entry, "attempt": number, "conclusion": conclusion})
    assert [h["attempt"] for h in history] == [None, 2, 3, 4, 5]
    assert history[0] == entry


@pytest.mark.parametrize("older,newer", [(None, 2), (True, 2), (0, 2), (-1, 2), (2, 2), (3, 2), (1, None)])
def test_same_id_numbers_alone_never_prove_order(older, newer):
    assert not mod.provider_creation_precedes({"databaseId": 1, "attempt": older}, {"databaseId": 1, "attempt": newer})


def test_same_id_attempt_order_requires_exact_provider_identity():
    identity = ("example/repo", 1, 4, "ci.yaml", "head", "branch")
    old = {"databaseId": 1, "attempt": 1, "_attemptIdentity": identity}
    new = {**old, "attempt": 2}
    assert mod.provider_creation_precedes(old, new)
    assert not mod.provider_creation_precedes(old, {**new, "_attemptIdentity": (*identity[:-1], "foreign")})
    assert not mod.provider_creation_precedes(new, old)


def failed_only_dataset():
    """Synthetic failed-only protocol; not a reinterpretation of the real capture."""
    data = successful_reruns.load()
    repository = {"owner": "codexa-bh", "name": "pivan"}
    responses = data["responses"]
    def entry(suffix):
        return responses[json.dumps(["api", "repos/codexa-bh/pivan/actions/runs/39397192280/" + suffix], separators=(",", ":"))]["data"]
    previous = entry("attempts/1/jobs?per_page=100")
    current = entry("attempts/2/jobs?per_page=100")
    previous["jobs"] = copy.deepcopy(current["jobs"])
    for index, job in enumerate(previous["jobs"]):
        job.update(id=1000 + index, run_attempt=1, conclusion="failure" if index == 0 else "success")
        job["html_url"] = f"https://github.com/codexa-bh/pivan/actions/runs/39397192280/job/{job['id']}"
    previous["total_count"] = len(previous["jobs"])
    current["jobs"] = current["jobs"][:1]
    current["total_count"] = 1
    raw = entry("attempts/1")
    checks = attempts.jobs(lambda args: real_ci_incidents.query(args, responses), repository, raw)
    contract = data["contracts"]["T1372"]
    for request in contract["remoteCi"]["activeRequests"]:
        request["lastObservation"]["checks"] = copy.deepcopy(checks)
    for receipt in contract["remoteCi"]["runHistory"]:
        receipt["checks"] = copy.deepcopy(checks)
    return data


@pytest.mark.parametrize("fault", [None, "missing-failed-replacement", "later-failure", "changed-input", "incomplete-original"])
def test_failed_only_rerun_uses_actual_prior_passes_not_synthetic_jobs(tmp_path, fault):
    from fixtures import current_ci_cohort
    data = failed_only_dataset()
    if fault == "missing-failed-replacement":
        for key, response in data["responses"].items():
            if "/attempts/2/jobs?" in json.loads(key)[-1]:
                response["data"]["jobs"][0]["conclusion"] = "skipped"
    if fault == "incomplete-original":
        for key, response in data["responses"].items():
            if "/39397192280/attempts/1/jobs?" in json.loads(key)[-1]:
                response["data"]["jobs"].pop()
    if fault == "changed-input":
        for key, response in data["responses"].items():
            if "/git/trees/" in json.loads(key)[-1]:
                response["data"]["truncated"] = True
    if fault == "later-failure":
        # The provider has advanced to an adverse third attempt: an old pass
        # cannot settle it. Preserve the retained attempt-1 original too.
        for key, response in list(data["responses"].items()):
            args = json.loads(key)
            raw = response["data"]
            if args[:2] == ["run", "list"] and raw[0]["databaseId"] == 39397192280:
                raw[0].update(attempt=3, conclusion="failure")
            if "/39397192280/attempts/2" in args[-1]:
                replacement = copy.deepcopy(raw)
                if "jobs" in replacement:
                    for job in replacement["jobs"]:
                        job.update(run_attempt=3, id=job["id"] + 1, conclusion="failure")
                        job["html_url"] = job["html_url"].rsplit("/", 1)[0] + "/" + str(job["id"])
                else:
                    replacement.update(run_attempt=3, conclusion="failure")
                data["responses"][json.dumps([args[0], args[-1].replace("/attempts/2", "/attempts/3")], separators=(",", ":"))] = {"data": replacement}
    task = current_ci_cohort.setup(tmp_path, dataset=data)["T1372"]
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, data["responses"])):
        result = mod.observe_kanban(task / "kanban.json")
        recovered = fault in {None, "missing-failed-replacement", "changed-input"}
        assert result["resolved"] == (2 if recovered else 0), result
        if recovered:
            after = json.loads((task / "kanban.json").read_text())
            for receipt in after["remoteCi"]["runHistory"]:
                if receipt.get("attempt") == 2:
                    assert len(receipt["checks"]) == 1  # no fictional inherited jobs
            for request in data["contracts"]["T1372"]["remoteCi"]["activeRequests"]:
                assert mod.retained_contract_passed(after, request)


def test_public_observer_fresh_process_and_registration_noops(tmp_path):
    import subprocess
    import sys
    from fixtures import async_ci_native
    tasks = successful_reruns.setup(tmp_path)
    command = [sys.executable, "-S", str(async_ci_native.__file__), "--cli",
               "kanban-remote-ci", "observe", "--workspace", str(tmp_path)]
    def invoke(args):
        process = subprocess.run(args, cwd=tmp_path, env=async_ci_native.environment(tmp_path),
                                 capture_output=True, text=True, timeout=60)
        assert process.returncode == 0, process.stdout + process.stderr
        return json.loads(process.stdout)
    first = invoke(command)
    assert (first["active"], first["failed"], first["resolved"]) == (0, 0, 3)
    settled = {tid:(task / "kanban.json").read_bytes() for tid, task in tasks.items()}
    second = invoke(command)
    assert (second["active"], second["changed"], second["resolved"]) == (0, 0, 0)
    for tid, contract in successful_reruns.load()["contracts"].items():
        for request in contract["remoteCi"]["activeRequests"]:
            argv = command[:4] + ["kanban-remote-ci", "register", "--task", str(tasks[tid]),
                "--kind", request["kind"], "--repository", "codexa-bh/pivan",
                "--target-ref", request["targetRef"], "--target-branch", request["targetBranch"],
                "--required-sha", request["requiredSha"], "--registered-at", request["registeredAt"],
                "--pr-number", str(request["pullRequest"]["number"]), "--pr-url", request["pullRequest"]["url"]]
            for field in ("name", "path", "id"):
                if request["workflow"].get(field):
                    argv += ["--workflow-" + field, str(request["workflow"][field])]
            for name in request["requiredChecks"]:
                argv += ["--required-check", name]
            assert not invoke(argv)["changed"]
    assert {tid:(task / "kanban.json").read_bytes() for tid, task in tasks.items()} == settled


@pytest.mark.parametrize("fault", [None, "count-change", "duplicate", "truncated", "over-budget"])
def test_attempt_job_pagination_is_complete_and_bounded(fault):
    data = successful_reruns.load()["responses"]
    base = ["api", "repos/codexa-bh/pivan/actions/runs/39397192280/attempts/2"]
    raw = data[json.dumps(base, separators=(",", ":"))]["data"]
    sample = data[json.dumps([base[0], base[1] + "/jobs?per_page=100"], separators=(",", ":"))]["data"]["jobs"][0]
    full = []
    for number in range(101):
        job = {**sample, "id": number + 1}
        job["html_url"] = sample["html_url"].rsplit("/", 1)[0] + "/" + str(number + 1)
        full.append(job)
    calls = []
    def query(args):
        calls.append(args)
        page = 2 if "&page=2" in args[-1] else 1
        batch = full[:100] if page == 1 else full[100:]
        count = 101
        if fault == "count-change" and page == 2: count = 102
        if fault == "duplicate" and page == 2: batch = full[:1]
        if fault == "truncated" and page == 1: batch = batch[:99]
        if fault == "over-budget": count = 1001
        return {"jobs": batch, "total_count": count}
    if fault is None:
        assert len(attempts.jobs(query, {"owner": "codexa-bh", "name": "pivan"}, raw)) == 101
    else:
        with pytest.raises(RuntimeError):
            attempts.jobs(query, {"owner": "codexa-bh", "name": "pivan"}, raw)
    assert len(calls) <= 2


def test_target_ids_settle_without_clearing_unrelated_pending_or_failure(tmp_path):
    tasks = successful_reruns.setup(tmp_path, sentinels=True)
    data = successful_reruns.load()
    before = {tid:json.loads((task / "kanban.json").read_text()) for tid, task in tasks.items()}
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, data["responses"])):
        results = [mod.observe_kanban(task / "kanban.json") for task in tasks.values()]
    assert sum(r["resolved"] for r in results) == 3
    assert sum(r["active"] for r in results) == 2
    assert sum(r["failed"] for r in results) == 1
    remaining = []
    for tid, task in tasks.items():
        after = json.loads((task / "kanban.json").read_text())
        assert {k:v for k,v in before[tid].items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}
        for receipt in before[tid]["remoteCi"]["runHistory"]:
            assert receipt in after["remoteCi"]["runHistory"]
        remaining.extend(after["remoteCi"]["activeRequests"])
    assert next(r for r in remaining if r["requestId"] == data["unrelatedRequest"]["requestId"]) == data["unrelatedRequest"]
    assert next(r for r in remaining if r["taskId"] == "T0998")["state"] == "failed"


def test_rerun_proof_refuses_concurrent_control_write(tmp_path):
    task = successful_reruns.setup(tmp_path)["T1372"]
    path = task / "kanban.json"
    responses = successful_reruns.load()["responses"]
    changed = False
    def query(args):
        nonlocal changed
        if not changed and "/attempts/1/jobs?" in args[-1]:
            current = json.loads(path.read_text())
            current["handoffEvidence"] = "Concurrent operator control sentinel"
            path.write_text(json.dumps(current))
            changed = True
        return real_ci_incidents.query(args, responses)
    with patch.object(mod, "gh_json", side_effect=query):
        with pytest.raises(SystemExit, match="refusing to overwrite concurrently changed kanban.json"):
            mod.observe_kanban(path)
    after = json.loads(path.read_text())
    assert after["handoffEvidence"] == "Concurrent operator control sentinel"
    assert len(after["remoteCi"]["activeRequests"]) == 2


def test_legacy_association_has_fixed_attempt_lookup_bound():
    receipt = successful_reruns.load()["contracts"]["T1372"]["remoteCi"]["runHistory"][0]
    calls = []
    def query(args):
        calls.append(args)
        raise RuntimeError("unavailable")
    with pytest.raises(RuntimeError, match="legacy adverse jobs"):
        attempts.associate(query, receipt["repository"], receipt, {"attempt": 100})
    assert len(calls) == attempts.MAX_LEGACY_ATTEMPTS
    assert all(any(f"/attempts/{number}" in args[-1] for number in (97, 98, 99, 100)) for args in calls)


def test_retained_later_attempt_failure_cannot_borrow_older_success(tmp_path):
    task = successful_reruns.setup(tmp_path)["T1372"]
    before = json.loads((task / "kanban.json").read_text())
    responses = successful_reruns.load()["responses"]
    requests = copy.deepcopy(before["remoteCi"]["activeRequests"])
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        assert mod.observe_kanban(task / "kanban.json")["resolved"] == 2
        after = json.loads((task / "kanban.json").read_text())
        later = copy.deepcopy(next(h for h in before["remoteCi"]["runHistory"]
                                   if requests[0]["requestId"] in h["requestIds"]))
        later.update(attempt=3)
        after["remoteCi"]["runHistory"].append(later)
        assert not mod.retained_contract_passed(after, requests[0])
