from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

import pytest
from epic_creation_rules import EpicError, validate_request


@pytest.mark.parametrize("slug,title,retries,diagnostic", [
    ("Bad Slug", "New Epic", 3, "slug must be lowercase"),
    ("e0001-prefix", "New Epic", 3, "must not include the E-number"),
    ("ok", " ", 3, "--title must not be empty"),
    ("ok", "New Epic", 0, "--max-retries must be at least 1"),
    (" ok ", " New Epic ", 1, None),
])
def test_epic_request_rules(slug, title, retries, diagnostic):
    if diagnostic is None:
        assert validate_request(slug, title, retries) == ("ok", "New Epic")
    else:
        with pytest.raises(EpicError, match=diagnostic):
            validate_request(slug, title, retries)


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT_NAMES = [
    "atomic_write.py",
    "rh-create-epic.py",
    "epic_creation.py",
    "epic_creation_io.py",
    "epic_creation_rules.py",
    "repo_catalog.py",
    "repo_catalog_rules.py",
    "ci_expectation_rules.py",
    "repo_ci_expectations.py",
    "git_probe.py",
    "rh-create-task-stub.py",
    "task_stub_rules.py",
    "task_stub_files.py",
    "task_stub_git.py",
    "task_stub_reservation.py",
    "task_stub_publication.py",
    "kanban_classification.py",
    "workspace_mutation.py",
    "rh-reserve-task-id.py",
    "task_ids.py",
    "task_scratch.py",
    "scratch_layout.py",
    "checklist_progress.py",
    "checklist_rules.py",
    "checklist_dependencies.py",
    "rh-checklist.py",
    "rh-sync-progress.py",
    "task_index_rules.py",
    "task_index_checklist.py",
    "task_index_sync.py",
    "task_index_output.py",
    "pr_delivery_feedback.py",
    "kanban_writer.py",
    "kanban_transition_rules.py",
    "kanban_schema.py",
    "kanban_schema_runtime.py",
    "kanban_terminal_verification.py",
    "rh-kanban-json-validate.py",
    "kanban_validation.py",
    "kanban_validation_rules.py",
    "kanban_validation_files.py",
]
PIVAN_ROOT_ENV_KEYS = (
    "PIVAN_WORKSPACE_ROOT",
    "PIVAN_WORKTREE_ROOT",
    "PIVAN_REPOSITORIES_ROOT",
)


def isolated_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    env = os.environ.copy()
    if extra:
        env.update(extra)
    for key in PIVAN_ROOT_ENV_KEYS:
        env.pop(key, None)
    return env


def run(args, cwd=None, check=False, env=None):
    return subprocess.run(
        args,
        cwd=cwd,
        text=True,
        capture_output=True,
        check=check,
        env=isolated_env(env),
    )


def git(cwd: Path, *args: str, check: bool = True):
    return run(["git", *args], cwd=cwd, check=check)


def write_workspace_skeleton(ws: Path) -> None:
    scripts = ws / "scripts" / "agent"
    scripts.mkdir(parents=True)
    for name in SCRIPT_NAMES:
        shutil.copy2(HARNESS_ROOT / "runtime" / "agent" / name, scripts / name)
    (ws / "epics").mkdir(parents=True)
    (ws / "AGENTS.md").write_text("# rules\n", encoding="utf-8")
    (ws / "README.md").write_text(
        "# Pivan\n\n"
        "## Ongoing\n\n"
        "| Epic | Tasks |\n"
        "|---|---|\n\n"
        "## Initiatives\n\n"
        "| Epic | Progress | Status | Tasks |\n"
        "|---|---|---|---|\n",
        encoding="utf-8",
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


def body_files(root: Path, *, repos: bool = False) -> dict[str, Path]:
    bodies = root / "bodies"
    bodies.mkdir(exist_ok=True)
    paths = {
        "goal": bodies / "goal.md",
        "why": bodies / "why.md",
        "scope": bodies / "scope.md",
    }
    paths["goal"].write_text("Build the thing.\n", encoding="utf-8")
    paths["why"].write_text("Because operators need it.\n", encoding="utf-8")
    paths["scope"].write_text("- One\n- Two\n", encoding="utf-8")
    if repos:
        paths["repos"] = bodies / "repos.json"
        paths["repos"].write_text('{"schemaVersion": 1, "repositories": []}\n', encoding="utf-8")
    return paths


def create_epic_cmd(paths: dict[str, Path], slug: str = "new-epic", kind: str = "initiative") -> list[str]:
    cmd = [
        "python3",
        "scripts/agent/rh-create-epic.py",
        slug,
        "--title",
        "New Epic",
        "--kind",
        kind,
        "--goal-file",
        str(paths["goal"]),
        "--why-file",
        str(paths["why"]),
        "--scope-file",
        str(paths["scope"]),
        "--json",
    ]
    if "repos" in paths:
        cmd.extend(["--repo-catalog-file", str(paths["repos"])])
    return cmd


def ambient_pivan_roots(root: Path) -> dict[str, str]:
    return {
        "PIVAN_WORKSPACE_ROOT": str(root / "ambient-workspace"),
        "PIVAN_WORKTREE_ROOT": str(root / "ambient-worktrees"),
        "PIVAN_REPOSITORIES_ROOT": str(root / "ambient-repositories"),
    }


def assert_no_epic_with_slug(testcase: unittest.TestCase, workspace: Path, slug: str) -> None:
    testcase.assertEqual([], sorted((workspace / "epics").glob(f"E*-{slug}")))


class TestCreateEpic(unittest.TestCase):
    def test_invalid_catalog_refuses_before_any_write_or_commit(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            paths = body_files(tmp, repos=True)
            paths["repos"].write_text("# Repo catalog — E0001 New Epic\n\nprose\n")
            before = git(ws, "rev-parse", "HEAD").stdout
            readme = (ws / "README.md").read_bytes()
            result = run(create_epic_cmd(paths), cwd=ws, env={"PYTHONDONTWRITEBYTECODE": "1"})
            self.assertEqual(result.returncode, 1, result.stdout)
            self.assertIn(str(paths["repos"]) + ":1:", result.stderr)
            self.assertEqual(before, git(ws, "rev-parse", "HEAD").stdout)
            self.assertEqual(readme, (ws / "README.md").read_bytes())
            self.assertEqual([], list((ws / "epics").iterdir()))
            self.assertEqual("", git(ws, "status", "--porcelain").stdout)

    def test_successfully_creates_initiative_epic_and_canonical_index(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            result = run(create_epic_cmd(body_files(tmp)), cwd=ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["epic_id"], "E0001")
            self.assertEqual(payload["kind"], "initiative")
            epic = ws / "epics" / "E0001-new-epic"
            self.assertTrue((epic / "epic.md").is_file())
            self.assertEqual((epic / "notes.md").read_bytes(), b"")
            self.assertEqual(git(ws, "show", "origin/main:epics/E0001-new-epic/notes.md").stdout, "")
            self.assertEqual(
                (epic / "INDEX.md").read_text(encoding="utf-8").splitlines()[-2:],
                ["| # | Slug | Progress | Status |", "|---|---|---|---|"],
            )
            readme = (ws / "README.md").read_text(encoding="utf-8")
            self.assertIn("| [E0001-new-epic](epics/E0001-new-epic/INDEX.md) | □□□□□□□□□□   0% | 🟡 In progress | 0 done |", readme)
            self.assertIn("**Owner:** Test User", (epic / "epic.md").read_text(encoding="utf-8"))
            self.assertEqual(payload["commit"], git(ws, "rev-parse", "origin/main").stdout.strip())

    def test_successfully_creates_ongoing_epic_with_repos_catalog(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            result = run(create_epic_cmd(body_files(tmp, repos=True), slug="ongoing-work", kind="ongoing"), cwd=ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            epic = ws / "epics" / "E0001-ongoing-work"
            self.assertIn("**Status:** 🔵 Active — ongoing", (epic / "epic.md").read_text(encoding="utf-8"))
            self.assertTrue((epic / "repos.json").is_file())
            self.assertEqual((epic / "notes.md").read_bytes(), b"")
            self.assertEqual(git(ws, "show", "origin/main:epics/E0001-ongoing-work/notes.md").stdout, "")
            self.assertIn("| [E0001-ongoing-work](epics/E0001-ongoing-work/INDEX.md) | 0 done |", (ws / "README.md").read_text(encoding="utf-8"))
            self.assertIn("repos.json", git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout)

    def test_ambient_pivan_roots_do_not_redirect_initiative_fixture(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            ambient = tmp / "ambient"
            ambient_ws = Path(ambient_pivan_roots(ambient)["PIVAN_WORKSPACE_ROOT"])
            (ambient_ws / "epics").mkdir(parents=True)

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws, env=ambient_pivan_roots(ambient))

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((ws / "epics" / "E0001-new-epic" / "epic.md").is_file())
            assert_no_epic_with_slug(self, ambient_ws, "new-epic")

    def test_ambient_pivan_roots_do_not_redirect_ongoing_fixture(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            ambient = tmp / "ambient"
            ambient_ws = Path(ambient_pivan_roots(ambient)["PIVAN_WORKSPACE_ROOT"])
            (ambient_ws / "epics").mkdir(parents=True)

            result = run(
                create_epic_cmd(body_files(tmp, repos=True), slug="ongoing-work", kind="ongoing"),
                cwd=ws,
                env=ambient_pivan_roots(ambient),
            )

            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue((ws / "epics" / "E0001-ongoing-work" / "repos.json").is_file())
            assert_no_epic_with_slug(self, ambient_ws, "ongoing-work")

    def test_helper_created_epic_accepts_first_task_stub_without_index_repair(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            first = run(create_epic_cmd(body_files(tmp)), cwd=ws)
            self.assertEqual(first.returncode, 0, first.stderr)

            second = run(
                [
                    "python3",
                    "scripts/agent/rh-create-task-stub.py",
                    "epics/E0001-new-epic",
                    "first-task",
                    "--work-type", "  Fixture change  ", "--area", "Kanban & CI",
                    "--title",
                    "First Task",
                    "--json",
                ],
                cwd=ws,
            )

            self.assertEqual(second.returncode, 0, second.stderr)
            task_payload = json.loads(second.stdout)
            self.assertEqual(task_payload["task_id"], "T0001")
            index_text = (ws / "epics" / "E0001-new-epic" / "INDEX.md").read_text(encoding="utf-8")
            self.assertIn("| T0001 | [first-task]", index_text)

    def test_fails_without_git_user_name_before_mutation(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            git(ws, "config", "--unset", "user.name")
            empty_global = tmp / "empty-gitconfig"
            empty_global.write_text("", encoding="utf-8")
            env = os.environ.copy()
            env["GIT_CONFIG_NOSYSTEM"] = "1"
            env["GIT_CONFIG_GLOBAL"] = str(empty_global)
            env["HOME"] = str(tmp / "empty-home")
            env["XDG_CONFIG_HOME"] = str(tmp / "empty-xdg")

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws, env=env)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("git config user.name", result.stderr)
            self.assertFalse((ws / "epics" / "E0001-new-epic").exists())

    def test_fails_on_existing_target_path_without_deleting_it(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            existing = ws / "epics" / "E0001-new-epic"
            existing.mkdir(parents=True)
            (existing / "keep.txt").write_text("operator content\n", encoding="utf-8")

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("target epic slug already exists", result.stderr)
            self.assertEqual((existing / "keep.txt").read_text(encoding="utf-8"), "operator content\n")

    def test_fails_on_non_main_branch(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            git(ws, "checkout", "-b", "feature")

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("must run from the primary checkout on main", result.stderr)
            self.assertFalse((ws / "epics" / "E0001-new-epic").exists())

    def test_unrelated_untracked_files_are_not_committed(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            (ws / "scratch.txt").write_text("leave me\n", encoding="utf-8")

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            remote_files = git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout.splitlines()
            self.assertNotIn("scratch.txt", remote_files)
            self.assertTrue((ws / "scratch.txt").exists())

    def test_pre_staged_unrelated_files_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, _remote = init_repo_with_remote(tmp)
            (ws / "AGENTS.md").write_text("# changed\n", encoding="utf-8")
            git(ws, "add", "AGENTS.md")

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws)

            self.assertNotEqual(result.returncode, 0)
            self.assertIn("pre-staged", result.stderr)
            self.assertFalse((ws / "epics" / "E0001-new-epic").exists())

    def test_remote_movement_retries_with_next_epic_id(self):
        with tempfile.TemporaryDirectory() as tmp_name:
            tmp = Path(tmp_name)
            ws, remote = init_repo_with_remote(tmp)
            marker = tmp / "hook-ran"
            race_script = tmp / "race_remote.py"
            race_script.write_text(
                "\n".join(
                    [
                        "import subprocess",
                        "from pathlib import Path",
                        f"remote = Path({str(remote)!r})",
                        f"other = Path({str(tmp / 'other')!r})",
                        "subprocess.run(['git', 'clone', '--branch', 'main', str(remote), str(other)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)",
                        "subprocess.run(['git', 'config', 'user.email', 'test@example.com'], cwd=other, check=True)",
                        "subprocess.run(['git', 'config', 'user.name', 'Other User'], cwd=other, check=True)",
                        "epic = other / 'epics' / 'E0001-other-epic'",
                        "epic.mkdir(parents=True)",
                        "(epic / 'epic.md').write_text('← [README](../../README.md)\\n\\n# Epic — Other Epic\\n\\n**Status:** 🟡 In progress\\n', encoding='utf-8')",
                        "(epic / 'INDEX.md').write_text('← [README](../../README.md)\\n\\n# E0001 Other Epic — Task Index\\n\\n| # | Slug | Progress | Status |\\n|---|---|---|---|\\n', encoding='utf-8')",
                        "readme = other / 'README.md'",
                        "readme.write_text(readme.read_text(encoding='utf-8') + '| [E0001-other-epic](epics/E0001-other-epic/INDEX.md) | □□□□□□□□□□   0% | 🟡 In progress | 0 done |\\n', encoding='utf-8')",
                        "subprocess.run(['git', 'add', '.'], cwd=other, check=True)",
                        "subprocess.run(['git', 'commit', '-m', 'epic(E0001): create other-epic'], cwd=other, check=True, stdout=subprocess.DEVNULL)",
                        "subprocess.run(['git', 'push', 'origin', 'main'], cwd=other, check=True, stdout=subprocess.DEVNULL)",
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            hook = ws / ".git" / "hooks" / "pre-push"
            hook.write_text(
                f"#!/bin/sh\nset -eu\nif [ ! -f {marker} ]; then\n  touch {marker}\n  python3 {race_script}\nfi\n",
                encoding="utf-8",
            )
            hook.chmod(0o755)

            result = run(create_epic_cmd(body_files(tmp)), cwd=ws)

            self.assertEqual(result.returncode, 0, result.stderr)
            payload = json.loads(result.stdout)
            self.assertEqual(payload["epic_id"], "E0002")
            self.assertEqual(len(payload["attempts"]), 2)
            self.assertTrue((ws / "epics" / "E0002-new-epic").is_dir())
            remote_files = git(ws, "ls-tree", "-r", "--name-only", "origin/main").stdout
            self.assertIn("epics/E0001-other-epic/INDEX.md", remote_files)
            self.assertIn("epics/E0002-new-epic/INDEX.md", remote_files)


if __name__ == "__main__":
    unittest.main()
