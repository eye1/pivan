from pathlib import Path
from unittest.mock import Mock, call

import pytest
from harness_kit import FakeClock


@pytest.fixture
def audits(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "runtime"))
    import dev_process_audit
    import worktree_audit
    return dev_process_audit, worktree_audit


def prepared_probes(monkeypatch, app, **results):
    probes = Mock(spec=list(results))
    for name, result in results.items():
        getattr(probes, name).return_value = result
    monkeypatch.setattr(app, "probes", probes)
    return probes


@pytest.mark.parametrize("app_owned", [False, True], ids=["legacy-root", "app-root"])
def test_dev_audit_probes_in_order_and_groups_wrapper_with_child(audits, monkeypatch, app_owned):
    dev, _ = audits
    from audit_rules import DevTaskReference

    workspace = Path("/fixture/workspace")
    app_root, legacy = Path("/fixture/worktrees"), workspace / "repos/_worktrees"
    cwd = (app_root if app_owned else legacy) / "app/e0007-t0123-sample"
    ref = DevTaskReference("T0123", "epics/E0007-test/T0123-sample", "✅ Done", False)
    root = cwd
    parent = dev.ProcessInfo(100, 1, 100, "S", "00:00", "0.0", 2048, "npm run dev")
    child = dev.ProcessInfo(101, 100, 100, "S", "00:00", "0.0", 2048, "node child.js")
    probes = prepared_probes(
        monkeypatch, dev, worktree_root=app_root, ps_processes=([parent, child], None),
        process_cwds=({100: str(cwd), 101: str(cwd)}, None), process_listeners=({100: ["127.0.0.1:5173"]}, None),
        is_under=None, git_root_for=root, load_repo_patterns=(["npm run dev"], [], []),
        task_references=[ref], git_dirty=False, relative_path=str(cwd),
    )
    probes.is_under.side_effect = lambda path, boundary: Path(path).is_relative_to(boundary)
    groups, errors = dev.build_audit(workspace)
    roots = (workspace, app_root, legacy)
    observed = [result for result in probes.mock_calls if result[0] not in {"is_under", "relative_path"}]
    per_process = [call.git_root_for(str(cwd), roots), call.load_repo_patterns(root)]
    assert observed == [
        call.worktree_root(), call.ps_processes(), call.process_cwds(), call.process_listeners(),
        *per_process, *per_process, *per_process, *per_process, call.task_references(workspace, {"T0123"}),
        *([] if app_owned else [call.git_dirty(root)]),
    ]
    assert errors == []
    [group] = groups
    assert group.pids == [100, 101]
    assert group.bucket == "safe-stale-task-process"
    assert group.task_refs == [ref]
    assert group.commands[0] == "kill -TERM -100"
    assert group.has_ppid_one


def test_dev_ps_failure_stops_before_lsof(audits, monkeypatch):
    dev, _ = audits
    probes = prepared_probes(monkeypatch, dev, worktree_root=Path("/app"), ps_processes=([], "ps denied"))
    assert dev.build_audit(Path("/workspace")) == ([], ["ps denied"])
    assert probes.mock_calls == [call.worktree_root(), call.ps_processes()]


def test_dev_config_and_dirty_facts_reach_the_decision(audits, monkeypatch):
    dev, _ = audits
    workspace = Path("/workspace")
    legacy = workspace / "repos/_worktrees"
    cwd = legacy / "repo/T0123-sample"
    proc = dev.ProcessInfo(100, 1, 100, "S", "00:00", "0.0", 2048, "npm run dev", cwd=str(cwd))
    probes = prepared_probes(monkeypatch, dev, git_root_for=cwd, load_repo_patterns=([], [], ["dev"]),
                             is_under=None, task_references=[], git_dirty=True, relative_path="repo")
    probes.is_under.side_effect = lambda path, boundary: Path(path).is_relative_to(boundary)
    group = dev.inspect_group(100, [proc], workspace, (Path("/app"), legacy), [])
    assert group.bucket == "review-ambiguous"
    assert group.reasons == ["repo-local dev-process audit config matched an always-review pattern"]
    assert group.dirty_roots == ["repo"]
    assert group.commands == []


@pytest.mark.parametrize("alive,signals,remaining,reclaimed,delays", [
    ([False], ["TERM"], [], 2048, []),
    ([True, False], ["TERM"], [], 2048, [0.1]),
    ([True, True, True], ["TERM", "KILL"], [100], 0, [0.1]),
])
def test_cleanup_signals_only_safe_groups(audits, monkeypatch, alive, signals, remaining, reclaimed, delays):
    dev, _ = audits
    safe = dev.ProcessGroupAudit(123, [100], "safe-stale-task-process", [], [], [], [], [], 2048, True, [], [])
    review = dev.ProcessGroupAudit(456, [456], "review-ambiguous", ["ambiguous"], [], [], [], [], 1024, False, [], [])
    clock = FakeClock()
    probes = prepared_probes(monkeypatch, dev, current_process_group=999, signal_group=None, now=None, process_alive=None, pause=None)
    probes.now.side_effect = clock.monotonic
    probes.pause.side_effect = clock.sleep
    probes.process_alive.side_effect = alive
    result = dev.apply_safe_only([safe, review], term_timeout=0.1)
    assert [(target, sig.name) for target, sig in [entry.args for entry in probes.signal_group.call_args_list]] == [
        (-123, "SIG" + sig) for sig in signals
    ]
    term = call.signal_group(-123, dev.signal.SIGTERM)
    observed = [event for event in probes.mock_calls if event[0] != "now"]
    assert observed == [call.current_process_group(), term, call.process_alive(100),
                        *([call.pause(0.1), call.process_alive(100)] if delays else []),
                        *([call.signal_group(-123, dev.signal.SIGKILL), call.process_alive(100)] if "KILL" in signals else [])]
    [stopped] = result.stopped_groups
    assert stopped.pgid == 123 and stopped.signals_sent == signals and stopped.remaining_pids == remaining
    assert result.reclaimed_rss_kb == reclaimed and result.errors == [] and clock.delays == delays
    [skipped] = result.skipped_groups
    assert skipped.bucket == "review-ambiguous" and skipped.reasons == ["ambiguous"]


def test_cleanup_current_group_refusal_and_partial_permission_failure(audits, monkeypatch):
    dev, _ = audits
    groups = [dev.ProcessGroupAudit(i, [i], "safe-stale-task-process", [], [], [], [], [], 2048, True, [], [])
              for i in [31, 32, 33]]
    probes = prepared_probes(monkeypatch, dev, current_process_group=31, signal_group=None)
    probes.signal_group.side_effect = [PermissionError("denied"), ProcessLookupError("gone")]
    result = dev.apply_safe_only(groups)
    assert probes.mock_calls == [call.current_process_group(), call.signal_group(-32, dev.signal.SIGTERM),
                                 call.signal_group(-33, dev.signal.SIGTERM)]
    assert [group.pgid for group in result.skipped_groups] == [31]
    assert [(group.pgid, group.remaining_pids, group.signals_sent) for group in result.stopped_groups] == [(32, [32], []), (33, [], [])]
    assert result.errors == ["PGID 31: refused to signal current process group",
                             "PGID 32: permission denied while signaling process group: denied"]
    assert result.reclaimed_rss_kb == 0


@pytest.mark.parametrize("pr,bucket,branch", [
    ("MERGED", "safe-to-remove", "feature/T0123"),
    ("MERGED", "safe-to-remove", "main"),
    ("OPEN", "keep-active-pr", "feature/T0123"),
])
def test_worktree_audit_probe_order_and_conditional_branch_lookup(audits, monkeypatch, pr, bucket, branch):
    _, app = audits
    workspace, path, base = Path("/workspace"), Path("/app/worktree"), Path("/workspace/repo")
    cwd_map = {str(path): ["105"]}
    probes = prepared_probes(monkeypatch, app, primary_repo_for=base, directory_size_kib=32, has_git_marker=True,
                             resolves_to_checkout=True, registered_worktree=True, git_branch=branch, git_head="head",
                             git_status=(True, [], [], ["cache"]), git_upstream=None, git_ahead_behind=(None, None),
                             local_remote_branch_state="absent-local-ref", pr_state=(pr, None), pids_under=[],
                             process_commands={}, task_references=[], resolved_target=str(path), local_branch_exists=True)
    canonical = Mock(return_value=Path("/canonical"))
    probes.attach_mock(canonical, "canonical")
    monkeypatch.setattr(app, "worktree_path", canonical)
    item = app.audit_worktree(workspace, "repo", path, cwd_map, None)
    assert item.bucket == bucket
    after = []
    if pr == "MERGED":
        after = [call.primary_repo_for(workspace, "repo"), call.resolved_target(path)]
        if branch != "main":
            after.append(call.local_branch_exists(base, branch))
    assert probes.mock_calls == [
        call.primary_repo_for(workspace, "repo"), call.directory_size_kib(path), call.has_git_marker(path),
        call.resolves_to_checkout(path), call.registered_worktree(base, path), call.git_branch(path),
        call.git_head(path), call.git_status(path), call.git_upstream(path), call.git_ahead_behind(path),
        call.canonical("repo", branch), call.local_remote_branch_state(path, branch), call.pr_state(path, branch),
        call.pids_under(path, cwd_map), call.process_commands([]), call.task_references(workspace, {str(path), branch}),
        *after,
    ]
    commands = [] if pr != "MERGED" else ["git -C repo worktree remove /app/worktree"]
    if pr == "MERGED" and branch != "main":
        commands.append(f"git -C repo branch -D {branch}")
    assert item.commands == commands
