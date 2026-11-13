from __future__ import annotations

import ast
from contextlib import redirect_stderr, redirect_stdout
import importlib.util
import io
import json
import os
import re
import shutil
import subprocess
import sys
import traceback
from pathlib import Path

import pytest


PACKAGE = Path(__file__).resolve().parents[1]
CLI = PACKAGE / "cli.py"


def workspace(root: Path) -> Path:
    (root / "epics").mkdir(parents=True)
    (root / "AGENTS.md").write_text("# rules\n")
    (root / "README.md").write_text("# tasks\n")
    return root


def run(*args: str, cwd: Path | None = None, env: dict[str, str] | None = None):
    return subprocess.run(
        [sys.executable, str(CLI), *args],
        cwd=cwd,
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


@pytest.mark.parametrize("copied_package", [False, True])
def test_workspace_publish_named_help_and_strict_arguments(tmp_path, copied_package):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "selected workspace")
    command = [sys.executable, str(package / "cli.py"), "--workspace", str(ws), "workspace-publish"]
    help_result = subprocess.run([*command, "--help"], capture_output=True, text=True)
    assert help_result.returncode == 0 and "--observe" in help_result.stdout and "--resume" in help_result.stdout
    for text in ("pivan-harness workspace-publish --message", "exit 3", "only published means", "operator approved"):
        assert text in help_result.stdout, text
    for args in ([], ["--message", ""], ["--message", "approved"],
                 ["--message", "approved", "--path", "file.md", "--force"],
                 ["--observe", "a" * 40, "--path", "file.md"]):
        invalid = subprocess.run([*command, *args], capture_output=True, text=True)
        assert invalid.returncode == 2 and "error:" in invalid.stderr
    assert not (ws / ".git").exists()


@pytest.mark.parametrize("copied_package", [False, True])
def test_foreground_pr_merge_named_dispatch_and_strict_arguments(tmp_path: Path, copied_package: bool):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")
    def invoke(*args):
        return subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                               "task-pr-merge", *args], capture_output=True, text=True)
    result = invoke("--help")
    assert result.returncode == 0, result.stderr
    assert "--skip-main-sync" in result.stdout and "--head" in result.stdout
    # Do not admit passthrough bypass/cleanup/delegation flags, even in copied packages.
    result = invoke("--repo", str(ws), "--pr", "42", "--head", "a" * 40, "--squash", "--admin")
    assert result.returncode == 2 and "unrecognized arguments" in result.stderr
    result = invoke("--repo", str(ws), "--pr", "42", "--head", "a" * 40)
    assert result.returncode == 2 and "required" in result.stderr


@pytest.mark.parametrize("copied_package", [False, True])
def test_retired_backup_dispatch_and_payload_have_no_effects(tmp_path, copied_package):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")
    home = tmp_path / "isolated home"
    home.mkdir()
    sentinels = {
        ws / "artifacts/E0001/T0001/retained.bin": b"retained output",
        ws / ".pivan/artifact-backup/rclone.conf": b"synthetic private configuration",
        home / "Library/Application Support/com.pivan.app/artifact-backup.json": b'{"enabled":true}',
    }
    for path, content in sentinels.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    marker = tmp_path / "provider-was-called"
    provider = bin_dir / "rclone"
    provider.write_text(f'#!{sys.executable}\nfrom pathlib import Path\nPath({str(marker)!r}).touch()\n')
    provider.chmod(0o700)
    env = {**os.environ, "HOME": str(home), "PATH": str(bin_dir) + os.pathsep + os.environ.get("PATH", "")}
    argv = [sys.executable, str(package / "cli.py"), "--workspace", str(ws)]
    help_result = subprocess.run([*argv, "--help"], env=env, capture_output=True, text=True)
    assert help_result.returncode == 0
    for command in ("artifact-backup", "artifact-folder-backup"):
        assert command not in help_result.stdout
        for args in (("--help",), ("--apply",), ("--list-remotes",)):
            result = subprocess.run([*argv, command, *args], env=env, capture_output=True, text=True)
            assert result.returncode != 0
            assert f"unknown command: {command}" in result.stderr
    for name in ("rh-artifact-backup.py", "rh-artifact-folder-backup.py", "rh-artifact-folder-credentials.py"):
        assert not list((package / "runtime").rglob(name))
        result = subprocess.run([*argv, "run", "agent/" + name], env=env, capture_output=True, text=True)
        assert result.returncode != 0 and "runtime command not found" in result.stderr
    assert not marker.exists()
    assert {path: path.read_bytes() for path in sentinels} == sentinels


def test_version_and_doctor_report_runtime(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    result = run("--workspace", str(ws), "doctor", "--json")

    report = json.loads(result.stdout)
    # Host git/gh/recording state varies; the exit status must match the reported problems.
    assert result.returncode == (1 if load_cli().doctor_problems(report) else 0), result.stderr
    assert report["runtimeAvailable"] is True
    assert report["workspace"] == str(ws)
    assert report["version"] != "unknown"
    assert report["python"] == sys.executable
    assert report["pythonMinimum"] == "3.9"
    assert report["pythonSupported"] is True


def load_cli():
    spec = importlib.util.spec_from_file_location("pivan_cli_under_test", CLI)
    module = importlib.util.module_from_spec(spec)
    sys.path.insert(0, str(PACKAGE))
    try:
        spec.loader.exec_module(module)
    finally:
        sys.path.remove(str(PACKAGE))
    return module


def healthy_report(**changes):
    report = {
        "cli": "pivan-harness", "version": "1.2.3", "sourceMode": False,
        "packageRoot": "/pkg", "runtimeRoot": "/pkg/runtime", "runtimeAvailable": True,
        "taskIdDigits": 4, "taskIdProtocolAvailable": True,
        "workspace": "/ws", "workspaceValid": True,
        "python": "/py", "pythonVersion": "3.12.1", "pythonMinimum": "3.9", "pythonSupported": True,
        "gitTools": {"git": {"tool": "git", "minimum": "2.55.0", "path": "/g", "version": "2.55.0",
                             "origin": "managed", "reason": "", "repair": "x"}},
        "gitOperationRecords": {"availability": "available", "store": "/ws/store"},
    }
    report.update(changes)
    return report


@pytest.mark.parametrize("changes, expected", [
    ({}, None),
    ({"gitOperationRecords": {"availability": "unavailable", "category": "storage-missing", "reason": "store-unavailable"}}, None),
    ({"runtimeAvailable": False}, "runtime missing"),
    ({"pythonSupported": False}, "below 3.9"),
    ({"taskIdProtocolAvailable": False}, "task identity protocol"),
    ({"workspace": None, "workspaceValid": False,
      "gitOperationRecords": {"availability": "unavailable", "reason": "workspace-unavailable"}}, "no valid workspace"),
    ({"gitTools": {"gh": {"error": "gh 2.10 is below 2.98.0"}}}, "gh: gh 2.10 is below"),
    ({"gitOperationRecords": {"availability": "degraded", "reason": "recording-failed",
                              "recovery": "Inspect store access."}}, "degraded (recording-failed): Inspect store access."),
])
def test_doctor_lists_actionable_problems_only(changes, expected):
    cli = load_cli()
    report = healthy_report(**changes)
    problems = cli.doctor_problems(report)
    text = cli.format_doctor(report, problems)
    lines = text.splitlines()
    assert lines[0] == "pivan-harness 1.2.3 (installed)"
    assert all(len(line) <= 160 for line in lines if not line.startswith("  - "))
    assert "{" not in text
    if expected is None:
        assert problems == [] and lines[-1] == "No problems found."
    else:
        assert len(problems) == 1 and expected in problems[0]
        assert "Problems:" in lines and lines[-1] == f"  - {problems[0]}"


def test_doctor_help_and_strict_arguments_need_no_workspace(tmp_path: Path):
    env = dict(os.environ, PIVAN_WORKSPACE_ROOT=str(tmp_path / "absent"))
    for args in (["doctor", "--help"], ["doctor", "-h"], ["help", "doctor"]):
        result = run(*args, cwd=tmp_path, env=env)
        assert result.returncode == 0 and result.stdout.startswith("Usage: pivan-harness ") and "exits 1" in result.stdout
    bad = run("doctor", "--verbose", cwd=tmp_path, env=env)
    assert bad.returncode == 1 and "help doctor" in bad.stderr and not bad.stdout
    plain = run("doctor", cwd=tmp_path, env=env)
    assert plain.returncode == 1 and "no valid workspace found" in plain.stdout
    assert not list(tmp_path.iterdir())


def select_in_app(home: Path, root: Path | str) -> None:
    state = home / "Library/Application Support/com.pivan.app/workspace.json"
    state.parent.mkdir(parents=True, exist_ok=True)
    state.write_text(json.dumps({"workspaceRoot": str(root)}))


def test_current_directory_never_selects_a_workspace(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    nested = ws / "epics" / "E0001-test"
    nested.mkdir()
    env = dict(os.environ, HOME=str(tmp_path / "home"))
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    result = run("checklist", "verify", "missing.md", cwd=nested, env=env)
    assert result.returncode == 1
    assert "no Pivan workspace" in result.stderr and "select a workspace in the Pivan app" in result.stderr
    assert "--workspace" not in result.stderr


def test_session_workspace_wins_then_app_selection(tmp_path: Path):
    session, selected = workspace(tmp_path / "session ws"), workspace(tmp_path / "selected ws")
    home = tmp_path / "home"
    select_in_app(home, selected)
    env = dict(os.environ, HOME=str(home), PIVAN_WORKSPACE_ROOT=str(session))
    report = json.loads(run("doctor", "--json", cwd=tmp_path, env=env).stdout)
    assert report["workspace"] == str(session.resolve())
    env.pop("PIVAN_WORKSPACE_ROOT")
    report = json.loads(run("doctor", "--json", cwd=tmp_path, env=env).stdout)
    assert report["workspace"] == str(selected.resolve())
    # A dispatched command runs against the selection and receives it explicitly.
    result = run("checklist", "verify", "missing.md", cwd=tmp_path, env=env)
    assert result.returncode == 1 and "missing.md" in result.stderr


@pytest.mark.parametrize("source", ["env", "app"])
def test_invalid_selected_workspace_is_refused_not_skipped(tmp_path: Path, source: str):
    good = workspace(tmp_path / "good")
    home = tmp_path / "home"
    env = dict(os.environ, HOME=str(home))
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    if source == "env":
        select_in_app(home, good)
        env["PIVAN_WORKSPACE_ROOT"] = str(tmp_path / "not a workspace")
        label = "PIVAN_WORKSPACE_ROOT"
    else:
        select_in_app(home, tmp_path / "gone")
        label = "app selection"
    result = run("checklist", "verify", "x.md", cwd=good, env=env)
    assert result.returncode == 1 and f"{label} is not a valid Pivan workspace" in result.stderr


def test_malformed_app_selection_is_treated_as_absent(tmp_path: Path):
    home = tmp_path / "home"
    state = home / "Library/Application Support/com.pivan.app/workspace.json"
    state.parent.mkdir(parents=True)
    env = dict(os.environ, HOME=str(home))
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    for content in ("not json", "[]", '{"workspaceRoot": ""}', '{"workspaceRoot": 3}'):
        state.write_text(content)
        result = run("checklist", "verify", "x.md", cwd=tmp_path, env=env)
        assert result.returncode == 1 and "no Pivan workspace" in result.stderr, content


def test_every_named_command_help_needs_no_workspace_and_writes_nothing(tmp_path: Path):
    commands, _ = help_catalog()
    outside = tmp_path / "outside"
    outside.mkdir()
    env = dict(os.environ, HOME=str(tmp_path / "home"), PYTHONDONTWRITEBYTECODE="1")
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    for name in sorted(commands):
        result = run(name, "--help", cwd=outside, env=env)
        assert result.returncode == 0, (name, result.stderr)
        assert "usage" in (result.stdout + result.stderr).lower(), name
        assert "no Pivan workspace" not in result.stderr, name
    assert not list(outside.iterdir()) and not (tmp_path / "home").exists()


def test_every_named_command_help_names_the_public_command(tmp_path: Path):
    commands, _ = help_catalog()
    env = dict(os.environ, HOME=str(tmp_path / "home"), PYTHONDONTWRITEBYTECODE="1")
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    for name in sorted(commands):
        text = run(name, "--help", cwd=tmp_path, env=env).stdout
        head = "\n".join(text.strip().splitlines()[:3])
        assert f"pivan-harness {name}" in head, (name, head)
        assert not re.search(r"\brh-[a-z-]+\.(?:py|sh)\b|\b[a-z_]+\.py\b", head), (name, head)


def test_workspace_optional_commands_run_without_workspace(tmp_path: Path):
    env = dict(os.environ, HOME=str(tmp_path / "home"))
    env.pop("PIVAN_WORKSPACE_ROOT", None)
    example = PACKAGE / "tests/fixtures/rh-calc-proposal-cost-example.json"
    result = subprocess.run([sys.executable, str(CLI), "calc-proposal-cost", "--stdin"], input=example.read_text(),
                            cwd=tmp_path, env=env, capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert "no Pivan workspace" not in result.stderr


def test_workspace_override_is_hidden_from_help(tmp_path: Path):
    env = dict(os.environ, HOME=str(tmp_path / "home"))
    texts = [run("--help", cwd=tmp_path, env=env).stdout]
    texts += [run("help", name, cwd=tmp_path, env=env).stdout for name in ("doctor", "run", "git-record")]
    assert all("--workspace" not in text for text in texts)


def test_checklist_item_operations_route_through_source_and_copied_package(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    for package in (PACKAGE, copied):
        ws = workspace(tmp_path / ("source-ws" if package == PACKAGE else "copied-ws"))
        task = ws / "epics" / "E0005-test" / "T0001-test"
        task.mkdir(parents=True)
        checklist = task / "checklist.md"
        content = ("# Task T0001 — Test\n## Status: 🟡 In progress\n**Epic:** E0005-test\n"
                   "## Goal\nCLI test.\n## Phases\n### Phase A\n- [ ] First\n- [ ] Second\n")
        checklist.write_text(content)
        def invoke(*args):
            return subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                                   "checklist", *args], capture_output=True, text=True)
        listed = invoke("list", str(checklist))
        assert listed.returncode == 0, listed.stderr
        assert "A/1 [ ] - [ ] First" in listed.stdout
        assert checklist.read_text() == content
        checked = invoke("check", str(checklist), "A/2")
        assert checked.returncode == 0, checked.stderr
        assert "A/2 changed: - [ ] Second" in checked.stdout
        assert checklist.read_text() == content.replace("- [ ] Second", "- [x] Second")
        invalid = invoke("check", str(checklist), "A/1", "A/3")
        assert invalid.returncode == 1 and invalid.stdout == ""
        assert checklist.read_text() == content.replace("- [ ] Second", "- [x] Second")
        # Ordinary dispatcher identity guard stays ahead of the new writer.
        (ws / "epics" / "E0005-test" / "T10000-unsafe").mkdir()
        rejected = invoke("check", str(checklist), "A/1")
        assert rejected.returncode == 1 and rejected.stdout == ""
        assert "T10000" in rejected.stderr
        assert checklist.read_text() == content.replace("- [ ] Second", "- [x] Second")


@pytest.mark.parametrize("copied_package", [False, True])
def test_bookkeeping_policy_and_representative_public_dispatch(tmp_path: Path, copied_package: bool, monkeypatch):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "selected workspace")
    task = ws / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    for name, text in (("checklist.md", "## Status: 🟡 Not started\n"), ("plan.md", "# Plan\n"), ("trace.md", "# Trace\n")):
        (task / name).write_text(text)
    (task.parent / "INDEX.md").write_text("# Fixture index\n")
    state = ws / "tmp/.pivan-maintenance"
    state.mkdir(parents=True)
    for name in ("workspace-generation.json", "E9999-T0999-generation.json"):
        (state / name).write_text(json.dumps({"at": "2026-10-06T10:00:00Z", "token": name}))
    path = task / "kanban.json"
    record = json.loads((PACKAGE.parents[1] / "src/__tests__/fixtures/task-run-legacy.json").read_text())
    record.update(currentLane="Intake", substate="Ready", scheduler=None, transitions=[])
    record["planningSessionCostUsd"] = 0.2
    record["successor"] = "epics/E9999-fixture/T0998-successor"
    remote_repo = {"label": "fixture", "owner": "example", "name": "fixture"}
    workflow = {"name": "CI", "path": ".github/workflows/ci.yaml", "id": None}
    observation = {"runId": 1, "runUrl": "https://github.com/example/fixture/actions/runs/1",
                   "branch": "feature", "headSha": "abc", "status": "completed", "conclusion": "failure",
                   "observedAt": "2026-10-06T10:00:00Z", "error": None,
                   "checks": [{"name": "Tests", "status": "completed", "conclusion": "failure", "detailsUrl": None}]}
    record["remoteCi"] = {"activeRequests": [{
        "requestId": "feature-abc", "epicId": "E9999", "epicPath": "epics/E9999-fixture",
        "taskId": "T0999", "taskPath": "epics/E9999-fixture/T0999-fixture", "repository": remote_repo,
        "kind": "feature", "workflow": workflow, "requiredChecks": ["Tests"], "targetBranch": "feature",
        "targetRef": "feature", "requiredSha": "abc", "pullRequest": {"number": 1, "url": "https://github.com/example/fixture/pull/1"},
        "registeredAt": "2026-10-06T10:00:00Z", "state": "failed", "lastObservation": observation,
    }], "runHistory": [{
        "runId": 1, "attempt": 1, "runUrl": observation["runUrl"], "repository": remote_repo, "workflow": workflow,
        "branch": "feature", "headSha": "abc", "status": "completed", "conclusion": "failure",
        "observedAt": "2026-10-06T10:00:00Z", "requestIds": ["feature-abc"], "epicId": "E9999", "taskId": "T0999",
        "checks": observation["checks"],
    }]}
    record["warnings"] = ["Retain failed remote evidence."]
    record["guardrails"] = [{"label": "Smoke", "checked": False, "status": "failed", "group": "validation",
                             "evidence": "Original failure", "reason": "Needs diagnosis", "command": "fixture smoke"}]
    record["pushback"] = {key: "Retained" for key in ("failedCheck", "observed", "expected", "repro", "evidence", "returnCriteria")}

    # The matrix tests the actual policy/parser/writer in process. Only the
    # representative dispatch and cross-process lease cases need CLI children.
    spec = importlib.util.spec_from_file_location(
        "bookkeeping_policy_" + str(copied_package), package / "runtime/agent/kanban_transition.py")
    policy = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, policy)
    spec.loader.exec_module(policy)

    def invoke(*args, selected=ws, public=False):
        argv = ["kanban-transition", str(task), "--next-action", "Packet ready.",
                "--evidence", "Packet inspected.", "--timestamp", "2026-10-06T10:05:00+02:00", *args]
        if public:
            return subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(selected), *argv],
                                  capture_output=True, text=True)
        stdout, stderr = io.StringIO(), io.StringIO()
        with monkeypatch.context() as patch, redirect_stdout(stdout), redirect_stderr(stderr):
            patch.setattr(sys, "argv", argv)
            try:
                code = policy.main(str(selected))
            except SystemExit as error:
                code = error.code if isinstance(error.code, int) else 1
                if isinstance(error.code, str):
                    print(error.code, file=sys.stderr)
            except Exception:
                # Preserve the same observable uncaught-error result as Python's
                # process boundary, including diagnostics, rather than hiding it.
                traceback.print_exc()
                code = 1
        return subprocess.CompletedProcess(argv, code or 0, stdout.getvalue(), stderr.getvalue())

    def snapshot():
        return {str(p.relative_to(ws)): (p.read_bytes(), p.stat().st_ino, p.stat().st_mtime_ns)
                for p in ws.rglob("*") if p.is_file()}

    # Only four descriptive fields may change, including with live independent controls.
    for populated in (False, True):
        if populated:
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            record["hitlGates"]["customApproval"] = True  # Canonical active-profile compatibility, not local-check relaxation.
            record["scheduler"] = json.loads((PACKAGE.parents[1] / "src/__tests__/fixtures/task-run-legacy.json").read_text())["scheduler"]
            record["scheduler"].update(pauseRequested=True, stopRequested=True, sessionCostUsd=0.3)
            record["ownerSession"] = "independent-owner"
            record["implementationStartedAt"] = "2026-09-20T09:00:00Z"
            record["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "feature",
                "deployTarget": None, "pullRequests": [{"number": 1, "url": "https://github.com/example/fixture/pull/1",
                    "state": "open", "ci": "pending", "taskLink": "checklist.md"}]}]
        path.write_text(json.dumps(record))
        before = snapshot()
        result = invoke("--bookkeeping", "--lane", "Intake", "--substate", "Ready", public=not populated)
        assert result.returncode == 0, result.stderr
        saved = json.loads(path.read_text())
        assert {key for key in saved if saved[key] != record[key]} == {
            "lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}
        assert saved["transitions"][-1]["fromLane"] == saved["transitions"][-1]["toLane"] == "Intake"
        after = snapshot()
        assert {key for key in after if after[key] != before[key]} == {
            str(path.relative_to(ws)), "tmp/.pivan-maintenance/E9999-T0999-generation.json"}

    for flags in (
        ("--lane", "Intake", "--substate", "Ready", "--run-state", "pending"),
        ("--lane", "Intake", "--substate", "Ready"),
        ("--lane", "invalid", "--substate", "Ready", "--run-state", "idle"),
        ("--lane", "Intake", "--substate", "", "--run-state", "idle"),
        ("--bookkeeping", "--phase", "qa"),
        ("--bookkeeping", "--run-state", "running"),
        ("--bookkeeping", "--lane", "Coding"),
        ("--bookkeeping", "--substate", "Running"),
        ("--bookkeeping", "--resume-prompt", "changed"),
        ("--bookkeeping", "--repo", "new-repo"),
        ("--bookkeeping", "--last-outcome", "changed"),
        ("--bookkeeping", "--substate", ""),
        ("--bookkeeping", "--base-branch", "main"),
        ("--bookkeeping", "--feature-branch", "feature"),
        ("--bookkeeping", "--deploy-target", "test"),
        ("--bookkeeping", "--pr-number", "0"),
        ("--bookkeeping", "--pr-url", "https://github.com/example/fixture/pull/1"),
        ("--bookkeeping", "--pr-state", "open"),
        ("--bookkeeping", "--pr-ci", "pending"),
        ("--bookkeeping", "--pr-task-link", "checklist.md"),
        ("--bookkeeping", "--repository-json", "{}"),
        ("--bookkeeping", "--pull-request-json", "{}"),
        ("--phase", "qa", "--repo", "fixture", "--pr-number", "0"),
        ("--phase", "qa", "--pull-request-json", "{malformed"),
        ("--phase", "qa", "--repository-json", json.dumps({"name": "fixture", "baseBranch": "main",
            "featureBranch": "feature", "deployTarget": None, "pullRequests": [
                {"number": True, "url": None, "state": "open", "ci": "pending", "taskLink": None}]})),
    ):
        before = snapshot()
        result = invoke(*flags, public=flags == ("--bookkeeping", "--phase", "qa"))
        assert result.returncode != 0, flags
        assert snapshot() == before, (flags, result.stderr)

    for invalid in ({"schemaVersion": 1}, {**record, "allowedActions": 42},
                    {**record, "scheduler": {**record["scheduler"], "runState": "pending"}},
                    {**record, "hitlGates": {"qaManualSmoke": "yes", "reviewPr": False}},
                    {**record, "currentLane": ["Intake"]}, {**record, "substate": ""},
                    {**record, "scheduler": {**record["scheduler"], "stopRequested": "yes"}},
                    {**record, "remoteCi": {"activeRequests": [{}], "runHistory": []}},
                    {**record, "schemaVersion": 2}, {**record, "schemaVersion": 3}):
        path.write_text(json.dumps(invalid))
        before = snapshot()
        result = invoke("--bookkeeping")
        assert result.returncode != 0, invalid
        assert snapshot() == before
    path.write_text("{malformed")
    before = snapshot()
    assert invoke("--bookkeeping").returncode != 0
    assert snapshot() == before
    path.unlink()
    before = snapshot()
    assert invoke("--bookkeeping").returncode != 0
    assert snapshot() == before
    path.write_text(json.dumps(record))
    other = workspace(tmp_path / "other workspace")
    before = snapshot()
    assert invoke("--bookkeeping", selected=other).returncode != 0
    assert snapshot() == before
    for status, lane, substate in (
        ("🟡 In progress", "Done", "Complete"), ("❌ Cancelled", "Done", "Complete"),
        ("✅ Done", "Done", "Running"), ("✅ Done", "Cancelled", "Cancelled"),
        ("✅ Done", "Review/PR", "Done evidence pending"), ("✅ Done", "QA", "Complete"),
        ("🟡 Not started", "Done", "Complete"), ("", "Done", "Complete"),
        ("✅ Done\n## Status: ✅ Done", "Done", "Complete"),
    ):
        (task / "checklist.md").write_text("## Status: " + status + "\n")
        path.write_text(json.dumps({**record, "currentLane": lane, "substate": substate}))
        before = snapshot()
        assert invoke("--bookkeeping").returncode != 0
        assert snapshot() == before
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    completed = {**record, "currentLane": "Done", "substate": "Complete",
                 "handoffEvidence": "Task completion accepted by tester; original failures retained.",
                 "transitions": [{"at": "2026-10-06T10:00:00Z", "fromLane": "Review/PR", "toLane": "Done",
                                  "reason": "finalize helper — task closed", "evidence": "tester accepted"}]}
    completed["hitlGates"] = {k: v for k, v in record["hitlGates"].items() if k != "customApproval"}
    for worker in (None, "running", "failed"):
        completed["scheduler"] = None if worker is None else {**record["scheduler"], "runState": worker}
        path.write_text(json.dumps(completed))
        before = snapshot()
        result = invoke("--bookkeeping", "--lane", "Done", "--substate", "Complete")
        assert result.returncode == 0, result.stderr
        saved = json.loads(path.read_text())
        assert {key for key in saved if saved[key] != completed[key]} == {
            "lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}
        assert saved["handoffEvidence"] == completed["handoffEvidence"] + "\nPacket inspected."
        assert saved["transitions"][:-1] == completed["transitions"]
        assert saved["transitions"][-1]["reason"] == "bookkeeping — Packet inspected."
        after = snapshot()
        assert {key for key in after if after[key] != before[key]} == {
            str(path.relative_to(ws)), "tmp/.pivan-maintenance/E9999-T0999-generation.json"}
    # The same task-directory writer lease as finalization; no .lock is created.
    import fcntl
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before = snapshot()
        busy = invoke("--bookkeeping", public=True)
        assert busy.returncode != 0 and "writer is busy" in busy.stderr
        assert snapshot() == before
    finally:
        os.close(fd)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    path.write_text(json.dumps(record))
    before = snapshot()
    result = invoke("--bookkeeping", "--timestamp", "2026-10-06 10:05")
    assert result.returncode == 0, result.stderr
    assert json.loads(path.read_text())["lastUpdated"] == "2026-10-06T10:05:00Z"
    assert json.loads(path.read_text())["scheduler"] == record["scheduler"]
    for name in ("checklist.md", "plan.md", "trace.md"):
        assert snapshot()[str((task / name).relative_to(ws))] == before[str((task / name).relative_to(ws))]
    assert invoke("--phase", "qa").returncode == 0
    saved = json.loads(path.read_text())
    assert (saved["currentLane"], saved["substate"], saved["scheduler"]["runState"]) == ("QA", "Running", "running")
    assert "deadline" not in saved["scheduler"]  # Normal execution retains existing inert-field cutover.
    path.write_text(json.dumps({**record, "scheduler": None, "currentLane": "Intake", "substate": "Ready"}))
    result = invoke("--lane", "Intake", "--substate", "Ready", "--run-state", "idle")
    assert result.returncode == 0, result.stderr
    assert json.loads(path.read_text())["scheduler"]["runState"] == "idle"
    result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                             "kanban-transition", "--help"], capture_output=True, text=True)
    assert result.returncode == 0
    assert "--bookkeeping" in result.stdout and "required" in result.stdout


def test_explicit_workspace_wins_over_environment(tmp_path: Path):
    explicit = workspace(tmp_path / "explicit")
    other = workspace(tmp_path / "other")
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(other)
    result = run("--workspace", str(explicit), "doctor", "--json", env=env)

    assert json.loads(result.stdout)["workspace"] == str(explicit)


# The copied layout is the stricter end-to-end boundary; source dispatch and
# source/copied checklist primitives already have separate focused coverage.
@pytest.mark.parametrize("copied_package", [True])
def test_dependency_index_round_trip_public_cli(tmp_path: Path, copied_package: bool):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")
    (ws / "README.md").write_text("# Tasks\n\n## Initiatives\n\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n")
    epic = ws / "epics" / "E0005-demo"
    epic.mkdir()
    (epic / "epic.md").write_text("# Demo\n\n**Status:** 🟡 Not started\n")
    (epic / "INDEX.md").write_text("# Demo\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n")
    refs = {"T1205": ["E0005/T1204"], "T1206": ["E0005/T1204", "E0005/T1205"], "T1207": ["E0005/T1206"]}
    inputs = {}
    for task_id, blockers in refs.items():
        task = epic / f"{task_id}-dependent"
        task.mkdir()
        checklist = task / "checklist.md"
        checklist.write_text(
            f"# Task {task_id}\n## Status: 🟡 Not started\n"
            + "".join(f"Blocked by: {ref} — prerequisite\n" for ref in blockers + blockers[:1])
            + "## Phases\n### Phase 1\n- [ ] Implement\n"
        )
        (task / "plan.md").write_text("# Plan\nNo input edits.\n")
        (task / "trace.md").write_text("# Trace\n")
        inputs.update({path: path.read_bytes() for path in task.iterdir()})

    def invoke(*args):
        return subprocess.run(
            [sys.executable, str(package / "cli.py"), "--workspace", str(ws), *args],
            cwd=tmp_path, capture_output=True, text=True, timeout=30,
        )

    def snapshot():
        return {path: path.read_bytes() for path in ws.rglob("*") if path.is_file()}

    for task_id in refs:
        result = invoke("sync-progress", epic.name, task_id)
        assert result.returncode == 0, result.stdout + result.stderr
    correct = (epic / "INDEX.md").read_text()
    for task_id, blockers in refs.items():
        assert f"| {task_id} | [dependent]({task_id}-dependent/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started — ⛔ {', '.join(blockers)} |" in correct
    stable = snapshot()
    result = invoke("index-audit")
    assert result.returncode == 0, result.stdout + result.stderr
    assert snapshot() == stable

    for suffix in ("", " — ⛔ E0005/T0999"):
        (epic / "INDEX.md").write_text(correct.replace(" — ⛔ E0005/T1204, E0005/T1205", suffix))
        before_audit = snapshot()
        result = invoke("index-audit", "--scope", str(epic / "T1206-dependent"))
        assert result.returncode == 1 and "STATUS_MISMATCH" in result.stdout
        assert snapshot() == before_audit
        assert invoke("index-audit", "--scope", str(epic / "T1205-dependent")).returncode == 0
        result = invoke("index-audit", "--repair", "--scope", str(epic))
        assert result.returncode == 0, result.stdout + result.stderr
        assert snapshot() == stable
        assert invoke("index-audit").returncode == 0
        assert invoke("index-audit", "--repair").returncode == 0
        for task_id in refs:
            assert invoke("sync-progress", epic.name, task_id).returncode == 0
        assert snapshot() == stable  # No repair/sync oscillation.
    assert {path: path.read_bytes() for path in inputs} == inputs

    # Admission refusal stays ahead of either writer, preserving all existing bytes.
    (epic / "T10000-invalid").mkdir()
    before_refusal = snapshot()
    for args in (("sync-progress", epic.name, "T1205"), ("index-audit", "--repair")):
        result = invoke(*args)
        assert result.returncode == 1 and "T10000" in result.stderr
        assert snapshot() == before_refusal


def help_catalog():
    # Read only static literals: the catalog must not need runtime imports or probes.
    values = {
        node.targets[0].id: ast.literal_eval(node.value)
        for node in ast.parse(CLI.read_text()).body
        if isinstance(node, ast.Assign)
        and isinstance(node.targets[0], ast.Name)
        and node.targets[0].id in {"COMMANDS", "HELP_GROUPS"}
    }
    return values["COMMANDS"], values["HELP_GROUPS"]


def test_help_metadata_covers_dispatch_catalog_once_with_purpose_summaries():
    commands, groups = help_catalog()
    labels = [label for label, _ in groups]
    assert len(labels) == len(set(labels))
    names = [name for _, entries in groups for name, _ in entries]
    assert len(names) == len(set(names)), "A command appears in multiple help rows"
    assert set(names) == set(commands), "Help and dispatch catalogs have drifted"
    for label, entries in groups:
        assert label.strip() and entries
        for name, summary in entries:
            assert summary == summary.strip() and 0 < len(summary) <= 90, name
            assert not re.search(r"(?:agent|ci|hygiene|bootstrap)/|\.(?:py|sh)\b", summary), name
            assert summary != name and summary != commands[name]


def test_cli_doc_manifest_lists_every_dispatched_command():
    commands, _ = help_catalog()
    doc = (PACKAGE.parents[1] / "docs" / "pivan-harness-cli.md").read_text()
    manifest = doc.split("## Operational file manifest\n", 1)[1].split("\n## ", 1)[0]
    rows = dict(re.findall(r"\| `runtime/([^`]+)`[^|]*\| `([a-z-]+)`\s*\|", manifest))
    assert {name: path for path, name in rows.items()} == commands


def test_task_ready_public_help_distinguishes_creator_handoff_from_verification(tmp_path):
    catalog = run("--help", cwd=tmp_path)
    assert catalog.returncode == 0
    summary = next(line for line in catalog.stdout.splitlines() if line.strip().startswith("task-ready "))
    assert "creator handoff" in summary.lower() and "--verify-only" in summary
    ws = workspace(tmp_path / "workspace")
    before = {p: p.read_bytes() for p in ws.rglob("*") if p.is_file()}
    help_result = run("--workspace", str(ws), "task-ready", "--help", cwd=tmp_path)
    assert help_result.returncode == 0 and not help_result.stderr
    text = " ".join(help_result.stdout.split()).lower()
    assert "default" in text and "creator" in text and "launch" in text
    assert "task-start" in text and "--verify-only workspace" in text
    assert "locked" in text and "read-only" in text
    assert "already-started" in text and "authorization" in text
    assert {p: p.read_bytes() for p in ws.rglob("*") if p.is_file()} == before


@pytest.mark.parametrize("copied_package", [False, True])
def test_top_level_help_needs_no_workspace_or_operational_helpers(tmp_path: Path, copied_package: bool):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
        # Catalog inspection must not depend on a runnable operational helper tree.
        shutil.rmtree(package / "runtime")
    outside = tmp_path / "not a workspace"
    outside.mkdir()
    env = dict(os.environ, PIVAN_WORKSPACE_ROOT=str(outside / "missing workspace"),
               PYTHONDONTWRITEBYTECODE="1")
    commands, groups = help_catalog()
    outputs = []
    for args in ([], ["-h"], ["--help"], ["help"]):
        result = subprocess.run(
            [sys.executable, str(package / "cli.py"), "--workspace", str(outside / "absent"), *args],
            cwd=outside, env=env, capture_output=True, text=True,
        )
        assert result.returncode == 0, result.stderr
        assert not result.stderr
        outputs.append(result.stdout)
    assert len(set(outputs)) == 1
    output = outputs[0]
    assert "Usage:" in output
    # Inspect the rendered structure without pinning the page's editorial prose.
    headings = re.findall(r"^([^ \n].*):$", output, re.MULTILINE)
    assert [label for label, _ in groups] == [h for h in headings if h in dict(groups)]
    rows = [re.split(r"\s{2,}", line.strip(), maxsplit=1)
            for line in output.splitlines() if re.match(r"^  [a-z][a-z-]*\s{2,}", line)]
    operational_rows = [(name, summary) for name, summary in rows if name in commands]
    assert operational_rows == [(name, summary) for _, entries in groups for name, summary in entries]
    assert {name for name, _ in rows} == set(commands) | {"doctor", "app", "run", "git-index-lock"}
    for builtin in ("help, -h, --help", "version, -V, --version", "doctor", "app", "run"):
        assert builtin in output
    assert "Machine-facing JSON" in output
    assert "Low-level compatibility" in output
    assert "pivan-harness <command> --help" in output
    assert "app --help" not in output
    assert not any(path in output for path in commands.values())

    unknown = subprocess.run(
        [sys.executable, str(package / "cli.py"), "not-a-command"],
        cwd=outside, env=env, capture_output=True, text=True,
    )
    assert unknown.returncode == 1
    assert unknown.stdout == ""
    assert "unknown command: not-a-command" in unknown.stderr
    # A typo gets a short pointer, not the whole catalog again.
    assert "pivan-harness --help" in unknown.stderr
    assert "Task and epic lifecycle:" not in unknown.stderr
    assert not list(outside.iterdir())
    # Built-in and catalog label columns line up.
    starts = {line.index(summary) for line in output.splitlines()
              for summary in ("Show this catalog", "Print the harness version", "Report harness, runtime")
              if summary in line}
    assert len(starts) == 1


def test_unknown_command_suggests_close_matches_without_catalog(tmp_path: Path):
    env = dict(os.environ, PIVAN_WORKSPACE_ROOT=str(tmp_path / "absent"))
    result = run("task-pr-merj", cwd=tmp_path, env=env)
    assert result.returncode == 1 and result.stdout == ""
    lines = result.stderr.splitlines()
    assert lines[0] == "pivan-harness: unknown command: task-pr-merj"
    assert lines[1].startswith("Did you mean: task-pr-merge")
    assert len(lines) == 3
    unrelated = run("zzzz", cwd=tmp_path, env=env)
    assert unrelated.returncode == 1 and "Did you mean" not in unrelated.stderr
    # The machine JSON interface is never offered as an operator typo fix.
    assert not re.search(r"Did you mean:.*\bapp\b", run("ap", cwd=tmp_path, env=env).stderr)


@pytest.mark.parametrize("target", ["help", "version", "doctor", "run", "app"])
def test_help_for_builtins_needs_no_workspace(tmp_path: Path, target: str):
    env = dict(os.environ, PIVAN_WORKSPACE_ROOT=str(tmp_path / "absent"))
    result = run("help", target, cwd=tmp_path, env=env)
    assert result.returncode == 0 and not result.stderr
    assert result.stdout.startswith("Usage: pivan-harness ")
    assert "Task and epic lifecycle:" not in result.stdout
    assert not list(tmp_path.iterdir())


def test_help_for_command_delegates_to_its_own_help(tmp_path: Path):
    ws = workspace(tmp_path / "work space")
    before = {p: p.read_bytes() for p in ws.rglob("*") if p.is_file()}
    for target in ("git-index-lock", "trace"):
        via_help = run("--workspace", str(ws), "help", target, cwd=tmp_path)
        direct = run("--workspace", str(ws), target, "--help", cwd=tmp_path)
        assert via_help.returncode == direct.returncode == 0, via_help.stderr
        assert via_help.stdout == direct.stdout and "usage:" in via_help.stdout
    unknown = run("--workspace", str(ws), "help", "trcae", cwd=tmp_path)
    assert unknown.returncode == 1 and "Did you mean: trace" in unknown.stderr
    assert {p: p.read_bytes() for p in ws.rglob("*") if p.is_file()} == before


@pytest.mark.parametrize("alias", ["-V", "--version", "version"])
def test_version_aliases_remain_available_outside_workspace(tmp_path: Path, alias: str):
    result = run(alias, cwd=tmp_path, env=dict(os.environ, PIVAN_WORKSPACE_ROOT=str(tmp_path / "absent")))
    assert result.returncode == 0, result.stderr
    assert result.stdout.startswith("pivan-harness ")
    assert not result.stderr


def test_copied_package_runs_without_source_checkout(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    (copied / "VERSION").write_text("9.9.9\n")
    ws = workspace(tmp_path / "workspace")
    result = subprocess.run(
        [sys.executable, str(copied / "cli.py"), "--workspace", str(ws), "--version"],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert result.returncode == 0
    assert result.stdout.strip() == "pivan-harness 9.9.9"


def test_copied_package_discovers_validation_only_kanban_command(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")

    validator = subprocess.run(
        [
            sys.executable,
            str(copied / "cli.py"),
            "--workspace",
            str(ws),
            "kanban-json-validate",
            str(ws),
        ],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    help_result = subprocess.run(
        [sys.executable, str(copied / "cli.py"), "--help"],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert validator.returncode == 0, validator.stderr
    assert "files: 0" in validator.stdout
    assert help_result.returncode == 0, help_result.stderr
    assert "kanban-json-validate" in help_result.stdout
    assert "task-source-setup" in help_result.stdout
    assert "kanban-json-migrate" not in help_result.stdout
    assert "migrate-task-ids" not in help_result.stdout
    assert not (copied / "runtime/agent/rh-migrate-task-ids.py").exists()
    assert not (copied / "runtime/agent/task_id_migration.py").exists()


@pytest.mark.parametrize("copied_package", [False, True])
def test_named_scoped_warning_summary_and_expansion(tmp_path: Path, copied_package: bool):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "selected workspace")
    task = ws / "epics/E9999-fixture/T0001-history"
    task.mkdir(parents=True)
    record = json.loads((PACKAGE.parents[1] / "src/__tests__/fixtures/task-run-legacy.json").read_text())
    record.update(currentLane="Coding", substate="Running", scheduler=None)
    (task / "kanban.json").write_text(json.dumps(record))
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    before = {p: p.read_bytes() for p in task.iterdir()}
    for flags, detailed in (([], True), (["--scope"], False),
                            (["--scope", "--show-out-of-scope-warnings"], True)):
        result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                                 "kanban-json-validate", str(ws), *flags], text=True, capture_output=True)
        assert result.returncode == 0, result.stdout + result.stderr
        assert "warnings: 1\n" in result.stdout
        assert ("incomplete completion tail: E9999/T0001" in result.stdout) == detailed
        assert ("out-of-scope warnings omitted: 1" in result.stdout) != detailed
        assert {p: p.read_bytes() for p in task.iterdir()} == before


@pytest.mark.parametrize("copied_package", [False, True])
@pytest.mark.parametrize("command", ["validate-harness", "validate-harness-core"])
def test_validator_help_source_and_copied_package_are_informational(tmp_path, copied_package, command):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
        # Poison operational aggregate dependencies, not the owning entry points.
        for name in ("rh-index-audit.py", "rh-kanban-json-validate.py"):
            (package / "runtime/agent" / name).write_text('raise AssertionError("validation called")\n')
    # Deliberately invalid validation content: successful help cannot be a validation pass.
    ws = workspace(tmp_path / "workspace with spaces")
    (ws / "epics/E9999-broken").mkdir()
    (ws / "epics/E9999-broken/.lock").write_text("retained lock\n")
    before = {p.relative_to(ws): p.read_bytes() for p in ws.rglob("*") if p.is_file()}
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", GITHUB_ACTIONS="true",
               GITHUB_REF="refs/heads/feature", CHANGED_EPICS="E9999-broken")
    for args in (["--help"], ["-h"], ["--repair-generated-progress", "--help"],
                 ["--help", "--repair-generated-progress"], ["--scope", "E9999-broken", "-h"],
                 ["-h", "--scope", "E9999-broken"]):
        result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws), command, *args],
                                cwd=tmp_path, env=env, capture_output=True, text=True)
        assert result.returncode == 0, result.stdout + result.stderr
        assert f"Usage: pivan-harness {command}" in result.stdout
        assert "--help" in result.stdout and "-h" in result.stdout
        assert "✅ harness valid" not in result.stdout.splitlines()
        assert not result.stderr
        assert {p.relative_to(ws): p.read_bytes() for p in ws.rglob("*") if p.is_file()} == before


def test_trace_help_is_discoverable_from_source_dispatcher(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")

    result = run("--workspace", str(ws), "trace", "--help")

    assert result.returncode == 0, result.stderr
    assert "append" in result.stdout
    assert "pivan-harness trace" in result.stdout


def test_create_epic_help_is_discoverable_from_source_dispatcher(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")

    result = run("--workspace", str(ws), "create-epic", "--help")

    assert result.returncode == 0, result.stderr
    assert "--goal-file" in result.stdout
    assert "--repo-catalog-file" in result.stdout
    assert "--json" in result.stdout


def test_copied_package_dispatches_trace_append_without_source_checkout(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")
    trace = ws / "epics" / "E0001-test" / "T0001-test" / "trace.md"
    trace.parent.mkdir(parents=True)
    trace.write_text("# Trace\n", encoding="utf-8")

    result = subprocess.run(
        [
            sys.executable,
            str(copied / "cli.py"),
            "--workspace",
            str(ws),
            "trace",
            "append",
            str(trace),
            "--bullet",
            "installed-style append",
        ],
        cwd=tmp_path,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert "- installed-style append\n" in trace.read_text(encoding="utf-8")


@pytest.mark.parametrize("copied_package", [False, True])
def test_trace_stdin_dispatch_is_literal_file_free_and_atomic(tmp_path: Path, copied_package: bool):
    package = PACKAGE
    if copied_package:
        package = tmp_path / "installed" / "pivan-harness"
        shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")
    trace = ws / "epics" / "E0001-test" / "T0001-test" / "trace.md"
    trace.parent.mkdir(parents=True)
    history = b"# Trace\nold unstructured bytes"
    trace.write_bytes(history)
    before = set(ws.rglob("*"))
    payload = "- `literal` $HOME $(touch must-not-exist) ' \" a | b — café\n\n- result\n"
    env = {**os.environ, "PYTHONIOENCODING": "ascii", "PYTHONUTF8": "0"}

    def invoke(body):
        return subprocess.run(
            [sys.executable, str(package / "cli.py"), "--workspace", str(ws),
             "trace", "append", str(trace), "--stdin"],
            cwd=ws, env=env, input=body, capture_output=True,
        )

    result = invoke(payload.encode("utf-8"))
    assert result.returncode == 0, result.stderr
    actual = trace.read_bytes()
    assert actual.startswith(history + b"\n\n### ")
    assert actual.endswith(("\n\n" + payload.replace("\n\n", "\n")).encode("utf-8"))
    assert set(ws.rglob("*")) == before
    for invalid in (b"- first valid\ninvalid later\n", b"- invalid \xff\n"):
        result = invoke(invalid)
        assert result.returncode == 1
        assert b"pivan-harness trace:" in result.stderr and b"Traceback" not in result.stderr
        assert trace.read_bytes() == actual
        assert set(ws.rglob("*")) == before


def test_generic_task_worktree_dispatch_uses_app_owned_root(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    home = tmp_path / "home with spaces"
    home.mkdir()
    env = os.environ.copy()
    env["HOME"] = str(home)
    env["PIVAN_WORKSPACE_ROOT"] = str(ws)
    env["PIVAN_REPOSITORIES_ROOT"] = str(home / "Library/Application Support/com.pivan.app/repositories")
    env["PIVAN_WORKTREE_ROOT"] = str(home / "Library/Application Support/com.pivan.app/worktrees")
    result = run(
        "--workspace",
        str(ws),
        "task-worktree",
        "--repo",
        "km-payment",
        "--task",
        "T0001-generic-create",
        "--harness-root",
        str(ws),
        "--repositories-root",
        str(home / "Library/Application Support/com.pivan.app/repositories"),
        "--root",
        str(home / "Library/Application Support/com.pivan.app/worktrees"),
        "--dry-run",
        env=env,
    )

    assert result.returncode == 0, result.stderr
    expected = home / "Library/Application Support/com.pivan.app/worktrees/km-payment/t0001-generic-create"
    assert str(expected) in result.stdout
    assert "repos/_worktrees" not in result.stdout
    assert "Would ensure Spotlight marker" in result.stdout


def test_dispatch_exports_selected_python_to_helpers(tmp_path: Path):
    # Never mutate PACKAGE: other workers copy it while exercising installed layouts.
    package = tmp_path / "disposable harness with spaces"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    helper = package / "runtime" / "agent" / "print-selected-python.py"
    helper.write_text(
        "import os\n"
        "import sys\n"
        "print(os.environ.get('PIVAN_HARNESS_PYTHON'))\n"
        "print(sys.executable)\n",
        encoding="utf-8",
    )
    ws = workspace(tmp_path / "workspace")
    result = subprocess.run(
        [sys.executable, str(package / "cli.py"), "--workspace", str(ws),
         "run", "agent/print-selected-python.py"],
        capture_output=True, text=True,
    )

    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == [sys.executable, sys.executable]
    assert not (PACKAGE / "runtime" / "agent" / helper.name).exists()


@pytest.mark.parametrize("layout", ["source", "installed"])
def test_shell_dispatch_pins_selected_python_under_hostile_path(tmp_path: Path, layout):
    # Disposable layouts avoid writing helpers into the checkout or installed app.
    package = tmp_path / layout / "harness package"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    if layout == "installed":
        (package / "VERSION").write_text("9.9.9\n")
    helper = package / "runtime/agent/selected-python.sh"
    helper.write_text('#!/bin/bash\nexec /bin/bash -c \'exec python3 -c "import json, os, sys; print(json.dumps([sys.executable, os.environ[\\\"PIVAN_HARNESS_PYTHON\\\"], sys.argv[1:]])); sys.exit(17)" "$@"\' nested "$@"\n')
    poison = tmp_path / "ambient bin"
    poison.mkdir()
    marker = poison / "called"
    (poison / "python3").write_text(f'#!/bin/sh\n: > "{marker}"\nexit 91\n')
    (poison / "python3").chmod(0o755)
    env = dict(os.environ, PATH=str(poison) + os.pathsep + os.environ.get("PATH", ""),
               VIRTUAL_ENV=str(poison), PIVAN_HARNESS_PYTHON="/ignored-caller-selection")
    ws = workspace(tmp_path / "workspace")
    args = ["space value", "quotes'\"", "", "$HOME; $(false)"]
    result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                             "run", "agent/selected-python.sh", *args],
                            env=env, capture_output=True, text=True, timeout=20)
    assert result.returncode == 17, result.stderr
    assert json.loads(result.stdout) == [sys.executable, sys.executable, args]
    assert not marker.exists()


def test_run_rejects_runtime_path_escape(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    result = run("--workspace", str(ws), "run", "../cli.py")

    assert result.returncode != 0
    assert "escapes package root" in result.stderr
