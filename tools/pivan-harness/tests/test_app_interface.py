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


def workspace(tmp_path):
    root = tmp_path / "workspace with spaces"
    root.mkdir()
    (root / "AGENTS.md").write_text("")
    (root / "README.md").write_text("# Workspace\n")
    (root / "epics").mkdir()
    return root


def request(root, operation, payload=None):
    return dict(version=1, id="test-1", operation=operation, workspace=str(root), payload=payload or {})


def test_storage_inventory_is_passive_without_catalog_validation_or_state_allocation(tmp_path):
    root = workspace(tmp_path)
    (root / "epics/E0001-demo/T00000-legacy").mkdir(parents=True)
    before = sorted(str(path.relative_to(root)) for path in root.rglob("*"))
    result = app.respond(request(root, "storage.disposable-inventory"), "test")
    assert result["ok"] and result["effects"] == []
    assert result["result"] == {"targets": [], "complete": True}
    assert sorted(str(path.relative_to(root)) for path in root.rglob("*")) == before
    with patch.object(app, "execute", side_effect=AssertionError("must not execute")):
        assert not app.respond(request(root, "storage.disposable-inventory", {"path": "/elsewhere"}), "test")["ok"]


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
    receipt = root / "tmp/.pivan-maintenance" / receipt_name(task, "disposable")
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
        payload = {"taskPath": str(task), "requestId": "r", "expectedHead": "a", "expectedGeneration": "1"}
    if operation == "remote-ci.merge-control":
        payload = {"taskPath": str(task), "requestId": "r", "action": "grant", "expectedHead": "a",
                   "baseBranch": "main", "generation": "0", "origin": "ui", "messageId": "none"}
    if operation == "remote-ci.merge-handoff":
        payload = {key: "native-fixture" for key in app.PAYLOAD_KEYS[operation]}
        payload["taskPath"] = str(task)
    if operation in ("task.ready-verify", "task.ready-inspect"):
        payload = {"taskPath": str(task)}
    if operation == "task.publication-reconcile":
        payload = {"requestPath": str(root / "pending-request.json"), "origin": "native-fixture"}
    if operation == "remote-ci.repair-start":
        payload = {"taskPath": str(task), "key": "a" * 64, "rpcSessionId": "exact", "sessionPath": str(root / "worker.jsonl")}
    if operation in ("remote-ci.repair-inspect", "remote-ci.repair-create"):
        payload = {"taskPath": str(task), "requestId": "selected"}
        if operation == "remote-ci.repair-create":
            payload.update(selection="exact-failed-job", action="create-only")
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
    assert result["ok"] and result["effects"] == [] and result["result"]["ready"]
    sync = fixture.ready.load("sync-progress")
    status, _, percent = sync.parse_checklist(task / "checklist.md")
    (task.parent / "INDEX.md").write_text(sync.format_task_index_row(task, "T0001", sync.make_progress_bar(percent), status) + "\n")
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
    fixture = fixture_module("agent/test_rh_task_ready.py")
    task = fixture.finalize(root / "epics/E9999-demo/T0001-ready")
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
    legacy = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(root), "task-ready", str(task), "--verify-only", str(root)], capture_output=True, text=True, timeout=20)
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


def remote_fixture(tmp_path):
    spec = importlib.util.spec_from_file_location("remote_contract", PACKAGE / "runtime/agent/rh-kanban-remote-ci.py")
    remote = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(remote)
    root = workspace(tmp_path)
    task = root / "epics/E0001-demo/T0001-demo"
    task.mkdir(parents=True)
    path = task / "kanban.json"
    req = remote.build_request(kanban_path=path, owner="acme", name="repo", repo_label="repo", kind="feature",
                              workflow={"name": "CI", "path": None, "id": None}, required_checks=[], target_branch="feature",
                              target_ref="refs/heads/feature", required_sha="abc123", pull_request={"number": 1, "url": "https://github.com/acme/repo/pull/1"}, registered_at="2026-09-20T11:00:00Z", state="merge-pending")
    metadata = fixture_module("agent/test_rh_kanban_remote_ci.py").canonical()
    metadata["remoteCi"] = {"activeRequests": [req], "runHistory": []}
    metadata["handoffEvidence"] = "Local validation passed; final smoke passed; Release notes: fragment added."
    path.write_text(json.dumps(metadata))
    pr = dict(number=1, url=req["pullRequest"]["url"], state="OPEN", headRefName="feature", headRefOid="abc123", baseRefName="main", statusCheckRollup=[])
    with patch.object(remote, "pr_view_for_request", return_value=pr):
        remote.merge_control(path, req["requestId"], "grant", "abc123", "main", 0, "ui")
    metadata = json.loads(path.read_text())
    req = metadata["remoteCi"]["activeRequests"][0]
    # Explicit disposable provider requirements/evidence, not ambient credentials.
    # The real evaluator remains active for pending/failure/unknown decisions.
    provider = fixture_module("agent/hosted_check_fixtures.py")
    remote._gh_json = lambda args: provider.no_workflows(pr)(args)
    return remote, path, req, metadata, pr


def process_unit(remote, path, metadata, req):
    # Unit seam only; test_exact_merge_delegation exercises the real durable boundary.
    return remote.process_merge_pending_request(path, metadata, req, [], begin_execution=lambda _: None)


def test_observation_never_merges_and_retains_delegation(tmp_path):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    with patch.object(remote, "pr_view_for_request", return_value=pr), patch.object(remote, "gh_command", side_effect=AssertionError("observation must not mutate")):
        action, updated, _ = remote.process_merge_pending_request(path, metadata, req, [], allow_merge=False)
    assert action == "retained" and updated == req


@pytest.mark.parametrize("change", ["head", "draft", "closed", "review", "revoked", "task", "request", "pr", "concurrent"])
def test_stale_or_revoked_delegation_cannot_merge(tmp_path, change):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    if change == "head": pr["headRefOid"] = "new"
    if change == "draft": pr["isDraft"] = True
    if change == "closed": pr["state"] = "CLOSED"
    if change == "review": pr["reviewDecision"] = "REVIEW_REQUIRED"
    if change == "revoked": req["mergeDelegation"]["state"] = "revoked"
    if change == "task": req["taskId"] = "T0002"
    if change == "request": req["requestId"] = "wrong"
    if change == "pr": pr["number"] = 2
    if change == "concurrent": path.write_text('{}')
    with patch.object(remote, "pr_view_for_request", return_value=pr), patch.object(remote, "gh_command", side_effect=AssertionError("must not merge")):
        with pytest.raises(RuntimeError):
            remote.process_merge_pending_request(path, metadata, req, [])


def test_checked_merge_is_head_bound_and_restart_reconciles(tmp_path):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    merged = {**pr, "state": "MERGED", "mergedAt": "2026-09-20T11:00:00Z", "mergeCommit": {"oid": "merge-sha"}}
    with patch.object(remote, "pr_view_for_request", side_effect=[pr, merged]), patch.object(remote, "gh_command", return_value=subprocess.CompletedProcess([], 0, "", "")) as merge:
        action, base, _ = process_unit(remote, path, metadata, req)
    assert action == "merged" and base["requiredSha"] == "merge-sha"
    assert merge.call_args.args[0][-2:] == ["--match-head-commit", "abc123"]
    with patch.object(remote, "pr_view_for_request", return_value=merged), patch.object(remote, "gh_command", side_effect=AssertionError("already merged")):
        assert remote.process_merge_pending_request(path, metadata, req, [])[0] == "merged"


def test_delegation_uses_its_own_authority_not_completion_evidence(tmp_path):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    metadata["handoffEvidence"] = "Local validation failed; not a passing certificate."
    path.write_text(json.dumps(metadata))
    merged = {**pr, "state": "MERGED", "mergedAt": "2026-09-20T11:00:00Z", "mergeCommit": {"oid": "merge-sha"}}
    with patch.object(remote, "pr_view_for_request", side_effect=[pr, merged]), patch.object(remote, "gh_command", return_value=subprocess.CompletedProcess([], 0, "", "")) as merge:
        action, base, _ = process_unit(remote, path, metadata, req)
    assert action == "merged" and base["requiredSha"] == "merge-sha"
    assert merge.call_args.args[0][-2:] == ["--match-head-commit", "abc123"]
    assert metadata["handoffEvidence"] == "Local validation failed; not a passing certificate."


def test_duplicate_operation_lock_refuses_without_mutation(tmp_path):
    remote, path, *_ = remote_fixture(tmp_path)
    with remote.operation_lock(path):
        with pytest.raises(RuntimeError, match="already in progress"):
            with remote.operation_lock(path):
                pytest.fail("duplicate operation acquired lock")


@pytest.mark.parametrize("confirmation", ["unconfirmed", "unavailable", "wrong-pr"])
def test_uncertain_merge_confirmation_retains_reconcilable_delegation(tmp_path, confirmation):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    after = RuntimeError("network unavailable") if confirmation == "unavailable" else dict(pr)
    if confirmation == "wrong-pr":
        after.update(number=999, state="MERGED", mergeCommit={"oid": "wrong-merge"})
    with patch.object(remote, "pr_view_for_request", side_effect=[pr, after]), patch.object(remote, "gh_command", return_value=subprocess.CompletedProcess([], 0, "", "")):
        action, updated, _ = process_unit(remote, path, metadata, req)
    assert action == "retained" and updated["state"] == "merge-pending"
    assert updated["lastObservation"]["status"] == "merge-unconfirmed"


def test_observation_noop_malformed_neighbor_and_post_merge_write_recovery(tmp_path):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    root = path.parents[3]
    bad = root / "epics/E0001-demo/T0002-bad/kanban.json"
    bad.parent.mkdir()
    bad.write_text('{')
    with patch.object(remote, "pr_view_for_request", return_value=pr), patch.object(remote, "gh_command", side_effect=AssertionError("observation cannot merge")):
        first = remote.observe_workspace_result(root, allow_merge=False)
        before = path.read_bytes()
        second = remote.observe_workspace_result(root, allow_merge=False)
    assert first["tasks"] == second["tasks"] == 2
    assert second["unavailable"] == 1 and second["mergePending"] == 1
    assert not second["changed"] and path.read_bytes() == before
    assert second["delegations"] == [{"taskPath": str(path.parent), "requestId": req["requestId"], "expectedHead": "abc123", "expectedGeneration": "1"}]
    merged = {**pr, "state": "MERGED", "mergedAt": "2026-09-20T11:00:00Z", "mergeCommit": {"oid": "merge-sha"}}
    with patch.object(remote, "pr_view_for_request", side_effect=[pr, merged]), patch.object(remote, "gh_command", return_value=subprocess.CompletedProcess([], 0, "", "")), patch.object(remote, "atomic_write_if_changed", side_effect=SystemExit("concurrent write")):
        with pytest.raises(SystemExit):
            remote.observe_kanban(path)
    assert json.loads(path.read_text())["remoteCi"]["activeRequests"][0]["kind"] == "feature"
    with patch.object(remote, "pr_view_for_request", return_value=merged), patch.object(remote, "gh_command", side_effect=AssertionError("must reconcile not remerge")):
        result = remote.observe_kanban(path, allow_merge=False)
    assert result["resolved"] == 1
    assert json.loads(path.read_text())["remoteCi"]["activeRequests"][0]["requiredSha"] == "merge-sha"


@pytest.mark.parametrize("status", ["failed", "needs-operator", "running", "not-started", None])
def test_guardrail_observation_does_not_adjudicate_explicit_merge_grant(tmp_path, status):
    remote, _, req, metadata, _ = remote_fixture(tmp_path)
    metadata["guardrails"] = [{"status": status, "checked": False}]
    before = json.dumps(metadata, sort_keys=True)
    remote.validate_delegation_authority(metadata, req, 1)
    assert json.dumps(metadata, sort_keys=True) == before


def test_prose_and_a3_alias_neither_grant_nor_revoke(tmp_path):
    remote, _, req, metadata, _ = remote_fixture(tmp_path)
    for text in ["merge/deploy/release actions", "Do not merge this task PR"]:
        metadata["autonomyLevel"] = "A3 PR-prep"
        metadata["forbiddenActions"] = [text]
        remote.validate_delegation_authority(metadata, req, 1)
    del req["mergeDelegation"]
    with pytest.raises(RuntimeError, match="explicit grant"):
        remote.validate_delegation_authority(metadata, req, 1)


@pytest.mark.parametrize("status,conclusion,expected", [("IN_PROGRESS", None, "merge-pending"), ("COMPLETED", "FAILURE", "failed")])
def test_pending_and_failed_checks_never_bypass_github(tmp_path, status, conclusion, expected):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    pr["statusCheckRollup"] = [{"name": "CI", "status": status, "conclusion": conclusion}]
    with patch.object(remote, "pr_view_for_request", return_value=pr), patch.object(remote, "gh_command", side_effect=AssertionError("checks prevent mutation")):
        assert remote.process_merge_pending_request(path, metadata, req, [])[1]["state"] == expected


@pytest.mark.parametrize("message,expected", [("required status check pending", "merge-pending"), ("branch protection requires review", "unavailable")])
def test_checked_merge_refusals_preserve_owner_and_do_not_bypass(tmp_path, message, expected):
    remote, path, req, metadata, pr = remote_fixture(tmp_path)
    with patch.object(remote, "pr_view_for_request", return_value=pr), patch.object(remote, "gh_command", return_value=subprocess.CompletedProcess([], 1, "", message)) as merge:
        action, updated, _ = process_unit(remote, path, metadata, req)
    assert action == "retained" and updated["state"] == expected
    assert updated["lastObservation"]["status"] == "merge-refused"
    assert merge.call_count == 1
    assert "--admin" not in merge.call_args.args[0]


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
    # Correct interpreter selection must not turn malformed records green.
    task = root / "epics/E9999-test-epic/T0001-one"
    (task / "kanban.json").write_text('{"schemaVersion":1}')
    rejected = check()
    assert rejected["exitCode"] != 0
    assert "schema drift" in rejected["stdout"] + rejected["stderr"]
    assert not marker.exists()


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
