from __future__ import annotations

from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from agent.harness_kit import cli as invoke, executable, git, load_module, minimal_workspace as workspace

PACKAGE = Path(__file__).resolve().parents[1]
CLI = PACKAGE / "cli.py"
NAME = "pivan-harness"
LEGACY = PACKAGE.parents[1] / "src/__tests__/fixtures/task-run-legacy.json"


sys.path.insert(0, str(PACKAGE))
cli = load_module(CLI, "pivan_cli_under_test")
sys.path.remove(str(PACKAGE))
RETIRED = sorted(cli.RETIRED)
POINTERS = {
    "run": "named command", "calc-proposal-cost": "Proposed/cost-table", "script-tests": "development-testing.md",
    "scan-open-kanban": "validate-harness", "terminal-evidence": "trace and PR", "kanban-terminal-state": "task-finalize",
    "kanban-remote-ci": "task-pr registers", "task-merge": "task-pr-merge", "task-worktree": "task-source-setup",
    "validate-harness-core": "Run pivan-harness validate", "index-audit": "sync-progress <epic>",
    "task-successor": "task-finalize", "task-ready": "task-start <task>", "reserve-task-id": "create-task-stub",
}


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "cwd").mkdir()
    monkeypatch.chdir(tmp_path / "cwd")


def copy_package(root: Path, version: str | None = None) -> Path:
    package = root / "copied package"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    if version:
        (package / "VERSION").write_text(version + "\n")
    return package


def outcome(argv):
    out, err = io.StringIO(), io.StringIO()
    with redirect_stdout(out), redirect_stderr(err):
        try:
            code = cli.main(argv)
        except SystemExit as exit:
            code, _ = "exit", err.write(str(exit.code))
    return code, out.getvalue(), err.getvalue()


def refusal(call, *args):
    with pytest.raises(SystemExit) as exit:
        call(*args)
    return str(exit.value.code)


@pytest.mark.parametrize("argv, kind, command, rest", [
    ("", "usage", None, ""), ("-h x", "usage", None, ""), ("--help", "usage", None, ""), ("help", "usage", None, ""),
    ("-V", "version", None, ""), ("--version", "version", None, ""), ("version x", "version", None, ""),
    ("help git-index-lock", "builtin", "git-index-lock", "--help"),
    ("help trcae", "unknown", "trcae", ""), ("doctor --json", "builtin", "doctor", "--json"),
    ("task-content status", "builtin", "task-content", "status"), ("pr-smoke-assets x", "runtime", "smoke-evidence", "x"),
    ("run agent/x.py", "retired", "run", "agent/x.py"), ("artifact-backup --apply", "unknown", "artifact-backup", "--apply"),
    ("kanban-json-migrate", "unknown", "kanban-json-migrate", ""),
])
def test_route(argv, kind, command, rest):
    assert cli.route(argv.split()) == (kind, command, rest.split())


def test_every_catalog_entry_routes_to_its_kind(monkeypatch):
    for name in cli.COMMANDS:
        assert cli.route([name, "a"]) == ("runtime", name, ["a"])
        assert cli.route(["help", name]) == ("runtime", name, ["--help"])
    assert all(cli.route(["help", name])[0] == "builtin-help" for name in cli.BUILTIN_HELP)
    assert set(POINTERS) == set(cli.RETIRED)
    for name in [*RETIRED, "docs", "task-content"]:
        assert cli.route([name])[0] == ("builtin" if name == "task-content" else "retired")
        assert name in cli.NOT_SUGGESTED and cli.BUILTIN_HELP[name][1].startswith("Retired")
    for name in cli.RETIRED_UNLESS_DISPATCHED:
        monkeypatch.setitem(cli.COMMANDS, name, "agent/fixture.py")
        assert cli.retired_message(name) is None and cli.route([name]) == ("runtime", name, [])


@pytest.mark.parametrize("typed, first", [
    ("task-pr-merj", "task-pr-merge"), ("trcae", "trace"), ("docz", "doctor"), ("zzzz", None), ("ap", None), ("rnu", None),
])
def test_unknown_command_suggestions(typed, first):
    assert (cli.suggestions(typed) or [None])[0] == first
    assert not [name for name in cli.NOT_SUGGESTED if name in cli.suggestions(name)]


@pytest.mark.parametrize("command, args, policy", [
    ("models", [], "none"), ("models", ["--help"], "none"), ("trace", ["--help"], "help"),
    ("trace", ["append", "-h"], "required"), ("kanban-classification-values", ["-h"], "help"),
    ("kanban-classification-values", [], "optional-cwd"), ("checklist", ["verify"], "required"),
    *[(name, [], "optional") for name in sorted(cli.WORKSPACE_OPTIONAL)],
])
def test_workspace_policy(command, args, policy):
    assert cli.workspace_policy(command, args) == policy


IDS = ("workspace-ids", "")


@pytest.mark.parametrize("command, args, checks", [
    ("workspace-publish", ["epics/x"], None), ("bootstrap", ["/x"], None), ("task-start", ["/t"], [("path", "/t")]),
    ("validate-harness", ["--scope", "E0001-x"], [IDS, ("path", "--scope"), ("path", "E0001-x")]),
    ("create-task-stub", ["epics/E1", "--work-type", "../w", "--area", "E0002-a", "--title", "./t",
                          "--brief", "epics/E0001-test/T123-old is visible."],
     [IDS, ("path", "epics/E1"), ("path", "--work-type"), ("path", "--area"), ("path", "--title"), ("path", "./t"),
      ("path", "--brief")]),
    ("lock", ["--area", "../a"], [IDS, ("path", "--area"), ("path", "../a")]),
    ("sync-progress", ["E0005-demo", "1"], [IDS, ("path", "E0005-demo"), ("path", "1")]),
    ("checklist", ["--task-id", "T0001"], [IDS, ("path", "--task-id"), ("path", "T0001"), ("task-id", "T0001")]),
])
def test_argument_checks(command, args, checks):
    assert cli.argument_checks(command, args) == checks


@pytest.mark.parametrize("argv, expected", [
    ([], (None, [])), (["doctor"], (None, ["doctor"])), (["--workspace="], ("", [])),
    (["--workspace", "/w", "trace", "--workspace", "/x"], ("/w", ["trace", "--workspace", "/x"])),
    (["--workspace=/w", "--workspace", "/v", "doctor"], ("/v", ["doctor"])),
])
def test_parse_global(argv, expected):
    assert cli.parse_global(argv) == expected


def test_runtime_paths_and_interpreters():
    assert cli.runtime_path("agent/rh-trace.py") == cli.RUNTIME_ROOT.resolve() / "agent/rh-trace.py"
    assert "escapes package root" in refusal(cli.runtime_path, "../cli.py")
    assert "runtime command not found" in refusal(cli.runtime_path, "agent/missing.py")
    for name, prefix in (("x.py", [sys.executable]), ("x.sh", ["/bin/bash"]), ("x", [])):
        assert cli.command_argv(Path("/r", name), ["a b"]) == [*prefix, f"/r/{name}", "a b"]


@pytest.mark.parametrize("explicit, env, app, expected", [
    ("good", "other", "other", "good"), (None, "good", "other", "good"), (None, None, "good", "good"),
    (None, None, None, None), (None, "gone", "good", "invalid"), (None, None, "gone", "invalid"),
    ("gone", "good", None, "invalid"), *[(None, None, raw, None) for raw in ("{", "[]", '{"workspaceRoot": ""}', '{"workspaceRoot": 3}')],
])
def test_workspace_selection_never_uses_current_directory(tmp_path, monkeypatch, explicit, env, app, expected):
    roots = {name: workspace(tmp_path / f"{name} ws") for name in ("good", "other")}
    roots["gone"] = tmp_path / "gone"
    monkeypatch.chdir(roots["other"] / "epics")
    if env:
        monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(roots[env]))
    if app:
        (tmp_path / "home" / cli.APP_SELECTION).parent.mkdir(parents=True)
        raw = json.dumps({"workspaceRoot": str(roots[app])}) if app in roots else app
        (tmp_path / "home" / cli.APP_SELECTION).write_text(raw)
    selected = explicit and str(roots[explicit])
    if expected in roots:
        assert cli.resolve_workspace(selected) == cli.optional_workspace(selected) == roots[expected]
    else:
        unavailable = refusal(cli.resolve_workspace, selected) == f"{NAME}: {cli.WORKSPACE_UNAVAILABLE}"
        assert unavailable == (expected is None)
        assert refusal(cli.optional_workspace, selected) if explicit else cli.optional_workspace(None) is None


def builtin_help(name):
    synopsis, summary = cli.BUILTIN_HELP[name]
    return f"Usage: {NAME} {synopsis}\n\n{summary}\n"


MAIN = {
    "usage": ([], 0, cli.usage() + "\n", ""),
    "version": (["-V"], 0, f"{NAME} {cli.version()}\n", ""),
    "builtin-help": (["help", "doctor"], 0, builtin_help("doctor"), ""),
    "doctor-help": (["doctor", "-h"], 0, builtin_help("doctor"), ""),
    "git-record-help": (["git-record", "--help"], 0, cli.GIT_RECORD_HELP + "\n", ""),
    "unknown": (["not-a-command"], 1, "", cli.unknown_command("not-a-command") + "\n"),
    "unknown-help-target": (["help", "trcae"], 1, "", cli.unknown_command("trcae") + "\n"),
    "workspace-required": (["checklist", "verify", "x.md"], "exit", "", f"{NAME}: {cli.WORKSPACE_UNAVAILABLE}"),
    "doctor-arguments": (["doctor", "--verbose"], "exit", "", None),
    "git-record-arguments": (["git-record", "abc"], "exit", "", None),
    "missing-workspace-value": (["--workspace"], "exit", "", None),
    **{f"retired-{name}": ([name, "--help"], 1, "", cli.retired_message(name) + "\n") for name in RETIRED},
}


@pytest.mark.parametrize("row", MAIN)
def test_main_outcomes(row):
    argv, code, out, err = MAIN[row]
    actual = outcome(argv)
    assert actual[:2] == (code, out) and err in (None, actual[2])


@pytest.mark.parametrize("args, code, printed", [
    (["push", "/x"], 2, "err"), (["status", "relative/T0001-x"], 3, "out"),
    (["status", "{ws}/epics/E0001-x/../E0001-x/T0001-x"], 3, "out"), (["commit", "{ws}/epics/E0001-x/T0001-x"], 3, "out"),
])
def test_retired_task_content_branches(tmp_path, args, code, printed):
    ws = tmp_path.resolve()
    actual, out, err = outcome(["task-content", *[arg.format(ws=ws) for arg in args]])
    assert (actual, bool(out), bool(err)) == (code, printed == "out", printed == "err")
    if args[:1] == ["commit"]:
        assert f"Use {ws}/artifacts/E0001/T0001/ " in out


def healthy_report(**changes):
    return {"version": "1.2.3", "sourceMode": False, "packageRoot": "/pkg", "runtimeRoot": "/pkg/runtime",
            "runtimeAvailable": True, "taskIdProtocolAvailable": True, "workspace": "/ws", "workspaceValid": True,
            "python": "/py", "pythonVersion": "3.12.1", "pythonMinimum": "3.9", "pythonSupported": True,
            "gitTools": {"git": {"minimum": "2.55.0", "path": "/g", "version": "2.55.0", "origin": "managed"}},
            "gitOperationRecords": {"availability": "available"}, "workspaceLayout": layout(), **changes}


def layout(**changes):
    return {"toolsRoot": "present", "toolsIgnored": True, "legacyTools": [], "legacyToolsCount": 0, **changes}


DOCTOR = {
    "healthy": ({}, None),
    "no-records-yet": ({"gitOperationRecords": {"availability": "unavailable", "category": "storage-missing",
                                                "reason": "store-unavailable"}}, None),
    "runtime": ({"runtimeAvailable": False}, "runtime missing at /pkg/runtime: reinstall Pivan"),
    "python": ({"pythonSupported": False}, "Python 3.12.1 is below 3.9: reinstall Pivan"),
    "protocol": ({"taskIdProtocolAvailable": False}, "task identity protocol missing"),
    "workspace": ({"workspace": None, "workspaceValid": False, "gitOperationRecords": {
        "availability": "unavailable", "reason": "workspace-unavailable"}}, "no valid workspace found"),
    "tool": ({"gitTools": {"gh": {"error": "gh 2.10 is below 2.98.0"}}}, "gh: gh 2.10 is below"),
    "records": ({"gitOperationRecords": {"availability": "degraded", "reason": "recording-failed",
                                         "recovery": "Inspect store access."}},
                "degraded (recording-failed): Inspect store access."),
    "ignore-unknown": ({"workspaceLayout": layout(toolsIgnored=None)}, None),
    "invalid-workspace-skips-layout": ({"workspaceValid": False, "workspaceLayout": layout(toolsRoot="missing")},
                                       "no valid workspace found"),
    "tools-missing": ({"workspaceLayout": layout(toolsRoot="missing", toolsIgnored=None)},
                      ".tools/ is missing: run pivan-harness bootstrap"),
    "tools-unsafe": ({"workspaceLayout": layout(toolsRoot="unsafe")}, ".tools is a symlink or file"),
    "tools-unignored": ({"workspaceLayout": layout(toolsIgnored=False)}, "add /.tools/ to the workspace .gitignore"),
    "legacy-tools": ({"workspaceLayout": layout(legacyTools=["a", "b"], legacyToolsCount=3)},
                     "artifacts/tools/ still holds 3 entries (a, b, ...): move shared tools to .tools/"),
}


@pytest.mark.parametrize("case", DOCTOR)
def test_doctor_lists_actionable_problems_only(case):
    report = healthy_report(**DOCTOR[case][0])
    problems = cli.doctor_problems(report)
    lines = cli.format_doctor(report, problems).splitlines()
    assert lines[0] == f"{NAME} 1.2.3 (installed)" and "{" not in "\n".join(lines)
    assert all(len(line) <= 160 for line in lines if not line.startswith("  - "))
    assert len(problems) == (DOCTOR[case][1] is not None)
    assert lines[-1] == (f"  - {problems[0]}" if problems else "No problems found.") and ("Problems:" in lines) == bool(problems)


@pytest.mark.parametrize("case", ["missing", "ignored-with-legacy", "unignored", "symlink"])
def test_doctor_reports_workspace_layout_read_only(tmp_path, case):
    ws = workspace(tmp_path / "workspace", ".gitignore")
    git(ws, "init", "-q")
    (ws / ".gitignore").write_text("" if case == "unignored" else "/.tools/\n")
    if case in ("ignored-with-legacy", "unignored"):
        (ws / ".tools").mkdir()
    if case == "ignored-with-legacy":
        (ws / "artifacts/tools/docs-python").mkdir(parents=True)
        (ws / "artifacts/tools/notes.txt").write_text("x")
    if case == "symlink":
        (ws / ".tools").symlink_to(tmp_path)
    before = sorted(str(path.relative_to(ws)) for path in ws.rglob("*") if ".git" not in path.parts)
    layout = invoke(CLI, "--workspace", ws, "doctor", "--json").json["workspaceLayout"]
    expected = {"missing": ("missing", True, []), "ignored-with-legacy": ("present", True, ["docs-python", "notes.txt"]),
                "unignored": ("present", False, []), "symlink": ("unsafe", None, [])}[case]
    assert (layout["toolsRoot"], layout["toolsIgnored"], layout["legacyTools"]) == expected
    assert sorted(str(path.relative_to(ws)) for path in ws.rglob("*") if ".git" not in path.parts) == before


@pytest.mark.parametrize("case", ["create-ignored", "existing-unignored", "symlink"])
def test_bootstrap_creates_tools_root_without_editing_gitignore(tmp_path, case):
    ws = workspace(tmp_path / "workspace", ".gitignore")
    git(ws, "init", "-q")
    ignore = "" if case == "existing-unignored" else "/.tools/\n"
    (ws / ".gitignore").write_text(ignore)
    if case == "existing-unignored":
        (ws / ".tools").mkdir()
    if case == "symlink":
        (tmp_path / "outside").mkdir()
        (ws / ".tools").symlink_to(tmp_path / "outside")
    bin_dir = executable(tmp_path / "bin/pi", "echo pi 1\n").parent
    env = {**os.environ, "PATH": f"{bin_dir}{os.pathsep}{os.environ['PATH']}", "PIVAN_GUI_PATH": str(tmp_path / "gui"),
           "PIVAN_PROD_APP_PATH": str(tmp_path / "Pivan.app")}
    result = invoke(CLI, "--workspace", ws, "bootstrap", env=env)
    assert (ws / ".gitignore").read_text() == ignore
    if case == "symlink":
        assert result.returncode == 1
        assert (ws / ".tools").is_symlink() and not list((tmp_path / "outside").iterdir())
        return
    assert result.returncode == 0, result.stdout + result.stderr
    assert (ws / ".tools").is_dir() and not (ws / ".tools").is_symlink()
    ignored = git(ws, "check-ignore", ".tools/fixture", check=False)
    assert ignored.returncode == (0 if case == "create-ignored" else 1)


def test_doctor_without_workspace_reports_and_writes_nothing():
    code, out, _ = outcome(["doctor", "--json"])
    report = json.loads(out)
    assert (code, report["workspace"], report["workspaceValid"]) == (1, None, False)
    assert outcome(["doctor"])[0] == 1 and not list(Path.cwd().iterdir())


WORDING = {
    "unknown-command": (cli.unknown_command("task-pr-merj"),
                        f"{NAME}: unknown command: task-pr-merj", "Did you mean: task-pr-merge", f"Run '{NAME} --help'"),
    "workspace-unavailable": (None, "no Pivan workspace", "(PIVAN_WORKSPACE_ROOT)", "select a workspace in the Pivan app"),
    "invalid-explicit": (None, "--workspace is not a valid Pivan workspace (requires AGENTS.md, README.md and epics/)"),
    "invalid-session": (None, "PIVAN_WORKSPACE_ROOT is not a valid"),
    "invalid-app": (None, "app selection is not a valid"),
    "workspace-value": ((["--workspace"], 2), "--workspace requires a path"),
    "doctor-arguments": ((["doctor", "-v"], 2), "doctor accepts only --json", "help doctor"),
    "git-record-arguments": ((["git-record", "x"], 2), "32-hex operation ID", "help git-record"),
    "task-content-usage": ((["task-content"], 2), "use artifacts/<epic>/<task>/"),
    "task-content-alias": ((["task-content", "status", "x"], 1), "RESULT: refused; Use an absolute"),
    "task-content-retired": ((["task-content", "status", "/w/epics/E1/T1"], 1), "RESULT: retired;", "No files"),
    **{f"retired-{name}": (cli.retired_message(name), f"{name} is retired", pointer) for name, pointer in POINTERS.items()},
    **{f"doctor-{case}": (cli.doctor_problems(healthy_report(**changes))[0], text)
       for case, (changes, text) in DOCTOR.items() if text},
}


@pytest.mark.parametrize("row", WORDING)
def test_operator_wording(tmp_path, monkeypatch, row):
    text, *fragments = WORDING[row]
    if row == "invalid-session":
        monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(tmp_path))
    if row == "invalid-app":
        monkeypatch.setattr(cli, "app_selected_workspace", lambda: tmp_path)
    if text is None:
        text = refusal(cli.resolve_workspace, str(tmp_path) if row == "invalid-explicit" else None)
    elif isinstance(text, tuple):
        text = outcome(text[0])[text[1]]
    assert [fragment for fragment in fragments if fragment not in text] == []
    assert row != "workspace-unavailable" or "--workspace" not in text


def test_help_catalog_covers_dispatch_once_with_purpose_summaries():
    labels = [label for label, _ in cli.HELP_GROUPS]
    names = [name for _, entries in cli.HELP_GROUPS for name, _ in entries]
    assert len(labels) == len(set(labels)) and len(names) == len(set(names)) and set(names) == set(cli.COMMANDS)
    for label, entries in cli.HELP_GROUPS:
        assert label.strip() and entries
        for name, summary in entries:
            assert summary == summary.strip() and 0 < len(summary) <= 90, name
            assert not re.search(r"(?:agent|ci|hygiene|bootstrap)/|\.(?:py|sh)\b", summary), name
            assert summary not in (name, cli.COMMANDS[name])


def test_usage_lists_catalog_rows_and_builtins_without_paths():
    output = cli.usage()
    groups = dict(cli.HELP_GROUPS)
    assert [h for h in re.findall(r"^([^ \n].*):$", output, re.M) if h in groups] == list(groups)
    rows = [re.split(r"\s{2,}", line.strip(), maxsplit=1)
            for line in output.splitlines() if re.match(r"^  [a-z][a-z-]*\s{2,}", line)]
    assert [(n, s) for n, s in rows if n in cli.COMMANDS] == [row for entries in groups.values() for row in entries]
    assert {name for name, _ in rows} == set(cli.COMMANDS) | {"doctor", "app", "git-index-lock"}
    assert "help, -h, --help" in output and "version, -V, --version" in output and "<command> --help" in output
    assert "docs/pivan-harness-cli.md" in output and "docs/app-operations.md" in output
    assert not any(path in output for path in cli.COMMANDS.values()) and "\n  run " not in output


def test_cli_doc_lists_every_dispatched_command():
    docs = PACKAGE.parents[1] / "docs"
    manifest = (docs / "cli/runtime.md").read_text().split("## Operational file manifest\n", 1)[1].split("\n## ", 1)[0]
    commands = (docs / "pivan-harness-cli.md").read_text().split("## Commands\n", 1)[1].split("\n## ", 1)[0]
    rows = re.findall(r"\| `runtime/([^`]+)`[^|]*\| `([a-z-]+)`\s*\|", manifest)
    assert {name: path for path, name in rows} == cli.COMMANDS
    assert sorted(re.findall(r"^\| `([a-z-]+)`\s*\|", commands.split("**Built in**", 1)[0], re.M)) == sorted(cli.COMMANDS)


HELP_FLAGS = {"workspace-publish": "--observe --resume", "task-pr-merge": "--skip-main-sync --head",
              "task-reopen": "--reason --item --dry-run --json", "kanban-transition": "--bookkeeping",
              "task-base-sync": "--repo --branch --json --dry-run",
              "task-base-recover": "--branch --replacement --commit --inspect --json"}


def test_every_named_command_help_works_anywhere_and_names_the_public_command(tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    for name in sorted(cli.COMMANDS):
        result = invoke(CLI, name, "--help", cwd=outside, env=env)
        head = "\n".join(result.stdout.strip().splitlines()[:3])
        assert result.returncode == 0 and f"{NAME} {name}" in head, (name, result.stderr)
        assert not re.search(r"\brh-[a-z-]+\.(?:py|sh)\b|\b[a-z_]+\.py\b", head), (name, head)
        assert [flag for flag in HELP_FLAGS.get(name, "").split() if flag not in result.stdout] == [], name
    optional = ("task-ci-wait", "--repository", "a/b", "--base", "main", "--discover-setup", "--pr", "1")
    assert invoke(CLI, *optional, cwd=outside, env=env).returncode == 2
    assert not list(outside.iterdir()) and not (tmp_path / "home").exists()


@pytest.mark.parametrize("layout", ["source", "copied"])
def test_package_dispatch_and_strict_helper_arguments(tmp_path, layout):
    package = PACKAGE if layout == "source" else copy_package(tmp_path, "9.9.9")
    ws = workspace(tmp_path / "selected workspace")

    def run(*args, selected=ws):
        return invoke(package / "cli.py", "--workspace", selected, *args)
    assert run("--version").stdout == f"{NAME} {'9.9.9' if layout == 'copied' else cli.version()}\n"
    validated = run("kanban-json-validate", ws)
    assert (validated.returncode, "files: 0" in validated.stdout) == (0, True)
    sha = "a" * 40
    for args in ("workspace-publish", "workspace-publish --message ''", f"workspace-publish --observe {sha} --path f",
                 "workspace-publish --message ok --path f --force", f"task-pr-merge --repo . --pr 1 --head {sha}",
                 f"task-pr-merge --repo . --pr 1 --head {sha} --squash --admin"):
        assert run(*shlex.split(args)).returncode == 2, args
    assert not (ws / ".git").exists()
    if layout == "copied":
        shutil.rmtree(package / "runtime")
        for args in ([], ["--help"]):
            result = run(*args, selected=tmp_path / "absent")
            assert (result.returncode, result.stdout, result.stderr) == (0, cli.usage() + "\n", "")


@pytest.mark.parametrize("layout", ["source", "installed"])
def test_dispatch_pins_selected_python_under_hostile_path(tmp_path, layout):
    package = copy_package(tmp_path / layout, "9.9.9" if layout == "installed" else None)
    report = "import json, os, sys; print(json.dumps([sys.executable, os.environ[\"PIVAN_HARNESS_PYTHON\"], sys.argv[1:]]))"
    (package / "runtime/agent/p.py").write_text(report.replace("; ", "\n"))
    (package / "runtime/agent/p.sh").write_text(f"exec /bin/bash -c {shlex.quote('exec python3 -c ' + shlex.quote(report + '; sys.exit(17)') + ' \"$@\"')} - \"$@\"")
    (package / "cli.py").write_text((package / "cli.py").read_text().replace(
        "COMMANDS = {\n", "COMMANDS = {'fixture-python': 'agent/p.py', 'fixture-shell': 'agent/p.sh',\n", 1))
    poison = executable(tmp_path / "ambient bin/python3", f": > {shlex.quote(str(tmp_path / 'called'))}\nexit 91\n").parent
    env = dict(os.environ, PATH=f"{poison}{os.pathsep}{os.environ['PATH']}", VIRTUAL_ENV=str(poison),
               PIVAN_HARNESS_PYTHON="/ignored-caller-selection")
    ws = workspace(tmp_path / "workspace")
    args = ["space value", "quotes'\"", "", "$HOME; $(false)"]
    for command, code in (("fixture-python", 0), ("fixture-shell", 17)):
        result = invoke(package / "cli.py", "--workspace", ws, command, *args, env=env)
        assert (result.returncode, result.json) == (code, [sys.executable, sys.executable, args]), result.stderr
    assert not (tmp_path / "called").exists()


@pytest.mark.parametrize("copied", [False, True])
def test_trace_stdin_dispatch_is_literal_file_free_and_atomic(tmp_path, copied):
    package = copy_package(tmp_path) if copied else PACKAGE
    ws = workspace(tmp_path / "workspace", "epics/E0001-test/T0001-test/trace.md")
    trace, history = ws / "epics/E0001-test/T0001-test/trace.md", b"# Trace\nold unstructured bytes"
    trace.write_bytes(history)
    before = set(ws.rglob("*"))
    payload = "- `literal` $HOME $(touch must-not-exist) ' \" a | b — café\n\n- result\n"
    env = {**os.environ, "PYTHONIOENCODING": "ascii", "PYTHONUTF8": "0"}

    def append(body):
        return subprocess.run([sys.executable, package / "cli.py", "--workspace", ws, "trace", "append", trace, "--stdin"],
                              cwd=ws, env=env, input=body, capture_output=True)
    assert append(payload.encode()).returncode == 0
    actual = trace.read_bytes()
    assert actual.startswith(history + b"\n\n### ")
    assert actual.endswith(("\n\n" + payload.replace("\n\n", "\n")).encode())
    result = append(b"- invalid \xff\n")
    assert (result.returncode, b"Traceback" in result.stderr, trace.read_bytes()) == (1, False, actual)
    assert set(ws.rglob("*")) == before


@pytest.mark.parametrize("copied", [False, True])
def test_checklist_item_round_trip_and_task_id_refusal(tmp_path, copied):
    package = copy_package(tmp_path) if copied else PACKAGE
    ws = workspace(tmp_path / "workspace")
    checklist = ws / "epics/E0005-test/T0001-test/checklist.md"
    checklist.parent.mkdir(parents=True)
    checklist.write_text("# Task T0001 — Test\n## Status: 🟡 In progress\n**Epic:** E0005-test\n## Goal\nCLI test.\n"
                         "## Phases\n### Phase A\n- [ ] First\n- [ ] Second\n")
    checked = checklist.read_text().replace("- [ ] Second", "- [x] Second")

    def run(*args):
        return invoke(package / "cli.py", "--workspace", ws, "checklist", args[0], checklist, *args[1:])
    listed, changed = run("list"), run("check", "A/2")
    assert (listed.returncode, changed.returncode, checklist.read_text()) == (0, 0, checked)
    assert [line.split(maxsplit=1)[0] for line in listed.stdout.splitlines()] == ["A/1", "A/2"]
    for selectors, unsafe in ((("A/1", "A/3"), ""), (("A/1",), "T10000-unsafe")):
        (checklist.parent.parent / unsafe).mkdir(exist_ok=True)
        rejected = run("check", *selectors)
        assert (rejected.returncode, rejected.stdout, checklist.read_text()) == (1, "", checked)
        if unsafe:
            assert unsafe[:6] in rejected.stderr


def test_retired_and_removed_commands_have_no_effects(tmp_path):
    ws = workspace(tmp_path / "workspace", "artifacts/E0001/T0001/retained.bin", ".pivan/artifact-backup/rclone.conf",
                   "../home/Library/Application Support/com.pivan.app/artifact-backup.json")
    provider = executable(tmp_path / "bin/rclone", f": > {shlex.quote(str(tmp_path / 'provider-was-called'))}\n")
    env = {**os.environ, "PATH": f"{provider.parent}{os.pathsep}{os.environ['PATH']}"}
    before = {path: path.read_bytes() for path in tmp_path.rglob("*") if path.is_file()}
    for args in ("run agent/rh-artifact-backup.py", "artifact-backup --apply", "artifact-folder-backup --list-remotes",
                 "task-worktree --repo x --branch x", "reserve-task-id epics/E9999-x slug"):
        result = invoke(CLI, "--workspace", ws, *args.split(), cwd=ws, env=env)
        assert (result.returncode, result.stdout) == (1, ""), args
    assert {path: path.read_bytes() for path in tmp_path.rglob("*") if path.is_file()} == before


def test_doctor_json_reports_explicit_workspace_and_runtime(tmp_path):
    ws = workspace(tmp_path / "explicit")
    result = invoke(CLI, "--workspace", ws, "doctor", "--json", env=dict(os.environ, PIVAN_WORKSPACE_ROOT=str(tmp_path)))
    report = result.json
    assert result.returncode == (1 if cli.doctor_problems(report) else 0), result.stderr
    assert (report["workspace"], report["python"], report["pythonMinimum"]) == (str(ws), sys.executable, "3.9")
    assert report["runtimeAvailable"] and report["pythonSupported"] and report["version"] != "unknown"


def test_moved_command_families_dispatch_publicly(tmp_path):
    ws = workspace(tmp_path / "workspace", "epics/E0007-demo/T0001-one/checklist.md")
    task = ws / "epics/E0007-demo/T0001-one"
    record = {**json.loads(LEGACY.read_text()), "currentLane": "Intake", "substate": "Ready", "scheduler": None}
    (task / "kanban.json").write_text(json.dumps(record))
    noted = invoke(CLI, "--workspace", ws, "kanban-transition", task, "--bookkeeping", "--next-action", "Ready.",
                   "--evidence", "Seen.")
    assert noted.returncode == 0 and json.loads((task / "kanban.json").read_text())["handoffNextAction"] == "Ready."
    (ws / "epics/E0007-other").mkdir()
    before = {path: path.read_bytes() for path in ws.rglob("*") if path.is_file()}
    synced = invoke(CLI, "--workspace", ws, "sync-progress", "E0007", "1")
    assert (synced.returncode, synced.stdout) == (1, "")
    assert {path: path.read_bytes() for path in ws.rglob("*") if path.is_file()} == before


def test_task_pr_resolves_repo_and_body_file_against_invoker_directory(tmp_path):
    ws = workspace(tmp_path / "workspace")
    primary, worktree = tmp_path / "primary checkout", tmp_path / "worktree"
    primary.mkdir()
    for args in ("init -q -b main", "-c user.name=t -c user.email=t@e.invalid commit -q --allow-empty -m x",
                 "worktree add -q -b task/t2003-feature ../worktree main"):
        git(primary, *args.split())
    (worktree / "pr body.md").write_text("## Pivan task\n")

    def task_pr(cwd, *args):
        return invoke(CLI, "--workspace", ws, "task-pr", "--repo", ".", "--title", "T2003 — helper", *args,
                      "--dry-run", cwd=cwd)
    result = task_pr(worktree, "--body-file", "pr body.md")
    assert result.returncode == 0, result.stderr
    command, = [line for line in result.stdout.splitlines() if ": gh pr create " in line]
    location, argv = command.split(": gh pr create ", 1)
    assert Path(shlex.split(location)[-1]) == worktree.resolve()
    assert shlex.split(argv) == ["--base", "main", "--head", "task/t2003-feature", "--title",
                                "T2003 — helper", "--body-file", str((worktree / "pr body.md").resolve())]
    refused = task_pr(primary, "--body", "b")
    assert refused.returncode == 1 and f"(repository: {os.path.realpath(primary)}, branch: main)" in refused.stderr
