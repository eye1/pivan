import json
from pathlib import Path
import sys

import pytest
from harness_kit import git, isolated_env, run

PACKAGE = Path(__file__).resolve().parents[2]
FIXTURES = PACKAGE / "tests/fixtures"


@pytest.mark.parametrize("no_jobs", [False, True])
def test_receiptless_fixture_observation_and_canonical_publication_without_worker(tmp_path, no_jobs):
    root = tmp_path / "repair"
    env = isolated_env(drop_prefixes=("GIT_",))
    run([sys.executable, str(FIXTURES / "task_created_rpc_driver.py"), "--prepare", str(root)], check=True, env=env)
    ws = root / "scenario/ws"
    run_dir = root / "fixture-run"
    repositories = run_dir / "repositories"
    repositories.mkdir(parents=True)
    env = isolated_env({"PIVAN_REPOSITORIES_ROOT": str(repositories)}, workspace=ws, drop_prefixes=("GIT_",))
    driver = FIXTURES / "remote_ci_repair_app.py"
    seeded = run([sys.executable, str(driver), "--environment", str(run_dir), str(ws)], cwd=ws, env=env)
    assert seeded.returncode == 0, seeded.stderr
    if no_jobs:
        provider = root / "provider.json"
        provider.write_text(json.dumps({**json.loads(provider.read_text()), "noJobs": True}))
    import runpy
    second = runpy.run_path(str(driver))["second_epic"](ws)
    for arguments in (("add", "."), ("commit", "-m", "second canonical fixture epic"), ("push", "origin", "HEAD:main")):
        git(ws, *arguments, env=env)
    original = ws / "epics/E9999-test-epic/T0001-original-failure"
    before = {path.name: path.read_bytes() for path in original.iterdir()}
    assert json.loads(before["kanban.json"])["remoteCi"] == {"activeRequests": [], "runHistory": []}
    def app(operation, payload):
        result = run([sys.executable, str(driver), "app"], input=json.dumps({"version": 1, "id": "fixture",
            "operation": operation, "workspace": str(ws), "payload": payload}), env=env, cwd=ws, timeout=30)
        assert result.returncode == 0, result.stderr
        response = json.loads(result.stdout)
        assert response["ok"], response
        return response["result"]
    observed = app("remote-ci.observe", {})
    health = observed
    repo = health["repositories"][0]
    assert repo['providerId'] == 501 and repo['branches']['main']['current'] is False, health
    main = next(row for row in repo['contexts'].values() if row['context']['workflowId'] == 8)
    assert main['state'] == 'passed' and main['context']['event'] == 'push'
    nightly = next(row for row in repo["contexts"].values() if row["context"]["event"] == "schedule")
    assert nightly["state"] == "failed"
    failure = nightly["outcomes"]["workflow:7"]
    locator = {"scope": "protected-run-v2", "repository": repo["repository"], "repositoryId": repo["providerId"],
        "runId": failure["runId"], "attempt": failure["attempt"], "headSha": failure["revision"], "branch": "main",
        "event": "schedule", "workflowId": 7, "workflowPath": failure["path"], "workflowName": failure["name"]}
    inspected = app("remote-ci.repair-inspect", {"runLocator": json.dumps(locator)})
    assert len(inspected["epics"]) == 2 and len(inspected["failures"]) == (0 if no_jobs else 3)
    if no_jobs:
        assert inspected["runFailure"]["kind"] == "no-jobs" and inspected["runFailure"]["cause"] is None
        assert json.loads(inspected["selection"])["runFailure"] == inspected["runFailure"]
    created = app("remote-ci.repair-create", {"epicPath": str(second), "selection": inspected["selection"], "action": "create-and-start"})
    assert created["publication"]["state"] == "published" and created["start"]["state"] == "authorized", created
    assert {path.name: path.read_bytes() for path in original.iterdir()} == before
    assert not (root / "implementation.jsonl").exists()
    packet = Path(created["taskPath"])
    assert packet.parent == second
    assert "**Status:** 🟡 In progress" in (second / "epic.md").read_text()
    assert '"originalTask"' not in (packet / "tech-spec.md").read_text()
    assert json.loads((packet / "kanban.json").read_text())["scheduler"] is None
