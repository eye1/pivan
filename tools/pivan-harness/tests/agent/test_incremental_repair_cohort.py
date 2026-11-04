"""Frozen legacy captures retain alarms when original attempts cannot be rebound.

T1580 approved conservative disposition: these captures lack attempt-scoped
provider evidence for partial receipts with different job URLs. Never rewrite
frozen evidence or infer repository-transfer identity to satisfy an old oracle.
Same-repository positive recovery is covered by test_transient_adverse.
"""
import copy
import json
import subprocess
import sys
from unittest.mock import patch

import test_rh_kanban_remote_ci as remote
from fixtures import async_ci_native, incremental_repair_cohort as cohort, real_ci_incidents

mod = remote.mod


def test_four_legacy_contracts_retain_unbound_attempts_and_preserve_history(tmp_path):
    tasks = cohort.setup(tmp_path)
    responses = cohort.load()["responses"]
    with patch.object(mod, "gh_json", side_effect=lambda args: real_ci_incidents.query(args, responses)):
        for task in tasks.values():
            path = task / "kanban.json"
            before = json.loads(path.read_text())
            requests = copy.deepcopy(before["remoteCi"]["activeRequests"])
            result = mod.observe_kanban(path)
            assert (result["active"], result["failed"], result["resolved"]) == (1, 1, 0), task.name
            assert 'attempt' in result['requestDiagnostics'][0]['reason']
            after = json.loads(path.read_text())
            assert {k:v for k,v in before.items() if k != "remoteCi"} == {k:v for k,v in after.items() if k != "remoteCi"}
            for old in before["remoteCi"]["runHistory"]:
                assert any({k:v for k,v in old.items() if k != "requestIds"} ==
                           {k:v for k,v in current.items() if k != "requestIds"}
                           for current in after["remoteCi"]["runHistory"])
            assert [r['requestId'] for r in after['remoteCi']['activeRequests']] == [r['requestId'] for r in requests]
            assert not any(h["conclusion"] == "success" and requests[0]["requestId"] in h["requestIds"]
                           for h in after["remoteCi"]["runHistory"])
            settled = path.read_bytes()
            assert not mod.observe_kanban(path)["changed"]
            for request in requests:
                assert not mod.upsert_request(path, request)["changed"]
                assert not mod.retained_contract_passed(after, request)
            assert path.read_bytes() == settled


def test_public_replay_retains_four_unbound_alarms_and_independent_unavailable_request(tmp_path):
    tasks = cohort.setup(tmp_path)
    argv = [sys.executable, "-S", str(async_ci_native.__file__), "--provider-cli", "kanban-remote-ci", "observe", "--workspace", str(tmp_path)]
    def observe():
        result = subprocess.run(argv, cwd=tmp_path, env=async_ci_native.environment(tmp_path), capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stdout + result.stderr
        return json.loads(result.stdout)
    first = observe()
    assert (first["active"], first["failed"], first["unavailable"], first["resolved"]) == (5, 4, 1, 0)
    paths = [*(task / "kanban.json" for task in tasks.values()), tmp_path / "epics/E9999-fixture/T0999-fixture/kanban.json"]
    settled = [path.read_bytes() for path in paths]
    second = observe()
    assert (second["active"], second["failed"], second["unavailable"], second["changed"]) == (5, 4, 1, 0)
    assert [path.read_bytes() for path in paths] == settled
    for task_id, contract in cohort.load()["contracts"].items():
        request = contract["remoteCi"]["activeRequests"][0]
        register = [sys.executable, "-S", str(async_ci_native.__file__), "--provider-cli", "kanban-remote-ci", "register",
                    "--task", str(tasks[task_id]), "--kind", "base", "--repository", "eye1/pivan",
                    "--repo-label", "pivan", "--target-ref", request["targetRef"], "--target-branch", request["targetBranch"],
                    "--required-sha", request["requiredSha"], "--registered-at", request["registeredAt"],
                    "--pr-number", str(request["pullRequest"]["number"]), "--pr-url", request["pullRequest"]["url"]]
        for key in ("name", "path", "id"):
            if request["workflow"].get(key): register.extend(["--workflow-" + key, str(request["workflow"][key])])
        for name in request["requiredChecks"]: register.extend(["--required-check", name])
        result = subprocess.run(register, cwd=tmp_path, env=async_ci_native.environment(tmp_path), capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stdout + result.stderr
        assert not json.loads(result.stdout)["changed"]
    assert [path.read_bytes() for path in paths] == settled
