from remote_ci_attempts import precedes
import remote_ci_receipt_compat as rules
from fixtures.retained_ci_contract import retained_contract_passed
import copy
import json
from unittest.mock import patch

import pytest
from fixtures import real_ci_incidents, successful_reruns
import remote_ci_attempts as attempts
import remote_ci_observation as observation



def proof_actions(metadata):
    return [observation.observe_request(request, history=metadata["remoteCi"]["runHistory"])
            for request in metadata["remoteCi"]["activeRequests"]]


@pytest.mark.parametrize("task_id,count", [("T1368", 1), ("T1372", 2)])
def test_captured_rerun_legacy_proof_keeps_original_packet_bytes(tmp_path, task_id, count):
    task = successful_reruns.setup(tmp_path)[task_id]
    path = task / "kanban.json"
    before = path.read_bytes()
    responses = successful_reruns.load()["responses"]
    with patch.object(observation, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        results = proof_actions(json.loads(before))
    assert len(results) == count and all(action == "success-cleared" for action, _, _ in results)
    assert path.read_bytes() == before


@pytest.mark.parametrize("fault", ["attempt", "bool-attempt", "head", "branch", "repository", "workflow", "pending", "failure", "missing-jobs", "count", "duplicate", "mixed-attempt", "old-job", "missing-legacy", "foreign-legacy", "skip-failed", "unsupported-tree"])
def test_captured_rerun_insufficient_legacy_proof_never_clears(tmp_path, fault):
    task = successful_reruns.setup(tmp_path)["T1372"]
    path = task / "kanban.json"
    before = path.read_bytes()
    responses = successful_reruns.load()["responses"]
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
    with patch.object(observation, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        results = proof_actions(json.loads(before))
    recovered = fault in {"skip-failed", "unsupported-tree"}
    assert sum(action == "success-cleared" for action, _, _ in results) == (2 if recovered else 0)
    assert path.read_bytes() == before


@pytest.mark.parametrize("older,newer", [(None, 2), (True, 2), (0, 2), (-1, 2), (2, 2), (3, 2), (1, None)])
def test_same_id_numbers_alone_never_prove_order(older, newer):
    assert not rules.provider_creation_precedes({"databaseId": 1, "attempt": older}, {"databaseId": 1, "attempt": newer}, same_run_precedes=precedes)


def test_same_id_attempt_order_requires_exact_provider_identity():
    identity = ("example/repo", 1, 4, "ci.yaml", "head", "branch")
    old = {"databaseId": 1, "attempt": 1, "_attemptIdentity": identity}
    new = {**old, "attempt": 2}
    assert rules.provider_creation_precedes(old, new, same_run_precedes=precedes)
    assert not rules.provider_creation_precedes(old, {**new, "_attemptIdentity": (*identity[:-1], "foreign")}, same_run_precedes=precedes)
    assert not rules.provider_creation_precedes(new, old, same_run_precedes=precedes)


def failed_only_dataset():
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
def test_failed_only_legacy_proof_uses_actual_prior_passes_not_synthetic_jobs(tmp_path, fault):
    from fixtures import current_ci_cohort
    data = failed_only_dataset()
    if fault == "missing-failed-replacement":
        for key, response in data["responses"].items():
            if "/attempts/2/jobs?" in json.loads(key)[-1]: response["data"]["jobs"][0]["conclusion"] = "skipped"
    if fault == "incomplete-original":
        for key, response in data["responses"].items():
            if "/39397192280/attempts/1/jobs?" in json.loads(key)[-1]: response["data"]["jobs"].pop()
    if fault == "changed-input":
        for key, response in data["responses"].items():
            if "/git/trees/" in json.loads(key)[-1]: response["data"]["truncated"] = True
    if fault == "later-failure":
        for key, response in list(data["responses"].items()):
            args, raw = json.loads(key), response["data"]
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
    before = (task / "kanban.json").read_bytes()
    with patch.object(observation, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, data["responses"])):
        results = proof_actions(json.loads(before))
    recovered = fault in {None, "missing-failed-replacement", "changed-input"}
    assert sum(action == "success-cleared" for action, _, _ in results) == (2 if recovered else 0)
    for _, _, proof in results:
        for receipt in proof if isinstance(proof, list) else [proof]:
            if receipt and receipt.get("attempt") == 2:
                assert len(receipt["checks"]) == 1
    assert (task / "kanban.json").read_bytes() == before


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
        with pytest.raises(RuntimeError): attempts.jobs(query, {"owner": "codexa-bh", "name": "pivan"}, raw)
    assert len(calls) <= 2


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
    after = copy.deepcopy(before)
    with patch.object(observation, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        for action, _, proof in proof_actions(before):
            assert action == "success-cleared"
            after["remoteCi"]["runHistory"].extend(proof if isinstance(proof, list) else [proof])
        request = before["remoteCi"]["activeRequests"][0]
        later = copy.deepcopy(next(h for h in before["remoteCi"]["runHistory"] if request["requestId"] in h["requestIds"]))
        later.update(attempt=3)
        after["remoteCi"]["runHistory"].append(later)
        assert not retained_contract_passed(after, request)
