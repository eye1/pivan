from pathlib import Path

import pytest


@pytest.fixture
def rules(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "runtime"))
    import audit_rules
    return audit_rules


@pytest.mark.parametrize("output,expected", [
    ("  101  1  101 S 02:03 0.0 12345 npm run dev -- --host 127.0.0.1\n", [(101, 1, 101, 12345, "npm run dev -- --host 127.0.0.1")]),
    ("bad line\n101 1 101 S 02:03 0.0 bad node dev\n", []),
])
def test_parse_ps(rules, output, expected):
    assert [(p.pid, p.ppid, p.pgid, p.rss_kb, p.command) for p in rules.parse_ps(output)] == expected


def test_lsof_record_parsing_preserves_each_audits_cwd_semantics(rules):
    records = "p101\nn/a\nn/b\npbad\nn/b\np\nn/ignored\np202\nn/b\n"
    assert rules.parse_dev_cwds(records) == {101: "/b", 202: "/b"}
    assert rules.parse_worktree_cwds(records) == {"/a": ["101"], "/b": ["101", "bad", "202"]}
    listeners = "p101\nn127.0.0.1:5173\np202\nn10.0.0.2:8080\np303\nn*:1420\np404\nn[::1]:8000\n"
    assert rules.parse_lsof_listeners(listeners) == {101: ["127.0.0.1:5173"], 303: ["*:1420"], 404: ["[::1]:8000"]}


@pytest.mark.parametrize("command,cwd,expected", [
    ("npm run dev", "/repos/e0007-t0123-sample", {"T0123"}),
    ("npm run dev T0123", "/repos/e0007-t900-sample", {"T0123", "T900"}),
    ("npm run dev", None, set()),
])
def test_task_ids_for_process(rules, command, cwd, expected):
    process = rules.ProcessInfo(101, 1, 101, "S", "00:00", "0.0", 512, command, cwd=cwd)
    assert rules.task_ids_for_process(process) == expected


@pytest.mark.parametrize("command,listeners,keep,review,expected", [
    ("npm run dev", [], [], [], True),
    ("other", ["*:1420"], [], [], True),
    ("other", [], [], [], False),
    ("other", [], [], ["OTHER"], True),
    ("npm run dev", ["*:1420"], ["DEV"], ["DEV"], False),
])
def test_process_seed_precedence(rules, command, listeners, keep, review, expected):
    proc = rules.ProcessInfo(101, 1, 101, "S", "00:00", "0.0", 512, command, listeners=listeners)
    assert rules.is_seed(proc, (rules.DEFAULT_DEV_COMMAND_PATTERNS, keep, review)) is expected


@pytest.mark.parametrize("status,locked,changes,bucket,reason", [
    ("✅ Done", False, {}, "safe-stale-task-process", "PPID=1"),
    ("❌ Cancelled", False, {}, "safe-stale-task-process", "PPID=1"),
    ("🟡 In progress", True, {}, "keep-active-task-pr", "active or locked"),
    ("unknown", True, {}, "keep-active-task-pr", "active or locked"),
    ("✅ Done", True, {}, "review-ambiguous", "ownership is not safe"),
    ("✅ Done", False, {"dirty_roots": ["repo"]}, "review-dirty-unknown", "dirty/untracked"),
    ("✅ Done", False, {"config_review": True}, "review-ambiguous", "always-review pattern"),
    ("✅ Done", False, {"config_review": True, "config_keep": True}, "keep-production-user-owned", "keep pattern"),
    ("✅ Done", False, {"outside_workspace": True}, "keep-production-user-owned", "outside this workspace"),
    ("✅ Done", False, {"has_ppid_one": False}, "review-ambiguous", "no orphan PPID=1"),
    ("✅ Done", False, {"scan_errors": ["lsof not available"], "config_keep": True}, "scan-unavailable", "lsof not available"),
    (None, False, {}, "review-ambiguous", "no task reference"),
])
def test_dev_cleanup_bucket(rules, status, locked, changes, bucket, reason):
    refs = [rules.DevTaskReference("T0123", "T0123-sample", status, locked)] if status else []
    facts = dict(scan_errors=[], config_keep=False, config_review=False, outside_workspace=False,
                 refs=refs, dirty_roots=[], under_worktree=True, has_ppid_one=True, listeners=["*:1420"])
    actual, reasons, commands = rules.classify_group(123, **(facts | changes))
    assert actual == bucket
    assert reason in reasons[0]
    assert reasons[1] == "localhost/all-interface listener(s): *:1420"
    assert commands == (["kill -TERM -123", "sleep 2 && kill -KILL -123  # only if processes in this group are still running"]
                        if bucket == "safe-stale-task-process" else [])


@pytest.mark.parametrize("changes,status,locked,scan_error,bucket,reasons", [
    ({"base_repo": None}, None, False, None, "review-error", ["primary repo not found"]),
    ({"registered": False}, None, False, None, "review-unregistered", ["directory is not registered to the canonical repository"]),
    ({"branch": None}, None, False, None, "review-error", ["not a readable git worktree"]),
    ({"pr_state": "OPEN", "process_pids": ["44"]}, "🟡 In progress", False, None,
     "keep-active-task", ["active non-terminal task reference found", "running process belongs to active task"]),
    ({"pr_state": "OPEN", "process_pids": ["44"]}, None, False, None,
     "keep-active-pr", ["GitHub PR is still open", "running process belongs to open PR worktree"]),
    ({}, "✅ Done", True, None, "review-stale-lock", ["terminal task still has a lock; review/release stale lock before cleanup"]),
    ({"pr_state": "MERGED"}, None, False, "unavailable", "review-process-unknown", ["process scan unavailable: unavailable"]),
    ({"process_pids": ["44"], "pr_state": "MERGED"}, None, False, None, "review-running-process",
     ["one or more processes have cwd inside the worktree; inspect/stop them before cleanup"]),
    ({"clean": False, "tracked_dirty": ["x"], "untracked": ["y"], "pr_state": "MERGED"}, None, False, None,
     "review-dirty", ["tracked changes: 1", "untracked files: 1"]),
    ({"pr_state": "MERGED"}, None, False, None, "safe-to-remove", ["PR is merged and worktree is clean"]),
    ({"pr_state": "CLOSED"}, None, False, None, "safe-to-remove", ["PR is closed and worktree is clean"]),
    ({"remote_branch": "absent-local-ref"}, "✅ Done", False, None, "safe-to-remove",
     ["task is terminal, remote branch ref absent, and worktree is clean"]),
    ({}, None, False, None, "review-unknown", ["no merged/closed PR proof or terminal-task + absent-remote proof"]),
])
def test_worktree_bucket(rules, changes, status, locked, scan_error, bucket, reasons):
    refs = [rules.WorktreeTaskReference("T0123", "T0123-sample", status, locked, False)] if status else []
    defaults = dict(base_repo="base", branch="task/T0123-sample", registered=True, clean=True)
    item = rules.WorktreeAudit("worktree", "app", task_refs=refs, **(defaults | changes))
    rules.classify(item, scan_error)
    assert item.bucket == bucket
    assert item.reasons == reasons
    assert item.commands == []
