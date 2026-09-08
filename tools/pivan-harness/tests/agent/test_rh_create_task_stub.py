"""Integration tests for scripts/agent/rh-create-task-stub.py."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT_NAMES = [
    "rh-create-task-stub.py",
    "rh-reserve-task-id.py",
    "task_ids.py",
    "rh-checklist.py",
    "rh-sync-progress.py",
]


def run(args, cwd=None, check=False, env=None):
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True, check=check, env=env)


def git(cwd: Path, *args: str, check: bool = True):
    return run(["git", *args], cwd=cwd, check=check)


def write_workspace_skeleton(ws: Path) -> None:
    scripts = ws / "scripts" / "agent"
    scripts.mkdir(parents=True)
    for name in SCRIPT_NAMES:
        shutil.copy2(HARNESS_ROOT / "runtime" / "agent" / name, scripts / name)

    epic = ws / "epics" / "E9999-test-epic"
    epic.mkdir(parents=True)
    (epic / "INDEX.md").write_text(
        "← [README](../../README.md)\n\n"
        "# E9999 Test Epic — Task Index\n\n"
        "| # | Slug | Progress | Status |\n"
        "|---|---|---|---|\n"
    )
    (epic / "epic.md").write_text("# E9999 Test Epic\n\n**Status:** 🟡 In progress\n")
    (ws / "README.md").write_text(
        "# Pivan\n\n"
        "## Ongoing\n\n"
        "| Epic | Tasks |\n"
        "|---|---|\n"
        "| [E9999-test-epic](epics/E9999-test-epic/INDEX.md) | 0 done |\n"
    )


def init_repo_with_remote(tmp: Path) -> tuple[Path, Path]:
    remote = tmp / "remote.git"
    git(tmp, "init", "--bare", str(remote))
    ws = tmp / "ws"
    ws.mkdir()
    write_workspace_skeleton(ws)
    git(ws, "init", "-b", "main")
    git(ws, "config", "user.email", "test@example.com")
    git(ws, "config", "user.name", "Test User")
    git(ws, "add", ".")
    git(ws, "commit", "-m", "initial")
    git(ws, "remote", "add", "origin", str(remote))
    git(ws, "push", "-u", "origin", "main")
    run(["git", "--git-dir", str(remote), "symbolic-ref", "HEAD", "refs/heads/main"], check=True)
    return ws, remote


def create_remote_task_one_script(remote: Path, marker: Path, task_id: str = "T0001") -> str:
    other = marker.parent / "other"
    task_dir = f"{task_id}-other-task"
    return textwrap.dedent(
        f"""\
        #!/bin/sh
        set -eu
        # This hook simulates a different publisher/workspace, not the GUI origin.
        unset PIVAN_WORKSPACE_ROOT PIVAN_TASK_CREATED_CHANNEL
        if [ ! -f {marker} ]; then
          touch {marker}
          git clone --branch main {remote} {other} >/dev/null 2>&1
          cd {other}
          git config user.email test@example.com
          git config user.name 'Other User'
          mkdir -p epics/E9999-test-epic/{task_dir}/v1
          cat > epics/E9999-test-epic/{task_dir}/plan.md <<'EOF'
        ← [checklist](checklist.md)

        # Plan — Other Task (v1)

        ## Goal

        Existing remote task.
        EOF
          cat > epics/E9999-test-epic/{task_dir}/checklist.md <<'EOF'
        # Task {task_id} — Other Task
        ← [E9999-test-epic](../INDEX.md)
        → [plan](plan.md) · [trace](trace.md)

        ## Status: 🟡 Not started
        **Epic:** E9999-test-epic
        **Progress:** ░░░░░░░░░░  0%

        ## 👉 What's left

        1. Expand this existing remote task.

        ## Goal

        Existing remote task.

        ## Notes

        Created by test hook.
        EOF
          cat > epics/E9999-test-epic/{task_dir}/trace.md <<'EOF'
        ← [checklist](checklist.md)

        # Trace — Other Task (v1)
        EOF
          python3 scripts/agent/rh-sync-progress.py E9999-test-epic {task_id} >/dev/null
          git add README.md epics/E9999-test-epic
          git commit -m 'task-stub({task_id}): create other-task' >/dev/null
          git push origin main >/dev/null
          exit 1
        fi
        exit 0
        """
    )


class TestCreateTaskStub(unittest.TestCase):
    def test_explicit_receipt_is_independent_of_json_output(self):
        for json_mode in (False, True):
            with self.subTest(json_mode=json_mode), tempfile.TemporaryDirectory() as name:
                root = Path(name)
                ws, _ = init_repo_with_remote(root)
                channel = root / "channel"
                channel.mkdir()
                (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "origin-test", "workspaceRoot": str(ws.resolve())}))
                env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
                args = [sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "New Task"]
                result = run(args + (["--json"] if json_mode else []), cwd=ws, env=env)
                self.assertEqual(result.returncode, 0, result.stderr)
                receipts = list(channel.glob("receipt-*.json"))
                self.assertEqual(len(receipts), 1)
                receipt = json.loads(receipts[0].read_text())
                contract = json.loads((HARNESS_ROOT / "tests/fixtures/task-created-v1.json").read_text())
                self.assertEqual(set(receipt), set(contract))
                self.assertEqual(receipt["taskId"], "T0001")
                self.assertEqual(receipt["sequence"], 1)
                self.assertEqual(receipt["commit"], git(ws, "rev-parse", "HEAD").stdout.strip())
                self.assertIn("task-created: retained", result.stderr)

    def test_concurrent_origin_publications_are_ordered(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            channel = root / "channel"
            channel.mkdir()
            (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "origin-test", "workspaceRoot": str(ws.resolve())}))
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
            processes = [subprocess.Popen([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", slug, "--title", slug], cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for slug in ("first", "second")]
            for process in processes:
                _stdout, stderr = process.communicate(timeout=30)
                self.assertEqual(process.returncode, 0, stderr)
            receipts = [json.loads(path.read_text()) for path in sorted(channel.glob("receipt-*.json"))]
            self.assertEqual([r["sequence"] for r in receipts], [1, 2])
            self.assertEqual([r["taskId"] for r in receipts], ["T0001", "T0002"])
            self.assertEqual(git(ws, "merge-base", "--is-ancestor", receipts[0]["commit"], receipts[1]["commit"]).returncode, 0)

    def test_notification_failure_preserves_publication_success(self):
        with tempfile.TemporaryDirectory() as name:
            ws, _ = init_repo_with_remote(Path(name))
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(Path(name) / "missing")}
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "New Task", "--json"], cwd=ws, env=env)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)["push_status"], "pushed")
            self.assertIn("notification failed after successful push", result.stderr)

    def test_failed_push_produces_no_receipt(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            ws, _ = init_repo_with_remote(root)
            channel = root / "channel"
            channel.mkdir()
            hook = ws / ".git/hooks/pre-push"
            hook.write_text("#!/bin/sh\nexit 1\n")
            hook.chmod(0o755)
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
            result = run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "New Task"], cwd=ws, env=env)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(list(channel.glob("receipt-*.json")), [])

    def test_successfully_creates_commits_and_pushes_stub(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0001")
            self.assertEqual(payload["push_status"], "pushed")
            checklist = ws / "epics/E9999-test-epic/T0001-new-task/checklist.md"
            plan = ws / "epics/E9999-test-epic/T0001-new-task/plan.md"
            self.assertTrue(checklist.is_file())
            checklist_text = checklist.read_text()
            self.assertIn("**Created by:** Test User", checklist_text)
            self.assertRegex(checklist_text, r"\*\*Created at:\*\* \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z")
            self.assertIn("**Task creation state:** creating", checklist_text)
            breadcrumb = next(line for line in checklist_text.splitlines() if line.startswith("← [E9999-test-epic]("))
            target = breadcrumb.split("](", 1)[1].rstrip(")")
            self.assertEqual(target, "../INDEX.md")
            resolved = (checklist.parent / target).resolve()
            expected = (ws / "epics/E9999-test-epic/INDEX.md").resolve()
            self.assertEqual(resolved, expected)
            self.assertTrue(resolved.is_file())
            plan_text = plan.read_text()
            self.assertIn("Preserve `**Created by:** Test User`", plan_text)
            self.assertIn("`**Created at:**", plan_text)
            self.assertIn("**Task creation state:** finalized", plan.read_text())
            remote_head = git(ws, "rev-parse", "origin/main").stdout.strip()
            self.assertEqual(payload["commit"], remote_head)
            self.assertIn("T0001-new-task", git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout)

    def test_nested_checklist_and_sync_helpers_use_current_interpreter_not_bare_python3(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            wrapper_dir = tmp / "bin"
            wrapper_dir.mkdir()
            log = tmp / "python3-wrapper.log"
            fake_python3 = wrapper_dir / "python3"
            fake_python3.write_text(
                "#!/bin/sh\n"
                "printf '%s\\n' \"$*\" >> \"$PYTHON3_WRAPPER_LOG\"\n"
                "echo 'bare python3 must not be used for nested harness helpers' >&2\n"
                "exit 88\n"
            )
            fake_python3.chmod(0o755)
            env = os.environ.copy()
            env["PATH"] = str(wrapper_dir) + os.pathsep + env["PATH"]
            env["PYTHON3_WRAPPER_LOG"] = str(log)

            result = run(
                [
                    sys.executable,
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
                env=env,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertFalse(log.exists(), log.read_text() if log.exists() else "")
            self.assertTrue((ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file())

    def test_fails_without_git_user_name_instead_of_guessing_identity(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            git(ws, "config", "--unset", "user.name")
            empty_global = tmp / "empty-gitconfig"
            empty_global.write_text("")
            env = os.environ.copy()
            env["GIT_CONFIG_NOSYSTEM"] = "1"
            env["GIT_CONFIG_GLOBAL"] = str(empty_global)
            env["HOME"] = str(tmp / "empty-home")
            env["XDG_CONFIG_HOME"] = str(tmp / "empty-xdg")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
                env=env,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("git config user.name", result.stderr)
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())

    def test_main_sync_uses_explicit_origin_main_fast_forward_not_pull(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            real_git = shutil.which("git")
            self.assertIsNotNone(real_git)
            wrapper_dir = tmp / "bin"
            wrapper_dir.mkdir()
            log = tmp / "git-commands.log"
            wrapper = wrapper_dir / "git"
            wrapper.write_text(
                "#!/bin/sh\n"
                "printf '%s\\n' \"$*\" >> \"$GIT_WRAPPER_LOG\"\n"
                "if [ \"$*\" = \"pull --ff-only origin main\" ]; then\n"
                "  echo 'fragile pull path must not be used' >&2\n"
                "  exit 93\n"
                "fi\n"
                "exec \"$REAL_GIT\" \"$@\"\n"
            )
            wrapper.chmod(0o755)
            env = os.environ.copy()
            env["PATH"] = str(wrapper_dir) + os.pathsep + env["PATH"]
            env["REAL_GIT"] = real_git or "git"
            env["GIT_WRAPPER_LOG"] = str(log)

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
                env=env,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            commands = log.read_text().splitlines()
            self.assertIn("fetch origin main", commands)
            self.assertIn("merge --ff-only origin/main", commands)
            self.assertNotIn("pull --ff-only origin main", commands)

    def test_allows_unrelated_untracked_file_outside_helper_paths(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            audit = ws / "audits" / "2026-06-19-001.md"
            audit.parent.mkdir()
            audit.write_text("local audit artifact\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated untracked paths", result.stderr)
            self.assertTrue(audit.is_file())
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("audits/2026-06-19-001.md", commit_paths)

    def test_allows_unrelated_tracked_task_state_change(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            trace = ws / "epics/E9999-test-epic/T0001-existing-task/trace.md"
            trace.write_text(trace.read_text() + "\nlocal trace noise\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated tracked paths unstaged", result.stderr)
            self.assertEqual(trace.read_text().splitlines()[-1], "local trace noise")
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/trace.md", commit_paths)

    def test_allows_dirty_generated_summary_paths_after_deterministic_sync(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            checklist = ws / "epics/E9999-test-epic/T0001-existing-task/checklist.md"
            checklist.write_text(
                checklist.read_text()
                .replace("## Status: 🟡 Not started", "## Status: 🟡 In progress")
                .replace("**Progress:** ░░░░░░░░░░  0%", "**Progress:** █░░░░░░░░░  10%")
            )
            sync = run(["python3", "scripts/agent/rh-sync-progress.py", "E9999-test-epic", "T0001"], cwd=ws)
            self.assertEqual(sync.returncode, 0, sync.stderr)
            dirty_before = git(ws, "status", "--porcelain=v1").stdout
            self.assertIn("M README.md", dirty_before)
            self.assertIn("M epics/E9999-test-epic/INDEX.md", dirty_before)

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("reconciling deterministic generated summary paths", result.stderr)
            self.assertIn("leaving unrelated tracked paths unstaged", result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            self.assertTrue((ws / "epics/E9999-test-epic/T0002-new-task/checklist.md").is_file())
            self.assertIn("## Status: 🟡 In progress", checklist.read_text())
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertIn("README.md", commit_paths)
            self.assertIn("epics/E9999-test-epic/INDEX.md", commit_paths)
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/checklist.md", commit_paths)

    def test_blocks_nondeterministic_dirty_generated_summary_path(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            with (ws / "README.md").open("a") as readme:
                readme.write("\nlocal generated-summary edit\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("README.md", result.stderr)
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())

    def test_blocks_dirty_target_epic_index_path(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            with (ws / "epics/E9999-test-epic/INDEX.md").open("a") as index:
                index.write("\nlocal target-epic generated-summary edit\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("epics/E9999-test-epic/INDEX.md", result.stderr)
            self.assertFalse((ws / "epics/E9999-test-epic/T0001-new-task").exists())

    def test_blocks_untracked_task_path_conflict(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            conflict = ws / "epics" / "E9999-test-epic" / "T0001-new-task"
            conflict.write_text("local conflicting task path\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("epics/E9999-test-epic/T0001-new-task", result.stderr)
            self.assertEqual(conflict.read_text(), "local conflicting task path\n")

    def test_allows_unrelated_untracked_task_state_under_existing_task_same_epic(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            # Untracked task-state file (e.g. a kanban.json written by another live
            # session) under an existing, committed, unrelated task folder.
            kanban = ws / "epics" / "E9999-test-epic" / "T0001-existing-task" / "kanban.json"
            kanban.write_text("# Kanban — local untracked task-state noise\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated untracked paths", result.stderr)
            self.assertIn("epics/E9999-test-epic/T0001-existing-task/kanban.json", result.stderr)
            self.assertTrue(kanban.is_file())
            self.assertEqual(kanban.read_text(), "# Kanban — local untracked task-state noise\n")
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/kanban.json", commit_paths)

    def test_allows_unrelated_untracked_task_state_under_existing_task_other_epic(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            # Reproduces the observed T0112-creation blocker: an untracked
            # kanban.json under an existing task folder in a DIFFERENT epic.
            other_task = ws / "epics" / "E8888-other-epic" / "T0331-rust-hotspot"
            other_task.mkdir(parents=True)
            (other_task / "kanban.json").write_text("# Kanban — other epic untracked state\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("leaving unrelated untracked paths", result.stderr)
            self.assertIn("epics/E8888-other-epic/T0331-rust-hotspot/kanban.json", result.stderr)
            self.assertTrue((other_task / "kanban.json").is_file())
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0001")
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E8888-other-epic/T0331-rust-hotspot/kanban.json", commit_paths)

    def test_blocks_untracked_target_task_subpath(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            ws, _remote = init_repo_with_remote(Path(tmp_name))
            # Untracked file nested under the would-be target task path must stay
            # a hard blocker (commit hygiene + retry-cleanup rmtree safety).
            subpath = ws / "epics" / "E9999-test-epic" / "T0001-new-task"
            subpath.mkdir(parents=True)
            (subpath / "plan.md").write_text("local conflicting target task content\n")

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("working tree has changes", result.stderr)
            self.assertIn("epics/E9999-test-epic/T0001-new-task/plan.md", result.stderr)
            self.assertEqual((subpath / "plan.md").read_text(), "local conflicting target task content\n")

    def test_retries_with_fresh_id_when_push_fails_after_remote_collision(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, remote = init_repo_with_remote(tmp)
            marker = tmp / "first-push-seen"
            hook = ws / ".git" / "hooks" / "pre-push"
            hook.write_text(create_remote_task_one_script(remote, marker))
            hook.chmod(0o755)
            channel = tmp / "channel"
            channel.mkdir()
            (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "origin-retry", "workspaceRoot": str(ws.resolve())}))
            env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                    "--max-retries",
                    "2",
                ],
                cwd=ws,
                env=env,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            receipts = [json.loads(p.read_text()) for p in channel.glob("receipt-*.json")]
            self.assertEqual(len(receipts), 1)
            self.assertEqual(receipts[0]["taskId"], "T0002")
            self.assertEqual(receipts[0]["sequence"], 1)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0002")
            self.assertEqual([attempt["task_id"] for attempt in payload["attempts"]], ["T0001", "T0002"])
            remote_paths = git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout
            self.assertIn("epics/E9999-test-epic/T0001-other-task/checklist.md", remote_paths)
            self.assertIn("epics/E9999-test-epic/T0002-new-task/checklist.md", remote_paths)

    def test_remote_collision_retry_preserves_unrelated_tracked_task_state(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, remote = init_repo_with_remote(tmp)
            first = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "existing-task",
                    "--title",
                    "Existing Task",
                    "--json",
                ],
                cwd=ws,
            )
            self.assertEqual(first.returncode, 0, first.stderr)
            trace = ws / "epics/E9999-test-epic/T0001-existing-task/trace.md"
            trace.write_text(trace.read_text() + "\nlocal trace noise before retry\n")
            marker = tmp / "first-push-seen"
            hook = ws / ".git" / "hooks" / "pre-push"
            hook.write_text(create_remote_task_one_script(remote, marker, task_id="T0002"))
            hook.chmod(0o755)

            result = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic",
                    "new-task",
                    "--title",
                    "New Task",
                    "--json",
                    "--max-retries",
                    "2",
                ],
                cwd=ws,
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(trace.read_text().splitlines()[-1], "local trace noise before retry")
            payload = json.loads(result.stdout)
            self.assertEqual(payload["task_id"], "T0003")
            self.assertEqual([attempt["task_id"] for attempt in payload["attempts"]], ["T0002", "T0003"])
            commit_paths = git(ws, "show", "--format=", "--name-only", "HEAD").stdout.splitlines()
            self.assertNotIn("epics/E9999-test-epic/T0001-existing-task/trace.md", commit_paths)


if __name__ == "__main__":
    unittest.main()
