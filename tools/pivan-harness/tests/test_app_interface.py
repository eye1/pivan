import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from unittest.mock import patch

import pytest
from fixtures import task_ready_fixture

PACKAGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PACKAGE))
import app_interface as app


def workspace(tmp_path):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    (root / "AGENTS.md").write_text("")
    (root / "README.md").write_text("# Workspace\n")
    (root / "epics").mkdir()
    return root


def request(root, operation, payload=None):
    return dict(version=1, id="test-1", operation=operation, workspace=str(root), payload=payload or {})


def test_legacy_client_storage_inventory_v1_stays_read_only(tmp_path):
    root = workspace(tmp_path)
    (root / "epics/E0001-demo/T00000-legacy").mkdir(parents=True)
    before = sorted(str(path.relative_to(root)) for path in root.rglob("*"))
    operation = "storage.disposable-inventory"
    capabilities = app.respond(request(root, "capabilities"), "test")
    assert operation in capabilities["result"]["operations"]
    assert app.respond(request(root, operation), "test") == {
        "version": 1,
        "id": "test-1",
        "operation": operation,
        "ok": True,
        "result": {"targets": [], "complete": True},
        "effects": [],
        "error": None,
    }
    assert sorted(str(path.relative_to(root)) for path in root.rglob("*")) == before
    with patch.object(app, "execute", side_effect=AssertionError("must not execute")):
        rejected = app.respond(request(root, operation, {"path": "/elsewhere"}), "test")
    assert not rejected["ok"] and rejected["effects"] == []


@pytest.mark.parametrize("damage", [None, "content", "foreign", "unregistered"])
def test_storage_api_historical_marker_requires_full_proof_and_never_writes(tmp_path, damage):
    from task_scratch_categories import resolve, verify, receipt_name
    root = workspace(tmp_path)
    task = root / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    target = resolve(task, "disposable", create=True)
    proof = verify(task, "disposable")
    marker = target / (".pivan-category-" + proof["marker"]["name"])
    marker.write_bytes(b"preserve-recovery-v1\n")
    receipt = root / "scratch.noindex/.pivan-maintenance" / receipt_name(task, "disposable")
    if damage == "content":
        marker.write_bytes(b"preserve-recovery-v1")
    elif damage == "foreign":
        proof["paths"]["task"] += "-foreign"
        receipt.write_text(json.dumps(proof))
    elif damage == "unregistered":
        receipt.unlink()
    before = {str(p): p.read_bytes() for p in root.rglob("*") if p.is_file()}
    result = app.respond(request(root, "storage.disposable-inventory"), "test")
    assert result["ok"] and result["effects"] == []
    expected = [] if damage else [dict(path=str(target), device=target.stat().st_dev, inode=target.stat().st_ino)]
    assert result["result"] == dict(targets=expected, complete=True)
    assert {str(p): p.read_bytes() for p in root.rglob("*") if p.is_file()} == before


def test_capabilities_and_validation_fail_before_effects(tmp_path):
    root = workspace(tmp_path)
    assert app.respond(request(root, "capabilities"), "test")["result"]["operations"] == list(app.OPERATIONS)
    assert "remote-ci.execute-delegation" not in app.OPERATIONS
    assert "remote-ci.merge-handoff" not in app.OPERATIONS
    assert "remote-ci.merge-control" not in app.OPERATIONS
    invalid = [request(root, "remote-ci.merge-handoff", {}), request(root, "run"), request(root, "remote-ci.observe", {"authorized": True}),
               {**request(root, "processes.cleanup-safe"), "version": 2},
               request(root, "summaries.regenerate", {"epic": "../../elsewhere", "task": "T0001"}),
               request(root, "remote-ci.execute-delegation", {"taskPath": "/elsewhere/T0001-x", "requestId": "x", "expectedHead": "a"})]
    with patch.object(app, "execute", side_effect=AssertionError("must not execute")):
        for item in invalid:
            result = app.respond(item, "test")
            assert not result["ok"]
            assert result["effects"] == []


@pytest.mark.parametrize('value', [True, False, 'true', 1, None, []])
def test_monitor_refresh_intent_is_optional_strict_boolean_not_authority(tmp_path, value):
    root = workspace(tmp_path)
    with patch.object(app, 'execute', return_value={'selectionIncomplete': True}) as execute:
        result = app.respond(request(root, 'remote-ci.observe', {'refreshMetadata': value}), 'test')
    assert result['ok'] is (type(value) is bool)
    assert execute.called is (type(value) is bool)
    if result['ok']:
        assert result['effects'] == ['local-ci-evidence', 'pr-change-size-record']
        assert execute.call_args.args[2] == {'refreshMetadata': value}


@pytest.mark.parametrize("operation,effects", app.OPERATIONS.items())
def test_independent_adapter_preserves_structured_domain_results(tmp_path, operation, effects):
    root = workspace(tmp_path)
    epic = root / "epics/E0001-demo"
    task = epic / "T0001-demo"
    task.mkdir(parents=True)
    payload = {"epic": epic.name, "task": "T0001"} if operation == "summaries.regenerate" else {}
    if operation in ("task.ready-verify", "task.ready-inspect"):
        payload = {"taskPath": str(task)}
    if operation == "task.publication-reconcile":
        payload = {"requestPath": str(root / "pending-request.json"), "origin": "native-fixture"}
    if operation == "remote-ci.repair-start":
        payload = {"taskPath": str(task), "key": "a" * 64, "rpcSessionId": "exact", "sessionPath": str(root / "worker.jsonl")}
    if operation == "remote-ci.repair-inspect":
        payload = {"runLocator": "exact-protected-run"}
    if operation == "remote-ci.repair-create":
        payload = {"epicPath": str(epic), "selection": "exact-complete-protected-run", "action": "create-only"}
    if operation == "git.change-size":
        payload = {"checkout": str(root / "checkout"), "base": "a" * 40}
    if operation == "retention.sweep":
        payload = {"parentPid": str(os.getppid())}
    if operation.startswith("source-worktree."):
        payload = {"parentPid": str(os.getppid()), "checkout": "/configured/worktrees/demo/task"}
        if operation.startswith("source-worktree.remove"):
            payload["expected"] = "a" * 64
        if operation == "source-worktree.remove-destructive":
            payload["confirmation"] = "discard-worktree"
    domain_result = {"exitCode": 3, "errors": ["partial failure"], "active": 2}
    with patch.object(app, "execute", return_value=domain_result) as execute:
        result = app.respond(request(root, operation, payload), "test")
    assert result["ok"] and result["result"] == domain_result
    assert result["effects"] == effects
    assert execute.call_args.args == (operation, root, payload)


@pytest.mark.parametrize("operation", ["remote-ci.repair-inspect", "remote-ci.repair-create"])
def test_retired_task_bound_repair_shape_refuses_before_dispatch(tmp_path, operation):
    root = workspace(tmp_path)
    payload = {"taskPath": str(root / "epics/E0001-demo/T0001-old"), "requestId": "feature"}
    if operation.endswith("create"):
        payload.update(selection="legacy-feature", action="create-and-start")
    with patch.object(app, "execute", side_effect=AssertionError("must not dispatch")):
        result = app.respond(request(root, operation, payload), "test")
    assert result["ok"] is False and result["effects"] == []


@pytest.mark.parametrize("operation", ["remote-ci.repair-inspect", "remote-ci.repair-create"])
def test_repair_inspection_failure_has_no_mutation_reconciliation(tmp_path, operation):
    root = workspace(tmp_path)
    epic = root / "epics/E0001-demo"
    epic.mkdir()
    payload = ({"runLocator": "exact-protected-run"} if operation.endswith("inspect") else
               {"epicPath": str(epic), "selection": "frozen", "action": "create-only"})
    with patch.object(app, "execute", side_effect=ValueError("current attempt 3 is running")):
        response = app.respond(request(root, operation, payload), "test")
    assert not response["ok"] and "current attempt 3 is running" in response["error"]["message"]
    if operation.endswith("inspect"):
        assert response["effects"] == []
        assert "Inspection created no task or worker" in response["error"]["nextAction"]
        assert "mutation" not in response["error"]["nextAction"]
    else:
        assert "Reconcile persisted" in response["error"]["nextAction"]


@pytest.mark.parametrize("confirmation", [None, "yes", "force", True])
def test_destructive_remove_requires_exact_intent_before_dispatch(tmp_path, confirmation):
    root = workspace(tmp_path)
    payload = dict(parentPid=str(os.getppid()), checkout='/configured/worktrees/demo/task', expected='a' * 64)
    if confirmation is not None:
        payload['confirmation'] = confirmation
    with patch.object(app, 'execute', side_effect=AssertionError('must not execute')):
        result = app.respond(request(root, 'source-worktree.remove-destructive', payload), 'test')
    assert not result['ok'] and result['effects'] == []


def test_retention_parent_stream_reads_one_frame_without_waiting_for_eof(tmp_path, monkeypatch, capsys):
    root = workspace(tmp_path)
    reader, writer = os.pipe()
    try:
        frame = request(root, "retention.sweep", {"parentPid": str(os.getppid())})
        os.write(writer, (json.dumps(frame) + "\n").encode())
        with os.fdopen(reader) as stdin, patch.object(app, "execute", return_value={"counts": {}}) as execute:
            monkeypatch.setattr(sys, "stdin", stdin)
            assert app.main(["--parent-stream"], "test") == 0
            assert execute.call_args.kwargs == {"parent_stream": stdin.fileno()}
        assert json.loads(capsys.readouterr().out)["ok"]
    finally:
        os.close(writer)


def test_parent_identity_allows_a_launcher_but_not_an_unrelated_pid(monkeypatch):
    monkeypatch.setattr(app.os, "getppid", lambda: 99)
    def parent(args, **_kwargs):
        return subprocess.CompletedProcess(args, 0, "10\n" if args[2] == "99" else "1\n", "")
    monkeypatch.setattr(app.subprocess, "run", parent)
    assert app.parent_owns_request(10)
    assert not app.parent_owns_request(88)


def test_packaged_app_and_legacy_cli_without_source_checkout(tmp_path):
    package = tmp_path / "installed package"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    root = workspace(tmp_path)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.pop("PYTHONPATH", None)
    for operation in ("capabilities", "remote-ci.observe"):
        result = subprocess.run([sys.executable, str(package / "cli.py"), "app"],
                                input=json.dumps(request(root, operation)), text=True,
                                capture_output=True, cwd=root, env=env, timeout=20)
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)["ok"]
    epic = root / "epics/E9999-demo"
    task = epic / "T0001-one"
    task.mkdir(parents=True)
    for task_id, expected in (
        ("T0001", {"exitCode": 0, "stdout": "", "stderr": "  warning: no root checklist.md found for T0001\n"}),
        ("T0002", {"exitCode": 1, "stdout": "", "stderr": f"Error: No folder matching T0002-* in {epic}\n"}),
    ):
        req = request(root, "summaries.regenerate", {"epic": epic.name, "task": task_id})
        result = subprocess.run([sys.executable, str(package / "cli.py"), "app"],
                                input=json.dumps(req), text=True, capture_output=True, cwd=root, env=env, timeout=20)
        assert result.returncode == 0, result.stderr
        envelope = json.loads(result.stdout)
        assert envelope["ok"] and envelope["result"] == expected
        assert envelope["effects"] == ["generated-summaries"]
    for args in (["--version"],):
        result = subprocess.run([sys.executable, str(package / "cli.py"), *args], capture_output=True, text=True, cwd=root, env=env, timeout=20)
        assert result.returncode == 0, result.stderr


def test_branch_observation_without_git_identity_returns_structured_refusal(tmp_path):
    root = workspace(tmp_path)
    response = app.respond(request(root, 'remote-ci.observe'), 'test')
    assert not response['ok'] and 'Git identity unavailable' in response['error']['message']
    assert not (root / '.git').exists()


def test_native_callers_cannot_bypass_app_contract():
    source = PACKAGE.parents[1] / "src-tauri/src"
    commands = ("validate-harness", "validate-harness-core", "kanban-remote-ci", "dev-process-audit", "sync-progress")
    import re
    for path in source.rglob("*.rs"):
        if path.name.endswith("tests.rs"):
            continue
        production = path.read_text().split("#[cfg(test)]\nmod tests", 1)[0]
        assert not re.search(r'\.arg\s*\([^\n]*rh-[a-z-]+\.py', production), path
        if path.name != "app_operations.rs":
            assert not re.search(r'(?:resolve_executable|resolved_path|Command::new)\("pivan-harness"\)', production), path
        for command in commands:
            assert not re.search(r'(?:\.arg\(\s*|[\[,]\s*)"' + re.escape(command) + r'"\s*[,\)\]]', production), (path, command)
    assert re.search(r'command\s*\.arg\("app"\)', (source / "app_operations.rs").read_text())


def test_ready_digest_shared_with_legacy_verifier_and_read_only(tmp_path):
    root = workspace(tmp_path)
    task = task_ready_fixture.finalize(root / "epics/E9999-demo/T0001-ready")
    before = {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    result = app.respond(request(root, "task.ready-verify", {"taskPath": str(task)}), "test")
    assert result["ok"] and result["effects"] == []
    legacy = subprocess.run([sys.executable, str(PACKAGE / "runtime/agent/rh-task-ready.py"), str(task), "--verify-only", str(root)], capture_output=True, text=True, timeout=20)
    assert legacy.returncode == 0, legacy.stderr
    assert legacy.stdout.strip() == result["result"]["digest"]
    assert before == {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    (task / ".lock").write_text("locked")
    rejected = app.respond(request(root, "task.ready-verify", {"taskPath": str(task)}), "test")
    assert not rejected["ok"] and "locked" in rejected["error"]["message"]


def test_ready_inspection_reuses_verifier_without_mutations_or_masking_io_errors(tmp_path):
    root = workspace(tmp_path)
    task = task_ready_fixture.finalize(root / "epics/E9999-demo/T0001-ready")
    def inspect():
        return app.respond(request(root, "task.ready-inspect", {"taskPath": str(task)}), "test")
    before = {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    assert inspect()["result"] == {"ready": True}
    assert before == {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    with (task / "checklist.md").open("a") as file:
        file.write("\nBlocked by: E9999/T0002 — predecessor must finish first\n")
    result = inspect()
    assert result["ok"] and result["effects"] == [] and result["result"]["ready"]
    (task.parent / "INDEX.md").write_text(task_ready_fixture.checklist_index_row(task) + "\n")
    blocked_bytes = {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    assert inspect()["result"] == {"ready": True}
    assert blocked_bytes == {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    with patch.object(app, "load_domain") as load:
        load.return_value.verify.side_effect = OSError("unreadable disk")
        result = inspect()
        assert not result["ok"] and "unreadable disk" in result["error"]["message"]
    rejected = app.respond(request(root, "task.ready-inspect", {"taskPath": "/foreign/T0001-task"}), "test")
    assert not rejected["ok"]


def test_targeted_ready_consumers_ignore_packet_and_generated_index_quality(tmp_path):
    root = workspace(tmp_path)
    task = task_ready_fixture.finalize(root / "epics/E9999-demo/T0001-ready")
    first = app.respond(request(root, "task.ready-verify", {"taskPath": str(task)}), "test")["result"]["digest"]
    for name in ("plan.md", "trace.md", "tech-spec.md"):
        (task / name).unlink(missing_ok=True)
    (task / "checklist.md").write_text("## Status: 🔴 Blocked\n[missing spec](tech-spec.md)\nTechnical specification: required\n")
    (task.parent / "INDEX.md").write_text("| T001 | malformed stale generated summary |\n")
    before = {str(p): p.read_bytes() for p in root.rglob("*") if p.is_file()}
    for operation in ("task.ready-verify", "task.ready-inspect"):
        result = app.respond(request(root, operation, {"taskPath": str(task)}), "test")
        assert result["ok"] and result["effects"] == []
        assert result["result"] == ({"digest": first} if operation.endswith("verify") else {"ready": True})
    legacy = subprocess.run([sys.executable, str(PACKAGE / "runtime/agent/rh-task-ready.py"), str(task), "--verify-only", str(root)], capture_output=True, text=True, timeout=20)
    assert legacy.returncode == 0, legacy.stderr
    assert legacy.stdout.strip() == first
    assert before == {str(p): p.read_bytes() for p in root.rglob("*") if p.is_file()}
    (task / "kanban.json").write_text('{"schemaVersion":2}\n')
    incompatible = (task / "kanban.json").read_bytes()
    result = app.respond(request(root, "task.ready-inspect", {"taskPath": str(task)}), "test")
    assert result["ok"] and result["result"]["ready"] is False
    assert "unsupported" in result["result"]["reason"]
    assert (task / "kanban.json").read_bytes() == incompatible


def fixture_module(relative):
    spec = importlib.util.spec_from_file_location("app_fixture_" + Path(relative).stem, PACKAGE / "tests" / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def remote_fixture(tmp_path, monkeypatch):
    import remote_ci_observation as observation
    import remote_ci_registration as remote
    from remote_ci_receipt_compat import build_request
    root = workspace(tmp_path)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    task = root / "epics/E0001-demo/T0001-demo"
    task.mkdir(parents=True)
    path = task / "kanban.json"
    req = build_request(kanban_path=path, owner="acme", name="repo", repo_label="repo", kind="feature",
                              workflow={"name": "CI", "path": None, "id": None}, required_checks=[], target_branch="feature",
                              target_ref="refs/heads/feature", required_sha="abc123", pull_request={"number": 1, "url": "https://github.com/acme/repo/pull/1"}, registered_at="2026-09-20T11:00:00Z", state="merge-pending")
    metadata = fixture_module("agent/remote_ci_fixture.py").canonical()
    metadata["remoteCi"] = {"activeRequests": [req], "runHistory": []}
    metadata["handoffEvidence"] = "Local validation passed; final smoke passed; Release notes: fragment added."
    path.write_text(json.dumps(metadata))
    pr = dict(number=1, url=req["pullRequest"]["url"], state="OPEN", headRefName="feature", headRefOid="abc123", baseRefName="main", statusCheckRollup=[])
    wire = json.loads((PACKAGE / "tests/fixtures/exact-merge-control-v1.json").read_text())
    wire.update(headSha="abc123", baseBranch="main")
    req["mergeDelegation"] = wire
    path.write_text(json.dumps(metadata))
    metadata = json.loads(path.read_text())
    req = metadata["remoteCi"]["activeRequests"][0]
    provider = fixture_module("agent/hosted_check_fixtures.py")
    monkeypatch.setattr(observation, "_gh_json", lambda args: provider.no_workflows(pr)(args))
    return remote, path, req, metadata, pr


def test_removed_background_merge_executor_is_not_an_app_capability(tmp_path, monkeypatch):
    remote, path, *_ = remote_fixture(tmp_path, monkeypatch)
    before = path.read_bytes()
    for name in ("process_merge_pending_request", "gh_command", "observe_kanban"):
        assert not hasattr(remote, name)
    root = path.parents[3]
    payload = {"taskPath": str(path.parent), "requestId": "r", "action": "revoke", "expectedHead": "abc123",
               "baseBranch": "main", "generation": "1", "origin": "ui", "messageId": "none"}
    with patch.object(app, "execute", side_effect=AssertionError("must not execute")):
        handoff = app.respond(request(root, "remote-ci.merge-handoff"), "test")
        control = app.respond(request(root, "remote-ci.merge-control", payload), "test")
    assert not handoff["ok"] and not control["ok"]
    assert control["error"] == handoff["error"]
    assert control["error"]["category"] == "invalid-request"
    assert control["effects"] == handoff["effects"] == []
    assert path.read_bytes() == before


def test_duplicate_operation_lock_refuses_without_mutation(tmp_path, monkeypatch):
    remote, path, *_ = remote_fixture(tmp_path, monkeypatch)
    with remote.operation_lock(path):
        with pytest.raises(RuntimeError, match="already in progress"):
            with remote.operation_lock(path):
                pytest.fail("duplicate operation acquired lock")


def test_observation_imports_the_selected_packages_application_module(tmp_path):
    root = workspace(tmp_path)
    subprocess.run(['git', 'init', '-q', str(root)], check=True)
    package = tmp_path / 'selected package with spaces'
    shutil.copytree(PACKAGE / 'runtime', package / 'runtime', ignore=shutil.ignore_patterns('__pycache__'))
    for module in PACKAGE.glob('*.py'):
        shutil.copy2(module, package / module.name)
    code = '''
from pathlib import Path
import sys
sys.path.insert(0, sys.argv[1])
import app_interface
assert str(Path(sys.argv[1]) / 'runtime/agent') not in sys.path
status = app_interface.main([], 'test')
selected = sys.modules['remote_ci_registration']
assert Path(selected.__file__).resolve().parent == app_interface.RUNTIME_ROOT / 'agent'
raise SystemExit(status)
'''
    result = subprocess.run([sys.executable, '-I', '-c', code, str(package)], cwd=root, text=True,
                            input=json.dumps(request(root, 'remote-ci.observe')), capture_output=True, check=False)
    assert result.returncode == 0, result.stderr
    response = json.loads(result.stdout)
    assert response['ok'] and response['result']['summary']['enrolledRepositories'] == 0


def test_public_observation_is_versioned_preserves_legacy_and_isolates_bad_seed(tmp_path, monkeypatch):
    import branch_health
    from branch_health_provider import Provider
    remote, path, *_ = remote_fixture(tmp_path, monkeypatch)
    root = path.parents[3]
    bad = root / "epics/E0001-demo/T0002-bad/kanban.json"
    bad.parent.mkdir()
    bad.write_text('{')
    for target in (path.parent, bad.parent):
        (target / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    before = path.read_bytes()
    def query(endpoint):
        if endpoint == 'repos/acme/repo': return {'id': 1, 'full_name': 'acme/repo'}
        if endpoint.startswith('repos/acme/repo/branches?'): return []
        if endpoint.startswith('repos/acme/repo/actions/workflows?'): return {'total_count': 0, 'workflows': []}
        raise AssertionError('unexpected provider query: ' + endpoint)
    with patch.object(branch_health, 'Provider', side_effect=lambda: Provider(query)):
        for _ in range(2):
            response = app.respond(request(root, 'remote-ci.observe'), 'test')
            assert response['ok'] and response['effects'] == ['local-ci-evidence', 'pr-change-size-record']
            result = response['result']
            assert result['schemaVersion'] == 2 and result['summary']['enrolledRepositories'] == 1
            assert result['repositories'][0]['eligibility']['state'] == 'active'
            assert result['summary']['activeRepositories'] == 0
            assert result['selectionIncomplete'] is True and result['summary']['unavailable'] > 0
            assert result['summary']['branches'] == 0 and len(result['diagnostics']) == 2
            assert 'delegations' not in result
    assert path.read_bytes() == before and bad.read_text() == '{'


def test_validation_repair_and_summary_share_legacy_behavior(tmp_path, monkeypatch):
    fixtures = fixture_module("ci/test_validate_harness_generated_progress_repair.py")
    root = fixtures.prepare_workspace(tmp_path)
    poison = tmp_path / "startup.sh"
    poison.write_text('export PIVAN_WORKSPACE_ROOT="/nonexistent-poisoned-workspace"\nexit 99\n')
    monkeypatch.setenv("BASH_ENV", str(poison))
    monkeypatch.setenv("ENV", str(poison))
    before = {path: path.read_bytes() for path in root.rglob("*.md")}
    readonly = app.respond(request(root, "workspace.validate"), "test")
    assert readonly["ok"]
    assert all(path.read_bytes() == content for path, content in before.items())
    repaired = app.respond(request(root, "workspace.check-and-repair"), "test")
    assert repaired["ok"] and repaired["result"]["exitCode"] == 0, repaired
    assert "generated progress repair completed" in repaired["result"]["stdout"]
    snapshot = {path: path.read_bytes() for path in root.rglob("*.md")}
    repeated = app.respond(request(root, "workspace.check-and-repair"), "test")
    assert repeated["result"]["exitCode"] == 0
    assert all(path.read_bytes() == content for path, content in snapshot.items())
    summary = app.respond(request(root, "summaries.regenerate", {"epic": "E9999-test-epic", "task": "T0001"}), "test")
    assert summary["ok"] and summary["result"]["exitCode"] == 0, summary
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    for command, args in [("validate-harness", []), ("validate-harness", ["--repair-generated-progress", "--local-check-noise-policy"]), ("sync-progress", ["E9999-test-epic", "T0001"])]:
        completed = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(root), command, *args], capture_output=True, text=True, env=env)
        assert completed.returncode == 0, completed.stdout + completed.stderr


def pr_bearing_check_workspace(tmp_path):
    fixtures = fixture_module("ci/test_validate_harness_generated_progress_repair.py")
    root = fixtures.prepare_workspace(tmp_path)
    task = root / "epics/E9999-test-epic/T0001-one"
    fixtures.write_kanban(task, lane="Review/PR", run_state="succeeded", substate="Done evidence pending")
    path = task / "kanban.json"
    value = json.loads(path.read_text())
    value["handoffEvidence"] = "Local validation passed; final smoke passed; Release notes: not required — fixture."
    value["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "feature",
                              "deployTarget": None, "pullRequests": [{"number": 12,
                              "url": "https://github.com/example/fixture/pull/12", "state": "merged",
                              "ci": "passed", "taskLink": "present"}]}]
    path.write_text(json.dumps(value))
    (task / ".lock").write_text(json.dumps({"owner": "Fixture", "started": "2026-07-16T13:45:00Z"}))
    return root


@pytest.mark.parametrize("copied", [False, True])
def test_check_pins_nested_python_for_pr_bearing_terminal_verifier(tmp_path, monkeypatch, copied):
    root = pr_bearing_check_workspace(tmp_path)
    package = PACKAGE
    if copied:
        package = tmp_path / "installed payload/harness"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__"))
        (package / "VERSION").write_text("9.9.9\n")
    poison = tmp_path / "project bin"
    poison.mkdir()
    marker = poison / "ambient-called"
    (poison / "python3").write_text(f'#!/bin/sh\n: > "{marker}"\necho ambient-python >&2\nexit 91\n')
    (poison / "python3").chmod(0o755)
    monkeypatch.setenv("PATH", str(poison) + os.pathsep + os.environ["PATH"])
    monkeypatch.setenv("VIRTUAL_ENV", str(poison))
    env = os.environ.copy()
    before = {path: path.read_bytes() for path in root.rglob("*")
              if path.is_file() and ".git" not in path.parts and path.name not in {"README.md", "INDEX.md", "epic.md"}}

    def check():
        completed = subprocess.run([sys.executable, str(package / "cli.py"), "app"],
                                   input=json.dumps(request(root, "workspace.check-and-repair")),
                                   env=env, capture_output=True, text=True, timeout=30)
        assert completed.returncode == 0, completed.stderr
        response = json.loads(completed.stdout)
        assert response["ok"], response
        return response["result"]

    result = check()
    assert result["exitCode"] == 0, result
    assert "close-eligible task lock" in result["stdout"]
    assert "generated progress repair completed" in result["stdout"]
    assert not marker.exists()
    assert all(path.read_bytes() == content for path, content in before.items())
    task = root / "epics/E9999-test-epic/T0001-one"
    (task / "kanban.json").write_text('{"schemaVersion":1,"classification":{"workType":"test","area":"kanban"}}')
    rejected = check()
    assert rejected["exitCode"] != 0
    assert "schema drift" in rejected["stdout"] + rejected["stderr"]
    assert not marker.exists()


def test_safe_cleanup_preserves_partial_effect_result_without_live_termination(tmp_path, monkeypatch):
    root = workspace(tmp_path)
    monkeypatch.syspath_prepend(str(app.RUNTIME_ROOT))
    import dev_process_audit as audit
    partial = audit.ApplyResult("safe-only", [], [], ["permission denied"], 0)
    with patch.object(app, "load_domain", side_effect=AssertionError("command script loaded")), patch.object(
        audit, "cleanup_safe", return_value=([], ["scan unavailable"], partial),
    ) as cleanup:
        result = app.respond(request(root, "processes.cleanup-safe"), "test")
    assert result["ok"]
    assert result["effects"] == ["safe-stale-process-termination"]
    assert result["result"] == {"errors": ["scan unavailable"], "groups": [], "apply": {
        "mode": "safe-only", "stopped_groups": [], "skipped_groups": [], "errors": ["permission denied"], "reclaimed_rss_kb": 0,
    }}
    cleanup.assert_called_once_with(root.resolve())


@pytest.mark.parametrize("payload", [
    {"checkout": "relative/path", "base": "a" * 40},
    {"checkout": "/abs/checkout", "base": "main"},
    {"checkout": "/abs/checkout", "base": "A" * 40},
    {"checkout": "/abs/checkout"},
])
def test_change_size_refuses_unbound_checkouts_and_refs_before_dispatch(tmp_path, payload):
    root = workspace(tmp_path)
    with patch.object(app, "execute", side_effect=AssertionError("must not dispatch")):
        result = app.respond(request(root, "git.change-size", payload), "test")
    assert result["ok"] is False and result["effects"] == []


def test_change_size_measures_the_worktree_read_only(tmp_path):
    import subprocess
    root = workspace(tmp_path)
    repo = tmp_path / "repo"
    repo.mkdir()
    def git(*args):
        return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True).stdout.strip()
    git("init", "-q", "-b", "main")
    git("config", "user.email", "t@example.invalid")
    git("config", "user.name", "t")
    git("config", "commit.gpgsign", "false")
    (repo / "a.ts").write_text("a\n")
    git("add", "-A")
    git("commit", "-qm", "seed")
    base = git("rev-parse", "HEAD")
    (repo / "a.ts").write_text("a\nb\n")
    (repo / "docs").mkdir()
    (repo / "docs/x.md").write_text("doc\n")
    before = git("status", "--porcelain")
    response = app.respond(request(root, "git.change-size", {"checkout": str(repo), "base": base}), "test")
    assert response["ok"] and response["effects"] == []
    totals = response["result"]["totals"]["all"]
    assert (totals["files"], totals["linesAdded"]) == (2, 2)
    assert response["result"]["mergeCommit"] is None
    assert git("status", "--porcelain") == before
