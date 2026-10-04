"""Contract, architecture and installed-package tests for the independent app API."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from unittest.mock import patch

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PACKAGE))
import app_interface as app

sys.path.insert(0, str(PACKAGE / "tests/agent"))
from test_task_delivery import (fixture as delivery_fixture, evidence_fixture, task,
                                current_fixture_writer, merged_source, git)


def workspace(tmp_path):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    (root / "AGENTS.md").write_text("")
    (root / "README.md").write_text("# Workspace\n")
    (root / "epics").mkdir()
    return root


def request(root, operation, payload=None):
    return dict(version=1, id="test-1", operation=operation, workspace=str(root), payload=payload or {})


def test_capabilities_and_validation_fail_before_effects(tmp_path):
    root = workspace(tmp_path)
    assert app.respond(request(root, "capabilities"), "test")["result"]["operations"] == list(app.OPERATIONS)
    invalid = [request(root, "run"), request(root, "remote-ci.observe", {"authorized": True}),
               {**request(root, "processes.cleanup-safe"), "version": 2},
               request(root, "summaries.regenerate", {"epic": "../../elsewhere", "task": "T0001"}),
               request(root, "remote-ci.execute-delegation", {"taskPath": "/elsewhere/T0001-x", "requestId": "x", "expectedHead": "a"})]
    with patch.object(app, "execute", side_effect=AssertionError("must not execute")):
        for item in invalid:
            result = app.respond(item, "test")
            assert not result["ok"]
            assert result["effects"] == []


@pytest.mark.parametrize("operation,effects", app.OPERATIONS.items())
def test_independent_adapter_preserves_structured_domain_results(tmp_path, operation, effects):
    root = workspace(tmp_path)
    epic = root / "epics/E0001-demo"
    task = epic / "T0001-demo"
    task.mkdir(parents=True)
    payload = {"epic": epic.name, "task": "T0001"} if operation == "summaries.regenerate" else {}
    if operation == "remote-ci.execute-delegation":
        payload = {"taskPath": str(task), "requestId": "r", "expectedHead": "a"}
    if operation in ("task.ready-verify", "task.ready-inspect", "task.evidence-assess"):
        payload = {"taskPath": str(task)}
    if operation == "retention.sweep":
        payload = {"parentPid": str(os.getppid())}
    if operation.startswith("source-worktree."):
        payload = {"parentPid": str(os.getppid()), "checkout": "/configured/worktrees/demo/task"}
        if operation.endswith("remove"):
            payload["expected"] = "a" * 64
    domain_result = {"exitCode": 3, "errors": ["partial failure"], "active": 2}
    with patch.object(app, "execute", return_value=domain_result) as execute:
        result = app.respond(request(root, operation, payload), "test")
    assert result["ok"] and result["result"] == domain_result
    assert result["effects"] == effects
    assert execute.call_args.args == (operation, root, payload)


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
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.pop("PYTHONPATH", None)
    for operation in ("capabilities", "remote-ci.observe"):
        result = subprocess.run([sys.executable, str(package / "cli.py"), "app"],
                                input=json.dumps(request(root, operation)), text=True,
                                capture_output=True, cwd=root, env=env, timeout=20)
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout)["ok"]
    for args in (["--version"], ["--workspace", str(root), "kanban-remote-ci", "observe", "--workspace", str(root)]):
        result = subprocess.run([sys.executable, str(package / "cli.py"), *args], capture_output=True, text=True, cwd=root, env=env, timeout=20)
        assert result.returncode == 0, result.stderr


def test_worktree_app_dispatch_reports_real_contention_and_recovers_after_release(tmp_path):
    """Real CLI/OS fence, no admission or dispatch mocks; target stays protected."""
    import fcntl
    root = workspace(tmp_path)
    trees = tmp_path / "worktrees"
    checkout = trees / "demo/task"
    checkout.mkdir(parents=True)
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env.pop("PYTHONPATH", None)
    env["PIVAN_WORKTREE_ROOT"] = str(trees)
    frame = request(root, "source-worktree.inspect", {
        "parentPid": str(os.getpid()), "checkout": str(checkout),
    })
    def inspect():
        completed = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "app"],
                                   input=json.dumps(frame), text=True, capture_output=True,
                                   cwd=root, env=env, timeout=20)
        assert completed.returncode == 0, completed.stderr
        response = json.loads(completed.stdout)
        assert response["ok"] and response["effects"] == []
        return response["result"]
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        shared = inspect()
        assert shared["state"] == "refused" and "admission busy" not in shared["reason"]
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        busy = inspect()
        assert busy["state"] == "refused" and busy["branch"] == busy["token"] == ""
        assert "admission busy" in busy["reason"]
    finally:
        os.close(fd)
    # A new request now reaches ownership validation, not stale/self-held admission.
    released = inspect()
    assert released["state"] == "refused" and "admission busy" not in released["reason"]
    assert checkout.exists()  # Missing ownership must still fail closed.
    assert "Recheck" in busy["reason"] and "not identified" in busy["reason"]
    assert "later sweep" not in busy["reason"]


def test_native_callers_cannot_bypass_app_contract():
    source = PACKAGE.parents[1] / "src-tauri/src"
    commands = ("validate-harness", "validate-harness-core", "kanban-remote-ci", "dev-process-audit", "sync-progress")
    import re
    for path in source.rglob("*.rs"):
        if path.name.endswith("tests.rs"):
            continue
        production = path.read_text().split("#[cfg(test)]\nmod tests", 1)[0]
        assert not re.search(r'\.arg\s*\([^\n]*rh-[a-z-]+\.py', production), path
        # Operator-facing diagnostic text is allowed, command arguments are not.
        if path.name != "app_operations.rs":
            assert not re.search(r'(?:resolve_executable|resolved_path|Command::new)\("pivan-harness"\)', production), path
        for command in commands:
            assert not re.search(r'(?:\.arg\(\s*|[\[,]\s*)"' + re.escape(command) + r'"\s*[,\)\]]', production), (path, command)
    assert re.search(r'command\s*\.arg\("app"\)', (source / "app_operations.rs").read_text())


def test_historical_hosted_recovery_cannot_be_enrolled_or_invoked():
    source = PACKAGE.parents[1] / 'src-tauri/src'
    assert not (PACKAGE / 'runtime/hosted-ci-recovery-protocol.json').exists()
    assert not (source / 'ci_recovery.rs').exists()
    assert not (source / 'ci_recovery').exists()
    for relative in ('task_start.rs', 'pi_rpc_ops.rs', 'transport.rs', 'pi_live/notification.rs'):
        code = (source / relative).read_text()
        for retired in ('crate::ci_recovery::', 'recovery_grant', 'seal_hosted', 'resume_hosted', 'request_recovery_guarded'):
            assert retired not in code, (relative, retired)
    driver = (source.parent / 'test-fixtures/pi_error_rpc_driver.py').read_text()
    assert 'PIVAN_CI_RECOVERY_FIXTURE_TASK' not in driver and '"ci-stop"' not in driver
    # Current remote evidence still reaches informational-only notification.
    assert 'crate::ci_notifications::observe' in (source / 'transport.rs').read_text()
    assert 'pending_notification =' in (source / 'pi_live/notification.rs').read_text()


def test_ready_digest_shared_with_legacy_verifier_and_read_only(tmp_path):
    root = workspace(tmp_path)
    fixture = fixture_module("agent/test_rh_task_ready.py")
    task = fixture.finalize(root / "epics/E9999-demo/T0001-ready")
    before = {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    result = app.respond(request(root, "task.ready-verify", {"taskPath": str(task)}), "test")
    assert result["ok"] and result["effects"] == []
    assert result["result"]["digest"] == fixture.ready.verify(task, root)
    legacy = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(root), "task-ready", str(task), "--verify-only", str(root)], capture_output=True, text=True, timeout=20)
    assert legacy.returncode == 0, legacy.stderr
    assert legacy.stdout.strip() == result["result"]["digest"]
    assert before == {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    (task / ".lock").write_text("locked")
    rejected = app.respond(request(root, "task.ready-verify", {"taskPath": str(task)}), "test")
    assert not rejected["ok"] and "locked" in rejected["error"]["message"]


def test_ready_inspection_reuses_verifier_without_mutations_or_masking_io_errors(tmp_path):
    root = workspace(tmp_path)
    fixture = fixture_module("agent/test_rh_task_ready.py")
    task = fixture.finalize(root / "epics/E9999-demo/T0001-ready")
    def inspect():
        return app.respond(request(root, "task.ready-inspect", {"taskPath": str(task)}), "test")
    before = {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    assert inspect()["result"] == {"ready": True}
    assert before == {str(path): path.read_bytes() for path in root.rglob("*") if path.is_file()}
    with (task / "checklist.md").open("a") as file:
        file.write("\nBlocked by: E9999/T0002 — predecessor must finish first\n")
    result = inspect()
    assert result["ok"] and result["effects"] == [] and not result["result"]["ready"]
    assert "unblocked" in result["result"]["reason"]
    with patch.object(app, "load_domain") as load:
        load.return_value.verify.side_effect = OSError("unreadable disk")
        result = inspect()
        assert not result["ok"] and "unreadable disk" in result["error"]["message"]
    rejected = app.respond(request(root, "task.ready-inspect", {"taskPath": "/foreign/T0001-task"}), "test")
    assert not rejected["ok"]


def fixture_module(relative):
    spec = importlib.util.spec_from_file_location("app_fixture_" + Path(relative).stem, PACKAGE / "tests" / relative)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def remote_fixture(delivery_fixture):
    """Real current source/checks/squash; only provider transport is replaced."""
    return prepare_remote_fixture(delivery_fixture, qualified=True)


@pytest.fixture
def unqualified_remote_fixture(delivery_fixture):
    """Early metadata refusals must not reach source/evidence preparation."""
    return prepare_remote_fixture(delivery_fixture, qualified=False)


def prepare_remote_fixture(delivery_fixture, *, qualified):
    spec = importlib.util.spec_from_file_location("remote_contract", PACKAGE / "runtime/agent/rh-kanban-remote-ci.py")
    remote = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(remote)
    folder, repo, _ = delivery_fixture
    if qualified:
        metadata, merged = merged_source(delivery_fixture)
        git(repo, 'update-ref', 'refs/remotes/origin/main', git(repo, 'rev-parse', 'HEAD^'))
    else:
        # Explicit unqualified provider projection, not fabricated helper proof.
        metadata = json.loads((folder / 'kanban.json').read_text())
        metadata['repositories'][0]['pullRequests'] = [{'number': 7,
            'url': 'https://github.com/fixture/fixture/pull/7', 'state': 'OPEN',
            'ci': 'success', 'taskLink': str(folder)}]
        merged = {'number': 7, 'url': 'https://github.com/fixture/fixture/pull/7',
                  'headRefOid': git(repo, 'rev-parse', 'HEAD'), 'headRefName': 'feature',
                  'baseRefName': 'main', 'statusCheckRollup': [], 'mergeCommit': None}
    metadata['repositories'][0]['pullRequests'][0]['state'] = 'OPEN'
    metadata.update(modeType='Dispatcher-managed', autonomyLevel='A3')
    path = folder / 'kanban.json'
    pr = {**merged, 'state': 'OPEN', 'mergeCommit': None, 'mergedAt': None}
    req = remote.build_request(kanban_path=path, owner='fixture', name='fixture', repo_label='fixture', kind='feature',
        workflow={'name': 'CI', 'path': '.github/workflows/ci.yaml', 'id': None}, required_checks=['Tests'],
        target_branch='feature', target_ref='refs/heads/feature', required_sha=pr['headRefOid'],
        pull_request={'number': 7, 'url': pr['url']}, registered_at='2026-10-01T12:00:00Z', state='merge-pending')
    metadata['remoteCi'] = {'activeRequests': [req], 'runHistory': []}
    path.write_text(json.dumps(metadata))
    return remote, path, req, metadata, pr, merged, repo


def merged_command(repo, proof):
    def execute(args):
        assert args == ['pr', 'merge', '7', '--repo', 'fixture/fixture', '--squash', '--match-head-commit', proof['headRefOid']]
        git(repo, 'update-ref', 'refs/remotes/origin/main', proof['mergeCommit']['oid'])
        return subprocess.CompletedProcess(args, 0, '', '')
    return execute


def test_observation_never_merges_and_retains_delegation(remote_fixture):
    remote, path, req, metadata, pr, _, _ = remote_fixture
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', side_effect=AssertionError('observation must not mutate')):
        action, updated, _ = remote.process_merge_pending_request(path, metadata, req, [], allow_merge=False)
    assert action == 'retained' and updated == req


@pytest.mark.parametrize('change', ['head', 'draft', 'closed', 'review', 'gate', 'autonomy', 'forbidden', 'task', 'request', 'pr', 'concurrent', 'historical', 'stop', 'pause'])
def test_stale_or_revoked_delegation_cannot_merge(request, change):
    # Shared action assessment (not runner-role admission) owns these gates;
    # retain genuine source/helper facts for them. Early identity/PR/role
    # refusals must not need a merged source or evidence execution at all.
    evidence_owned = change in {'request', 'gate', 'forbidden', 'stop', 'pause'}
    selected = request.getfixturevalue('remote_fixture' if evidence_owned else 'unqualified_remote_fixture')
    remote, path, req, metadata, pr, _, _ = selected
    if change == 'head': pr['headRefOid'] = 'f' * 40
    if change == 'draft': pr['isDraft'] = True
    if change == 'closed': pr['state'] = 'CLOSED'
    if change == 'review': pr['reviewDecision'] = 'REVIEW_REQUIRED'
    if change == 'gate': metadata['hitlGates']['reviewPr'] = True
    if change == 'autonomy': metadata['autonomyLevel'] = 'A1'
    if change == 'forbidden': metadata['forbiddenActions'] = ['merge']
    if change == 'task': req['taskId'] = 'T0002'
    if change == 'request': req['requestId'] = 'wrong'
    if change == 'pr': pr['number'] = 2
    if change == 'historical': metadata['schemaVersion'] = 2
    if change in ('stop', 'pause'): metadata['scheduler'][change + 'Requested'] = True
    path.write_text('{}' if change == 'concurrent' else json.dumps(metadata))
    before = path.read_bytes()
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', side_effect=AssertionError('must not merge')):
        if evidence_owned:
            with pytest.raises(RuntimeError):
                remote.process_merge_pending_request(path, metadata, req, [])
        else:
            # A missing prerequisite must not accidentally supply the refusal.
            with patch.object(remote, 'validate_delegation_evidence', side_effect=AssertionError('early predicate failed to refuse')):
                with pytest.raises(RuntimeError):
                    remote.process_merge_pending_request(path, metadata, req, [])
    assert path.read_bytes() == before


def test_unqualified_metadata_baseline_reaches_evidence_owner(unqualified_remote_fixture):
    remote, path, req, metadata, pr, _, _ = unqualified_remote_fixture
    with patch.object(remote, 'pr_view_for_request', return_value=pr), \
         patch.object(remote, 'gh_command', side_effect=AssertionError('no fabricated merge authority')), \
         patch.object(remote, 'validate_delegation_evidence', side_effect=RuntimeError('baseline reached evidence owner')):
        with pytest.raises(RuntimeError, match='baseline reached evidence owner'):
            remote.process_merge_pending_request(path, metadata, req, [])


def test_checked_merge_is_head_bound_and_restart_reconciles(remote_fixture):
    remote, path, req, metadata, pr, merged, repo = remote_fixture
    with patch.object(remote, 'pr_view_for_request', side_effect=[pr, merged]), patch.object(remote, 'gh_command', side_effect=merged_command(repo, merged)) as merge:
        action, base, _ = remote.process_merge_pending_request(path, metadata, req, [])
    assert action == 'merged' and base['requiredSha'] == merged['mergeCommit']['oid']
    assert merge.call_args.args[0][-2:] == ['--match-head-commit', pr['headRefOid']]
    with patch.object(remote, 'pr_view_for_request', return_value=merged), patch.object(remote, 'gh_command', side_effect=AssertionError('already merged')):
        assert remote.process_merge_pending_request(path, metadata, req, [])[0] == 'merged'


def test_delegation_marker_without_completion_evidence_cannot_merge(remote_fixture):
    remote, path, req, metadata, pr, _, _ = remote_fixture
    metadata['handoffEvidence'] = 'merge-pending registered; all checks and smoke passed'
    path.write_text(json.dumps(metadata))
    (path.parent / 'state' / 'delivery-facts.json').unlink()
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', side_effect=AssertionError('request marker is not permission')):
        with pytest.raises(RuntimeError, match='delivery-facts'):
            remote.process_merge_pending_request(path, metadata, req, [])


def test_duplicate_operation_lock_refuses_without_mutation(remote_fixture):
    remote, path, *_ = remote_fixture
    with remote.operation_lock(path):
        with pytest.raises(RuntimeError, match='already in progress'):
            with remote.operation_lock(path):
                pytest.fail('duplicate operation acquired lock')


@pytest.mark.parametrize('confirmation', ['unconfirmed', 'unavailable', 'wrong-pr'])
def test_uncertain_merge_confirmation_retains_reconcilable_delegation(remote_fixture, confirmation):
    remote, path, req, metadata, pr, merged, repo = remote_fixture
    after = RuntimeError('network unavailable') if confirmation == 'unavailable' else dict(pr)
    if confirmation == 'wrong-pr':
        after.update(number=999, state='MERGED', mergeCommit=merged['mergeCommit'])
    with patch.object(remote, 'pr_view_for_request', side_effect=[pr, after]), patch.object(remote, 'gh_command', side_effect=merged_command(repo, merged)):
        action, updated, _ = remote.process_merge_pending_request(path, metadata, req, [])
    assert action == 'retained' and updated['state'] == 'merge-pending'
    assert updated['lastObservation']['status'] == 'merge-unconfirmed'


def test_observation_noop_malformed_neighbor_and_post_merge_write_recovery(remote_fixture):
    remote, path, req, metadata, pr, merged, repo = remote_fixture
    root = path.parents[3]
    bad = path.parent.parent / 'T1000-bad/kanban.json'
    bad.parent.mkdir()
    bad.write_text('{')
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', side_effect=AssertionError('observation cannot merge')):
        first = remote.observe_workspace_result(root, allow_merge=False)
        before = path.read_bytes()
        second = remote.observe_workspace_result(root, allow_merge=False)
    assert first['tasks'] == second['tasks'] == 2
    assert second['unavailable'] == 1 and second['mergePending'] == 1
    assert not second['changed'] and path.read_bytes() == before
    assert second['delegations'] == [{'taskPath': str(path.parent), 'requestId': req['requestId'], 'expectedHead': pr['headRefOid']}]
    with patch.object(remote, 'pr_view_for_request', side_effect=[pr, merged]), patch.object(remote, 'gh_command', side_effect=merged_command(repo, merged)), patch.object(remote, 'atomic_write_if_changed', side_effect=SystemExit('concurrent write')):
        with pytest.raises(SystemExit):
            remote.observe_kanban(path)
    assert json.loads(path.read_text())['remoteCi']['activeRequests'][0]['kind'] == 'feature'
    with patch.object(remote, 'pr_view_for_request', return_value=merged), patch.object(remote, 'gh_command', side_effect=AssertionError('must reconcile not remerge')):
        result = remote.observe_kanban(path, allow_merge=False)
    assert result['resolved'] == 1
    assert json.loads(path.read_text())['remoteCi']['activeRequests'][0]['requiredSha'] == merged['mergeCommit']['oid']


@pytest.mark.parametrize('status', ['failed', 'needs-operator', 'running', 'not-started', None])
def test_unresolved_guardrail_blocks_delegated_merge(unqualified_remote_fixture, status):
    remote, path, req, metadata, pr, _, _ = unqualified_remote_fixture
    metadata['guardrails'] = [{'label': 'required guardrail', 'status': status, 'checked': False,
                              'group': 'protection', 'evidence': None, 'reason': None, 'command': None}]
    path.write_text(json.dumps(metadata))
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', side_effect=AssertionError('guardrail prevents mutation')):
        with pytest.raises(RuntimeError, match='guardrail'):
            remote.process_merge_pending_request(path, metadata, req, [])


@pytest.mark.parametrize('restriction', [None, 'merge/deploy/release actions', 'Do not merge this task PR'])
def test_a3_alias_cannot_waive_explicit_restrictions(remote_fixture, restriction):
    remote, path, req, metadata, pr, merged, repo = remote_fixture
    metadata['autonomyLevel'] = 'A3 PR-prep'
    metadata['forbiddenActions'] = [] if restriction is None else [restriction]
    metadata['handoffEvidence'] = 'all checks failed; operator approval needed'  # prose is not a gate
    path.write_text(json.dumps(metadata))
    with patch.object(remote, 'pr_view_for_request', side_effect=[pr, merged]), patch.object(remote, 'gh_command', side_effect=merged_command(repo, merged)) as command:
        if restriction:
            with pytest.raises(RuntimeError, match='Explicit forbidden actions'):
                remote.process_merge_pending_request(path, metadata, req, [])
            command.assert_not_called()
        else:
            assert remote.process_merge_pending_request(path, metadata, req, [])[0] == 'merged'


@pytest.mark.parametrize('status,conclusion,expected', [('IN_PROGRESS', None, 'merge-pending'), ('COMPLETED', 'FAILURE', 'failed')])
def test_pending_and_failed_checks_never_bypass_github(remote_fixture, status, conclusion, expected):
    remote, path, req, metadata, pr, _, _ = remote_fixture
    pr['statusCheckRollup'] = [{'name': 'Tests', 'status': status, 'conclusion': conclusion}]
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', side_effect=AssertionError('checks prevent mutation')):
        assert remote.process_merge_pending_request(path, metadata, req, [])[1]['state'] == expected


@pytest.mark.parametrize('message,expected', [('required status check pending', 'merge-pending'), ('branch protection requires review', 'unavailable')])
def test_checked_merge_refusals_preserve_owner_and_do_not_bypass(remote_fixture, message, expected):
    remote, path, req, metadata, pr, _, _ = remote_fixture
    with patch.object(remote, 'pr_view_for_request', return_value=pr), patch.object(remote, 'gh_command', return_value=subprocess.CompletedProcess([], 1, '', message)) as merge:
        action, updated, _ = remote.process_merge_pending_request(path, metadata, req, [])
    assert action == 'retained' and updated['state'] == expected
    assert updated['lastObservation']['status'] == 'merge-refused'
    assert merge.call_count == 1
    assert '--admin' not in merge.call_args.args[0]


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
    for command, args in [("validate-harness-core", []), ("validate-harness", ["--repair-generated-progress", "--local-check-noise-policy"]), ("sync-progress", ["E9999-test-epic", "T0001"])]:
        completed = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(root), command, *args], capture_output=True, text=True, env=env)
        assert completed.returncode == 0, completed.stdout + completed.stderr


def test_safe_cleanup_preserves_partial_effect_result_without_live_termination(tmp_path):
    root = workspace(tmp_path)
    domain = app.load_domain("hygiene/rh-dev-process-audit.py")
    partial = domain.ApplyResult("safe-only", [], [], ["permission denied"], 0)
    with patch.object(app, "load_domain", return_value=domain), patch.object(domain, "build_audit", return_value=([], ["scan unavailable"])), patch.object(domain, "apply_safe_only", return_value=partial) as apply:
        result = app.respond(request(root, "processes.cleanup-safe"), "test")
    assert result["ok"]
    assert result["result"]["errors"] == ["scan unavailable"]
    assert result["result"]["apply"]["errors"] == ["permission denied"]
    apply.assert_called_once_with([], term_timeout=2.0)
