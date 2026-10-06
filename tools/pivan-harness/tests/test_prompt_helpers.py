"""Public prompt commands must work from only a copied harness package."""
from __future__ import annotations

import fcntl
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
ROOT = PACKAGE.parents[1]
FIXTURE = runpy.run_path(str(ROOT / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]


@pytest.fixture
def installed(tmp_path):
    package = tmp_path / "package with spaces"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    workspace = tmp_path / "control workspace"
    task = workspace / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (workspace / "AGENTS.md").write_text("# rules\n")
    (workspace / "README.md").write_text("# tasks\n")
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    record = FIXTURE()
    record["scheduler"].pop("deadline")
    (task / "kanban.json").write_text(json.dumps(record))
    return package, workspace, task


def command(installed, name, *args):
    package, workspace, _ = installed
    env = os.environ.copy()
    env["PIVAN_GUI_PATH"] = str(package / "unavailable-source")
    env["PIVAN_TASK_PATH"] = str(installed[2])
    return subprocess.run(
        [sys.executable, str(package / "cli.py"), "--workspace", str(workspace), name, *map(str, args)],
        cwd=workspace, env=env, text=True, capture_output=True, check=False,
    )


def transition(installed, phase="qa", *args):
    return command(installed, "kanban-transition", installed[2], "--phase", phase,
                   "--next-action", "Continue.", "--evidence", "Fixture proof.", *args)


@pytest.mark.parametrize("phase,expected", [
    ("implementation", ("Coding", "Running", "running")),
    ("coding", ("Coding", "Running", "running")),
    ("qa", ("QA", "Running", "running")),
    ("review-pr", ("Review/PR", "PR open", "running")),
    ("runner-merge-pending", ("Review/PR", "Runner merge pending", "running")),
    ("needs-operator", ("Review/PR", "Needs operator", "needs-operator")),
    ("ci-failed", ("Review/PR", "CI failed", "failed")),
    ("validation-failed", ("Review/PR", "Validation failed", "failed")),
    ("blocked", ("Review/PR", "Blocked", "blocked")),
    ("done", ("Review/PR", "Done evidence pending", "succeeded")),
])
def test_packaged_transition_presets(installed, phase, expected):
    before = (installed[2] / "checklist.md").read_bytes()
    result = transition(installed, phase)
    assert result.returncode == 0, result.stderr
    saved = json.loads((installed[2] / "kanban.json").read_text())
    assert (saved["currentLane"], saved["substate"], saved["scheduler"]["runState"]) == expected
    assert (installed[2] / "checklist.md").read_bytes() == before


def test_same_lane_preserves_metadata_and_upserts_pr(installed):
    path = installed[2] / "kanban.json"
    record = json.loads(path.read_text())
    record.update(currentLane="QA", planningSessionCostUsd=1.2,
                  successor="epics/E9999-fixture/T1000-next", remoteCi={"activeRequests": [], "runHistory": []},
                  implementationStartedAt="2026-06-24T10:00:00Z")
    record["hitlGates"] = {"qaManualSmoke": True, "reviewPr": True, "deployRelease": True}
    record["guardrails"] = [{"label": "Smoke", "checked": False, "status": "failed",
                             "group": "validation", "evidence": None, "reason": None, "command": None}]
    record["scheduler"].update(stopRequested=True, pauseRequested=True, sessionCostUsd=2.3)
    validate = runpy.run_path(str(installed[0] / "runtime/agent/rh-kanban-json-validate.py"))["validate"]
    validate(record, profile="active")
    path.write_text(json.dumps(record))
    result = transition(installed, "qa", "--repo", "sample", "--base-branch", "main",
                        "--feature-branch", "task/T0999", "--pr-url", "https://github.com/o/r/pull/9",
                        "--pr-state", "OPEN", "--pr-ci", "pending", "--pr-task-link", "T0999")
    assert result.returncode == 0, result.stderr
    saved = json.loads(path.read_text())
    for key in ("planningSessionCostUsd", "successor", "remoteCi", "implementationStartedAt", "hitlGates", "guardrails"):
        assert saved[key] == record[key]
    for key in ("stopRequested", "pauseRequested", "sessionCostUsd"):
        assert saved["scheduler"][key] == record["scheduler"][key]
    assert saved["transitions"][-1]["fromLane"] == saved["transitions"][-1]["toLane"] == "QA"
    assert saved["repositories"][0]["pullRequests"][0]["number"] == 9


@pytest.mark.parametrize("case", ["newer", "bad-json", "bad-repo", "bad-phase", "missing-field", "bad-id"])
def test_invalid_transition_does_not_write(installed, case):
    path = installed[2] / "kanban.json"
    extra = []
    if case == "newer":
        record = json.loads(path.read_text())
        record.update(schemaVersion=3, retainedFutureField={"preserve": True})
        path.write_text(json.dumps(record))
    elif case == "bad-json":
        path.write_text("{broken")
    elif case == "bad-repo":
        extra = ["--repository-json", "{}"]
    elif case == "bad-id":
        extra = ["--repo", "sample", "--base-branch", "pending"]
    before = path.read_bytes()
    if case == "missing-field":
        result = command(installed, "kanban-transition", installed[2], "--phase", "qa")
    else:
        result = transition(installed, "unknown" if case == "bad-phase" else "qa", *extra)
    assert result.returncode != 0
    assert path.read_bytes() == before
    assert not (installed[1] / "tmp/.pivan-maintenance").exists()


def test_transition_rejects_foreign_workspace_and_exclusive_admission(installed, tmp_path):
    foreign = tmp_path / "foreign"
    task = foreign / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (foreign / "AGENTS.md").write_text("# rules")
    (foreign / "README.md").write_text("# tasks")
    path = task / "kanban.json"
    path.write_text(json.dumps(FIXTURE()))
    before = path.read_bytes()
    result = command(installed, "kanban-transition", task, "--phase", "qa",
                     "--next-action", "Continue", "--evidence", "proof")
    assert result.returncode != 0
    assert "outside the selected workspace" in result.stderr
    assert path.read_bytes() == before
    fd = os.open(installed[1], os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = transition(installed)
        assert result.returncode != 0
        assert "admission busy" in result.stderr
    finally:
        os.close(fd)


@pytest.fixture
def source(tmp_path):
    source = tmp_path / "source worktree"
    source.mkdir()
    subprocess.run(["git", "init", "-b", "fixture-head", str(source)], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(source), "remote", "add", "origin", "https://github.com/o/r.git"], check=True)
    (source / "screen shot.png").write_bytes(b"\x89PNG\r\n\x1a\nfixture image")
    subprocess.run(["git", "-C", str(source), "add", "."], check=True)
    subprocess.run(["git", "-C", str(source), "-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "fixture"], check=True, capture_output=True)
    return source


def test_packaged_assets_use_canonical_local_storage_and_unique_runs(installed, source):
    outputs = []
    for _ in range(2):
        result = command(installed, "pr-smoke-assets", "--source-worktree", source,
                         "--task", "T0999", "--label", "Space label", "--screenshot", "screen shot.png",
                         "--analysis", "Visible fixture UI passes navigation inspection.")
        assert result.returncode == 0, result.stderr
        record = json.loads(next(line.split(": ", 1)[1] for line in result.stdout.splitlines() if line.startswith("Local smoke evidence: ")))
        image = installed[1] / record["screenshot"]
        assert image.parent == installed[1] / "tmp/E9999/T0999/screenshots"
        assert image.read_bytes() == (source / "screen shot.png").read_bytes()
        assert record["task"] == "epics/E9999-fixture/T0999-fixture"
        assert record["inspection"] == "passed" and record["sha256"]
        outputs.append(image)
    assert outputs[0] != outputs[1]
    assert not (source / ".github").exists()
    assert not (installed[1] / ".github").exists()
    assert subprocess.check_output(["git", "-C", str(source), "status", "--porcelain"]) == b""
    assert "not remotely viewable" in result.stdout


def test_packaged_assets_dry_run_and_repo_slug(installed, source):
    result = command(installed, "pr-smoke-assets", "--source-worktree", source,
                     "--task", "T0999", "--label", "Dry run", "--analysis", "Reviewed fixture", "--screenshot", source / "screen shot.png", "--dry-run", "--repo", "other/repo")
    assert result.returncode == 0, result.stderr
    assert "Deprecated remote-ref options ignored" in result.stderr
    assert "Local smoke evidence:" not in result.stdout
    assert not (source / ".github").exists()
    assert not (installed[1] / "tmp/E9999/T0999/screenshots").exists()


@pytest.mark.parametrize("case", ["unset", "missing", "relative", "nested", "workspace", "bad-id", "missing-image", "extension", "dangling-label"])
def test_assets_refuse_invalid_context_or_arguments(installed, source, case):
    args = ["--source-worktree", source, "--task", "T0999", "--label", "Fixture", "--analysis", "Reviewed fixture", "--screenshot", "screen shot.png"]
    if case == "unset":
        args = args[2:]
    elif case == "missing":
        args[1] = source / "missing"
    elif case == "relative":
        args[1] = "relative"
    elif case == "nested":
        args[1] = source / "nested"
        args[1].mkdir()
    elif case == "workspace":
        args[1] = installed[1]
    elif case == "bad-id":
        args[3] = "T999"
    elif case == "missing-image":
        args[-1] = "missing.png"
    elif case == "extension":
        args[-1] = "image.txt"
    else:
        args += ["--label"]
    result = command(installed, "pr-smoke-assets", *args)
    assert result.returncode != 0
    assert not list(source.glob(".github/pr-assets/**/*.*"))
    assert not (installed[1] / ".github").exists()


@pytest.mark.parametrize("redirect", ["directory", "file"])
def test_assets_refuse_symlink_output(installed, source, tmp_path, redirect):
    outside = tmp_path / "outside"
    outside.mkdir()
    scratch = installed[1] / "tmp/E9999/T0999"
    scratch.mkdir(parents=True)
    if redirect == "directory":
        (scratch / "screenshots").symlink_to(outside, target_is_directory=True)
    else:
        target = outside / "keep.png"
        target.write_bytes(b"untouched")
        (source / "screen shot.png").unlink()
        (source / "screen shot.png").symlink_to(target)
    before = {p.name: p.read_bytes() for p in outside.iterdir()}
    result = command(installed, "pr-smoke-assets", "--source-worktree", source,
                     "--task", "T0999", "--label", "proof", "--analysis", "Reviewed fixture", "--screenshot", "screen shot.png")
    assert result.returncode != 0
    assert "symlink" in result.stderr
    assert {p.name: p.read_bytes() for p in outside.iterdir()} == before


def test_public_help(installed):
    result = command(installed, "--help")
    assert result.returncode == 0
    for name in ("kanban-transition", "pr-smoke-assets"):
        assert name in result.stdout
        help_result = command(installed, name, "--help")
        assert help_result.returncode == 0, help_result.stderr
    assert "--source-worktree" in command(installed, "pr-smoke-assets", "--help").stdout
