"""Tests for rh-dev-process-audit.py."""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "hygiene" / "rh-dev-process-audit.py"

spec = importlib.util.spec_from_file_location("dev_audit", SCRIPT)
mod = importlib.util.module_from_spec(spec)
sys.modules["dev_audit"] = mod
spec.loader.exec_module(mod)


class DevProcessAuditTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.workspace = Path(self.tmp.name)
        self.old_workspace = mod.WORKSPACE
        self.old_app_worktrees_root = mod.APP_WORKTREES_ROOT
        self.old_legacy_worktrees_root = mod.LEGACY_WORKTREES_ROOT
        mod.WORKSPACE = self.workspace
        mod.APP_WORKTREES_ROOT = self.workspace.parent / "app-worktrees"
        mod.LEGACY_WORKTREES_ROOT = self.workspace / "repos" / "_worktrees"

    def tearDown(self):
        mod.WORKSPACE = self.old_workspace
        mod.APP_WORKTREES_ROOT = self.old_app_worktrees_root
        mod.LEGACY_WORKTREES_ROOT = self.old_legacy_worktrees_root
        self.tmp.cleanup()

    def write_task(self, task_id="T0123", status="✅ Done", locked=False):
        task_dir = self.workspace / "epics" / "E0001-test" / f"{task_id}-sample"
        version = task_dir
        version.mkdir(parents=True)
        (version / "checklist.md").write_text(f"# Task {task_id}\n\n## Status: {status}\n")
        if locked:
            (task_dir / ".lock").write_text("{}")
        return task_dir

    def process(self, pid=100, ppid=1, pgid=100, command="npm run dev", cwd=None, listeners=None):
        return mod.ProcessInfo(
            pid=pid,
            ppid=ppid,
            pgid=pgid,
            stat="S",
            etime="01:23",
            pcpu="0.0",
            rss_kb=2048,
            command=command,
            cwd=str(cwd) if cwd else None,
            listeners=listeners or ["127.0.0.1:5173"],
        )

    def test_foreign_process_is_rejected_before_filesystem_or_git_probe(self):
        proc = self.process(command="unrelated-app", cwd="/fixture/foreign-app/Data")
        with mock.patch.object(Path, "lstat", side_effect=AssertionError("foreign filesystem probe")), \
             mock.patch.object(mod, "run", side_effect=AssertionError("foreign Git probe")):
            self.assertEqual(mod.audit_groups([proc]), [])

    def test_workspace_command_text_does_not_authorize_foreign_cwd(self):
        proc = self.process(command=f"npm run dev {self.workspace}", cwd="/fixture/foreign-app/Data")
        with mock.patch.object(mod, "run", side_effect=AssertionError("foreign Git probe")):
            groups = mod.audit_groups([proc])
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0].bucket, "keep-production-user-owned")
        self.assertEqual(groups[0].commands, [])

    def test_foreign_descendant_is_kept_without_probing_its_cwd(self):
        cwd = self.workspace / "repo"
        cwd.mkdir()
        parent = self.process(cwd=cwd)
        child = self.process(pid=101, ppid=100, cwd="/fixture/foreign-app/Data", command="node child.js")
        with mock.patch.object(mod, "run", return_value=mod.CommandResult(1)) as run:
            groups = mod.audit_groups([parent, child])
        self.assertEqual(groups[0].pids, [100, 101])
        self.assertEqual(groups[0].bucket, "keep-production-user-owned")
        for call in run.call_args_list:
            self.assertNotIn(child.cwd, call.args[0])

    def test_cwd_missing_denied_and_symlink_escape_skip_git(self):
        outside = self.workspace / "foreign"
        outside.mkdir()
        link = self.workspace / "escape"
        link.symlink_to(outside, target_is_directory=True)
        with mock.patch.object(mod, "run", side_effect=AssertionError("unexpected Git probe")):
            for cwd in (None, str(self.workspace / "missing"), str(link)):
                self.assertIsNone(mod.git_root_for(cwd))
            with mock.patch.object(Path, "lstat", side_effect=PermissionError("denied")):
                self.assertIsNone(mod.git_root_for(str(self.workspace)))

    def test_owned_cwd_bounds_git_discovery_and_rejects_foreign_result(self):
        cwd = self.workspace / "repo"
        cwd.mkdir()
        with mock.patch.dict(mod.os.environ, {"GIT_DIR": "/foreign/.git"}), \
             mock.patch.object(mod, "run", return_value=mod.CommandResult(0, str(cwd))) as run:
            self.assertEqual(mod.git_root_for(str(cwd)), cwd)
        env = run.call_args.kwargs["env"]
        self.assertNotIn("GIT_DIR", env)
        self.assertEqual(env["GIT_CEILING_DIRECTORIES"], mod.os.pathsep + str(self.workspace.parent))
        for result in (mod.CommandResult(1, "", "denied"), mod.CommandResult(0, "/foreign")):
            with mock.patch.object(mod, "run", return_value=result):
                self.assertIsNone(mod.git_root_for(str(cwd)))

    def test_app_owned_worktree_remains_a_seed_without_workspace_in_command(self):
        cwd = mod.APP_WORKTREES_ROOT / "app" / "T0123-sample"
        cwd.mkdir(parents=True, exist_ok=True)
        with mock.patch.object(mod, "run", return_value=mod.CommandResult(1)):
            groups = mod.audit_groups([self.process(cwd=cwd)])
        self.assertEqual(len(groups), 1)

    def test_repo_config_symlink_is_not_read(self):
        outside = self.workspace / "private-config.json"
        outside.write_text('{"keep_command_patterns": ["private"]}')
        (self.workspace / mod.CONFIG_NAMES[0]).symlink_to(outside)
        with mock.patch.object(Path, "read_text", side_effect=AssertionError("symlink config read")):
            _dev, keep, _review = mod.load_repo_patterns(self.workspace)
        self.assertEqual(keep, [])

    def test_parse_ps_keeps_full_command(self):
        output = "  101     1   101 S   02:03  0.0  12345 npm run dev -- --host 127.0.0.1\n"
        processes = mod.parse_ps(output)
        self.assertEqual(len(processes), 1)
        self.assertEqual(processes[0].pid, 101)
        self.assertEqual(processes[0].ppid, 1)
        self.assertEqual(processes[0].pgid, 101)
        self.assertEqual(processes[0].rss_kb, 12345)
        self.assertEqual(processes[0].command, "npm run dev -- --host 127.0.0.1")

    def test_parse_lsof_listeners_keeps_localhost(self):
        output = "p101\nn127.0.0.1:5173\np202\nn10.0.0.2:8080\np303\nn*:1420\n"
        listeners = mod.parse_lsof_listeners(output)
        self.assertEqual(listeners[101], ["127.0.0.1:5173"])
        self.assertEqual(listeners[303], ["*:1420"])
        self.assertNotIn(202, listeners)

    def test_groups_wrapper_and_child_processes_by_pgid(self):
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        processes = [
            self.process(pid=100, ppid=1, pgid=100, command="npm run dev", cwd=cwd),
            self.process(pid=101, ppid=100, pgid=100, command="vite --host 127.0.0.1", cwd=cwd),
        ]
        groups = mod.audit_groups(processes)
        self.assertEqual(len(groups), 1)
        self.assertEqual(groups[0].pids, [100, 101])

    def test_terminal_unlocked_worktree_process_can_be_safe(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "safe-stale-task-process")
        self.assertTrue(group.commands[0].startswith("kill -TERM -123"))
        self.assertIn("PPID=1", "; ".join(group.reasons))

    def test_terminal_unlocked_app_owned_worktree_process_can_be_safe(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = mod.APP_WORKTREES_ROOT / "app" / "T0123-sample"
        cwd.mkdir(parents=True, exist_ok=True)
        group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "safe-stale-task-process")
        self.assertTrue(group.commands[0].startswith("kill -TERM -123"))

    def test_active_or_locked_task_process_is_kept(self):
        self.write_task("T0123", "🟡 In progress", locked=True)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "keep-active-task-pr")
        self.assertEqual(group.commands, [])

    def test_dirty_git_root_routes_to_review_not_cleanup(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        with mock.patch.object(mod, "git_root_for", return_value=cwd), mock.patch.object(mod, "git_dirty", return_value=True):
            group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "review-dirty-unknown")
        self.assertEqual(group.commands, [])

    def test_repo_config_can_force_review(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        (cwd / ".rh-dev-process-audit.json").write_text('{"always_review_command_patterns":["npm run dev"]}')
        with mock.patch.object(mod, "git_root_for", return_value=cwd):
            group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "review-ambiguous")
        self.assertEqual(group.commands, [])

    def test_lowercase_task_id_path_is_normalized(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "e0007-t0123-sample"
        cwd.mkdir(parents=True)
        group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "safe-stale-task-process")
        self.assertEqual(group.task_refs[0].task_id, "T0123")

    def test_no_task_reference_routes_to_review(self):
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "feature-branch"
        cwd.mkdir(parents=True)
        group = mod.classify_group(222, [self.process(pgid=222, cwd=cwd, command="npm run dev")])
        self.assertEqual(group.bucket, "review-ambiguous")
        self.assertEqual(group.commands, [])

    def test_scan_errors_route_to_scan_unavailable(self):
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd)], ["lsof not available"])
        self.assertEqual(group.bucket, "scan-unavailable")
        self.assertEqual(group.commands, [])

    def test_terminal_worktree_without_orphan_signal_routes_to_review(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        group = mod.classify_group(123, [self.process(pid=101, ppid=100, pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "review-ambiguous")
        self.assertEqual(group.commands, [])

    def test_outside_workspace_process_is_kept(self):
        self.write_task("T0123", "✅ Done", locked=False)
        outside = Path(self.tmp.name).parent / "outside-workspace" / "T0123-sample"
        outside.mkdir(parents=True, exist_ok=True)
        group = mod.classify_group(123, [self.process(pgid=123, cwd=outside, command=f"npm run dev {outside}")])
        self.assertEqual(group.bucket, "keep-production-user-owned")
        self.assertEqual(group.commands, [])

    def test_repo_config_keep_pattern_prevents_cleanup(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-sample"
        cwd.mkdir(parents=True)
        (cwd / ".rh-dev-process-audit.json").write_text('{"keep_command_patterns":["npm run dev"]}')
        with mock.patch.object(mod, "git_root_for", return_value=cwd):
            group = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        self.assertEqual(group.bucket, "keep-production-user-owned")
        self.assertEqual(group.commands, [])

    def test_apply_safe_only_signals_only_safe_groups(self):
        self.write_task("T0123", "✅ Done", locked=False)
        safe_cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-safe"
        review_cwd = self.workspace / "repos" / "_worktrees" / "app" / "feature-branch"
        safe_cwd.mkdir(parents=True)
        review_cwd.mkdir(parents=True)
        safe = mod.classify_group(123, [self.process(pgid=123, cwd=safe_cwd, command=f"npm run dev {safe_cwd}")])
        review = mod.classify_group(456, [self.process(pid=456, pgid=456, cwd=review_cwd, command="npm run dev")])
        sent = []

        def fake_kill(target, sig):
            sent.append((target, sig))

        result = mod.apply_safe_only([safe, review], term_timeout=0, kill_fn=fake_kill, sleep_fn=lambda _seconds: None, alive_fn=lambda _pid: False)

        self.assertEqual([(target, sig.name) for target, sig in sent], [(-123, "SIGTERM")])
        self.assertEqual(len(result.stopped_groups), 1)
        self.assertEqual(result.stopped_groups[0].pgid, 123)
        self.assertEqual(result.reclaimed_rss_kb, safe.total_rss_kb)
        self.assertEqual(len(result.skipped_groups), 1)
        self.assertEqual(result.skipped_groups[0].bucket, "review-ambiguous")

    def test_apply_safe_only_uses_kill_fallback_when_group_remains(self):
        self.write_task("T0123", "✅ Done", locked=False)
        cwd = self.workspace / "repos" / "_worktrees" / "app" / "T0123-safe"
        cwd.mkdir(parents=True)
        safe = mod.classify_group(123, [self.process(pgid=123, cwd=cwd, command=f"npm run dev {cwd}")])
        sent = []

        def fake_kill(target, sig):
            sent.append((target, sig))

        result = mod.apply_safe_only([safe], term_timeout=0, kill_fn=fake_kill, sleep_fn=lambda _seconds: None, alive_fn=lambda _pid: True)

        self.assertEqual([(target, sig.name) for target, sig in sent], [(-123, "SIGTERM"), (-123, "SIGKILL")])
        self.assertEqual(result.stopped_groups[0].remaining_pids, [100])
        self.assertEqual(result.reclaimed_rss_kb, 0)


if __name__ == "__main__":
    unittest.main()
