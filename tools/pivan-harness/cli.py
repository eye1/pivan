#!/usr/bin/env python3

from __future__ import annotations

from contextlib import nullcontext
import difflib
import json
import os
import stat
import subprocess
import sys
from pathlib import Path

import managed_tools
from runtime_context import execution_environment

CLI_NAME = "pivan-harness"
PYTHON_MINIMUM = (3, 9)
RUNTIME_ROOT = Path(__file__).resolve().parent / "runtime"
PACKAGE_ROOT = Path(__file__).resolve().parent

COMMANDS = {
    "checklist": "agent/rh-checklist.py",
    "repo-catalog": "agent/rh-repo-catalog.py",
    "create-epic": "agent/rh-create-epic.py",
    "create-task-stub": "agent/rh-create-task-stub.py",
    "task-start": "agent/rh-task-start.py",
    "task-create-session": "agent/rh-task-create-session.py",
    "task-subscribe": "agent/rh-task-subscriptions.py",
    "task-unsubscribe": "agent/rh-task-subscriptions.py",
    "task-subscriptions": "agent/rh-task-subscriptions.py",
    "task-message": "agent/rh-task-subscriptions.py",
    "notify": "agent/rh-notify.py",
    "session-epic": "agent/rh-session-epic.py",
    "task-session-close": "agent/rh-task-session-close.py",
    "task-create-name": "agent/rh-task-create-name.py",
    "duty": "agent/rh-duty.py",
    "models": "agent/rh-models.py",
    "kanban-json-validate": "agent/rh-kanban-json-validate.py",
    "kanban-classification-values": "agent/rh-kanban-classification-values.py",
    "kanban-transition": "agent/kanban_transition.py",
    "kanban-pr-disposition": "agent/kanban_pr_disposition.py",
    "kanban-pr-record": "agent/kanban_pr_record.py",
    "smoke-evidence": "agent/rh-pr-smoke-assets.py",
    "lock": "agent/rh-lock.py",
    "pi-session-friction-scan": "agent/rh-pi-session-friction-scan.py",
    "plan-checklist-lint": "agent/rh-plan-checklist-lint.py",
    "task-creation-check": "agent/rh-task-creation-check.py",
    "sync-progress": "agent/rh-sync-progress.py",
    "workspace-publish": "agent/rh-workspace-publish.py",
    "task-finalize": "agent/rh-task-finalize.py",
    "task-reopen": "agent/rh-task-reopen.py",
    "task-pr": "agent/rh-task-pr.sh",
    "task-pr-merge": "agent/rh-task-pr-merge.py",
    "task-ci-wait": "agent/rh-task-ci-wait.py",
    "task-source-setup": "agent/rh-task-source-setup.py",
    "task-base-sync": "agent/rh-task-base-sync.py",
    "task-base-recover": "agent/rh-task-base-recover.py",
    "task-scratch": "agent/rh-task-scratch.py",
    "window-capture": "agent/rh-window-capture.py",
    "task-retention": "agent/rh-task-retention.py",
    "storage-report": "agent/rh-storage-report.py",
    "storage-remove": "agent/rh-storage-remove.py",
    "trace": "agent/rh-trace.py",
    "bootstrap": "bootstrap/bootstrap-pivan-machine.sh",
    "validate-harness": "ci/validate-harness.sh",
    "dev-process-audit": "hygiene/rh-dev-process-audit.py",
    "worktree-audit": "rh-worktree-audit.py",
}

HELP_GROUPS = (
    ("Task and epic lifecycle", (
        ("create-epic", "Create and publish a canonical epic."),
        ("create-task-stub", "Create and publish a minimal task packet."),
        ("lock", "Acquire or refresh a task lock."),
        ("task-start", "Request an authorized Start, Resume, review or chain action."),
        ("task-create-session", "Request a background guided Create session from the live GUI."),
        ("task-subscribe", "Watch a task for session idle events."),
        ("task-unsubscribe", "Stop watching a task from this conversation."),
        ("task-subscriptions", "List the calling conversation’s watched tasks."),
        ("task-message", "Send a scoped coordinator decision to one live task session."),
        ("notify", "Ask for the operator’s attention with a macOS notification."),
        ("session-epic", "Attach this epic assistant session to its epic."),
        ("task-session-close", "Close one created or watched helper tab as coordinator."),
        ("task-create-name", "Set the temporary slug for the current guided Create tab."),
        ("duty", "List a duty session’s open work, or close it."),
        ("models", "List the live GUI model catalog as JSON (read-only)."),
        ("task-finalize", "Persist attributed task completion and reconcile its close tail."),
        ("task-reopen", "Reopen a Done task with follow-up work without starting a worker."),
    )),
    ("Task state and validation", (
        ("checklist", "Inspect, verify or complete selected task checkboxes."),
        ("repo-catalog", "Verify versioned JSON repository catalogs (read-only)."),
        ("trace", "Append a canonical entry to an existing task trace."),
        ("sync-progress", "Verify a task checklist and sync summaries, or use legacy selectors."),
        ("plan-checklist-lint", "Check one task for duplicated plan/checklist action steps."),
        ("task-creation-check", "Check one new task packet, including relative links; read-only."),
        ("validate-harness", "Run workspace harness consistency checks and audits."),
        ("workspace-publish", "Commit and push approved exact files in the primary workspace to main; observe/resume."),
    )),
    ("Source and PR delivery", (
        ("task-source-setup", "Create the task's source worktree and record it in Kanban (one-step setup)."),
        ("task-base-sync", "Sync a clean task worktree with its saved origin base."),
        ("task-base-recover", "Inspect a retained workspace recovery attempt (read-only)."),
        ("task-pr", "Open a PR with a task reference, inspect PRs or register task-linked CI."),
        ("task-pr-merge", "Merge a specific checked PR and safely reconcile the primary checkout."),
        ("task-ci-wait", "Observe exact-current-head required CI within a bounded foreground wait."),
        ("kanban-pr-disposition", "Record descriptive PR delivery intent without executing it."),
        ("kanban-pr-record", "Record or correct one task PR's URL, state and CI without changing task execution state."),
        ("smoke-evidence", "Record an inspected local smoke screenshot as task evidence (no upload)."),
    )),
    ("Kanban state and diagnostics", (
        ("kanban-transition", "Update saved Kanban lane/state and handoff metadata."),
        ("kanban-json-validate", "Check a new task's Kanban configuration (--creation-ready); read-only."),
        ("kanban-classification-values", "List an epic's task classification suggestions (read-only)."),
    )),
    ("Artifacts and resources", (
        ("task-scratch", "Resolve scratch (path), import screenshots, or report its hygiene."),
        ("window-capture", "Save a picture of one named window of another app to task evidence."),
        ("task-retention", "Show which closed tasks' resources the scheduler will clean up (read-only)."),
        ("storage-report", "Report storage cleanup candidates and kept items per category (read-only)."),
        ("storage-remove", "Remove exact named storage-report candidates after fresh checks."),
    )),
    ("Setup, testing and hygiene", (
        ("bootstrap", "Bootstrap or check a Pivan workstation."),
        ("dev-process-audit", "Report local dev-server processes and why each is kept or stale (read-only)."),
        ("worktree-audit", "Report task worktrees and why each is kept or removable (read-only)."),
        ("pi-session-friction-scan", "Scan bounded Pi-session and task-friction evidence."),
    )),
)

BUILTIN_HELP = {
    "help": ("help [<command>]", "Show the command catalog, or one command's help."),
    "version": ("--version", "Print the harness version (aliases: version, -V)."),
    "doctor": ("doctor [--json]",
               "Report harness, Python, workspace, workspace layout (.tools/), git/gh and git-recording\n"
               "readiness. Read-only: it never creates or moves anything.\n"
               "Lists problems with a suggested fix and exits 1 when any are found; --json prints\n"
               "the full machine-readable report with the same exit status."),
    "run": ("run", "Retired: use the named command (see pivan-harness --help)."),
    "reserve-task-id": ("reserve-task-id", "Retired: use create-task-stub, which reserves the ID and publishes the task."),
    "task-ready": ("task-ready", "Retired: use task-start (creator handoff); the app checks readiness via its JSON interface."),
    "task-successor": ("task-successor", "Retired: successor registration is automatic; finish with task-finalize."),
    "index-audit": ("index-audit", "Retired: run validate-harness [--scope <epic>] or sync-progress for one task."),
    "validate-harness-core": ("validate-harness-core", "Retired: run validate-harness, which includes the core checks."),
    "task-worktree": ("task-worktree", "Retired: use task-source-setup (add --repo pivan-workspace --repo-path <workspace> for workspace changes)."),
    "task-merge": ("task-merge", "Retired: unattended merging is gone; historical merge controls are inert. Use task-pr-merge."),
    "kanban-remote-ci": ("kanban-remote-ci", "Retired: CI registration is automatic via task-pr and task-finalize."),
    "kanban-terminal-state": ("kanban-terminal-state", "Retired: close with task-finalize; it performs its own checks."),
    "terminal-evidence": ("terminal-evidence", "Retired: optional terminal evidence reports are gone; record evidence in trace/PR."),
    "scan-open-kanban": ("scan-open-kanban", "Retired: the Kanban board shows open-task state."),
    "task-content": ("task-content", "Retired: retained task attachments live in artifacts/<epic>/<task>/."),
    "script-tests": ("script-tests", "Retired: run pytest from a source checkout (see docs/development-testing.md)."),
    "calc-proposal-cost": ("calc-proposal-cost", "Retired with the Proposed/cost-table workflow."),
    "app": ("app", "Machine-facing JSON interface; see docs/app-operations.md in the source repository."),
    "docs": ("docs", "Retired: reference schemas now live in the bundled task skill directory."),
}
ALIASES = {"pr-smoke-assets": "smoke-evidence"}
NOT_SUGGESTED = {"app", "docs", "run", "reserve-task-id", "task-ready", "task-successor", "index-audit",
                 "validate-harness-core", "task-worktree", "task-merge", "kanban-remote-ci",
                 "kanban-terminal-state", "terminal-evidence", "scan-open-kanban",
                 "task-content", "script-tests", "calc-proposal-cost"}
WORKSPACE_OPTIONAL = frozenset({"bootstrap", "task-ci-wait", "task-create-session", "task-create-name"})
BUILTINS_WITH_HELP = ("git-record", "git-index-lock")


GIT_RECORD_HELP = f"""Usage: {CLI_NAME} git-record [--pretty] <32-hex-operation-id>

Show one recorded managed Git operation from the selected workspace's store.
Operation IDs appear in Pivan's Git failure messages ("Operation references").
A record is diagnostic evidence of what was observed, not proof of cause or that
Git had no other effect. Exit 0 when available; exit 1 with a reason and recovery
hint when missing, expired or unreadable. JSON is indented on a terminal or with
--pretty, and one compact line otherwise. Run doctor for overall store health."""


def retired_docs() -> str:
    skills = os.environ.get("PIVAN_BUILTIN_SKILLS_ROOT")
    location = (str(Path(skills) / "task") if skills
                else "the directory of the advertised task/SKILL.md")
    return (
        f"{CLI_NAME}: docs is retired; nothing was read or changed.\n"
        f"Read checklist-schema.md, kanban-json-schema.md or kanban.schema.json directly in {location}.\n"
        "workspace-hygiene.md is retired; see worktree-audit --help and dev-process-audit --help."
    )


def retired_task_content(args: list[str], explicit_workspace: str | None) -> int:
    if len(args) != 2 or args[0] not in {"status", "commit"}:
        print(f"{CLI_NAME}: task-content is retired; use artifacts/<epic>/<task>/ for retained task files.",
              file=sys.stderr)
        return 2
    task = Path(args[1])
    if not task.is_absolute() or task.resolve() != task:
        print("RESULT: refused; Use an absolute canonical task directory, without symlink/traversal aliases.")
        return 3
    workspace = optional_workspace(explicit_workspace) or task.parents[2]
    destination = workspace / "artifacts" / task.parent.name[:5] / task.name[:5]
    print(f"RESULT: retired; task-content no longer inspects or commits attachments. "
          f"Use {destination}/ for retained task inputs and outputs.")
    print("No files were copied or changed; no Git or network action occurred. Legacy content remains readable. "
          "Artifacts are local-only and are not protected by Git sync.")
    return 3


def suggestions(command: str) -> list[str]:
    known = [name for name in (*COMMANDS, *BUILTINS_WITH_HELP, *BUILTIN_HELP) if name not in NOT_SUGGESTED]
    return difflib.get_close_matches(command, known, n=3, cutoff=0.6)


def unknown_command(command: str) -> str:
    matches = suggestions(command)
    lines = [f"{CLI_NAME}: unknown command: {command}"]
    if matches:
        lines.append(f"Did you mean: {', '.join(matches)}?")
    lines.append(f"Run '{CLI_NAME} --help' for the command catalog.")
    return "\n".join(lines)


def version() -> str:
    version_file = PACKAGE_ROOT / "VERSION"
    if version_file.is_file():
        value = version_file.read_text(encoding="utf-8").strip()
        if value:
            return value
    for parent in PACKAGE_ROOT.parents:
        package_json = parent / "package.json"
        if package_json.is_file():
            try:
                return str(json.loads(package_json.read_text(encoding="utf-8"))["version"])
            except (OSError, KeyError, TypeError, ValueError):
                pass
    return "unknown"


def is_workspace(path: Path) -> bool:
    return (
        path.is_dir()
        and (path / "AGENTS.md").is_file()
        and (path / "README.md").is_file()
        and (path / "epics").is_dir()
    )

APP_SELECTION = Path("Library/Application Support/com.pivan.app/workspace.json")
WORKSPACE_UNAVAILABLE = (
    "no Pivan workspace: run from a Pivan session (PIVAN_WORKSPACE_ROOT) "
    "or select a workspace in the Pivan app"
)


def app_selected_workspace() -> Path | None:
    home = os.environ.get("HOME")
    if not home:
        return None
    try:
        value = json.loads((Path(home) / APP_SELECTION).read_text(encoding="utf-8"))["workspaceRoot"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if not isinstance(value, str) or not value.strip():
        return None
    return Path(value.strip()).expanduser()


def resolve_workspace(explicit: str | None) -> Path:
    sources = (
        ("--workspace", explicit),
        ("PIVAN_WORKSPACE_ROOT", os.environ.get("PIVAN_WORKSPACE_ROOT")),
        ("app selection", app_selected_workspace()),
    )
    for label, raw in sources:
        if raw:
            path = Path(raw).expanduser().resolve()
            if not is_workspace(path):
                raise SystemExit(f"{CLI_NAME}: {label} is not a valid Pivan workspace "
                                 f"(requires AGENTS.md, README.md and epics/): {raw}")
            return path
    raise SystemExit(f"{CLI_NAME}: {WORKSPACE_UNAVAILABLE}")


def optional_workspace(explicit: str | None) -> Path | None:
    try:
        return resolve_workspace(explicit)
    except SystemExit:
        if explicit:
            raise
        return None


def usage() -> str:
    width = max(len(name) for _, entries in HELP_GROUPS for name, _ in entries)
    commands = "\n\n".join(
        f"{group}:\n" + "\n".join(f"  {name:{width}}  {summary}" for name, summary in entries)
        for group, entries in HELP_GROUPS
    )
    return f"""Usage:
  {CLI_NAME} <command> [args...]
  {CLI_NAME} help <command>
  {CLI_NAME} --version

Built-in entry points:
  help, -h, --help           Show this catalog (also with no arguments); help <command> shows one command.
  version, -V, --version     Print the harness version.
  doctor                     Report harness, runtime and workspace readiness.
  git-record <operation-id>  Read one canonical managed Git operation snapshot.
  git-index-lock             Inspect or explicitly confirm exact-target lock recovery.

{commands}

Machine interface:
  app                        Machine-facing JSON interface; not an ordinary command-help entry.

For named operational commands, use: {CLI_NAME} <command> --help
Workspace: PIVAN_WORKSPACE_ROOT in a Pivan session, otherwise the app selection.
Source guides: docs/pivan-harness-cli.md; app JSON: docs/app-operations.md.
"""


def parse_global(argv: list[str]) -> tuple[str | None, list[str]]:
    workspace = None
    remaining: list[str] = []
    index = 0
    while index < len(argv):
        value = argv[index]
        if value == "--workspace":
            if index + 1 >= len(argv):
                raise SystemExit(f"{CLI_NAME}: --workspace requires a path")
            workspace = argv[index + 1]
            index += 2
            continue
        if value.startswith("--workspace="):
            workspace = value.split("=", 1)[1]
            index += 1
            continue
        remaining.extend(argv[index:])
        break
    return workspace, remaining


def runtime_path(relative: str) -> Path:
    candidate = (RUNTIME_ROOT / relative).resolve()
    try:
        candidate.relative_to(RUNTIME_ROOT.resolve())
    except ValueError as exc:
        raise SystemExit(f"{CLI_NAME}: runtime path escapes package root: {relative}") from exc
    if not candidate.is_file():
        raise SystemExit(f"{CLI_NAME}: runtime command not found: {relative}")
    return candidate


def command_argv(path: Path, args: list[str]) -> list[str]:
    if path.suffix == ".py":
        return [sys.executable, str(path), *args]
    if path.suffix == ".sh":
        return ["/bin/bash", str(path), *args]
    return [str(path), *args]


def python_version() -> str:
    return ".".join(str(part) for part in sys.version_info[:3])


TOOLS_DIR = ".tools"
LEGACY_TOOLS = Path("artifacts/tools")
LEGACY_TOOLS_LIMIT = 20
LAYOUT_DOC = "docs/workspace-artifacts.md (Shared local resources)"


def tools_ignored(workspace: Path, git_tool: dict) -> bool | None:
    if "path" not in git_tool:
        return None
    env = dict(os.environ, GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0")
    try:
        result = subprocess.run([git_tool["path"], "-C", str(workspace), "check-ignore", "-q", TOOLS_DIR + "/"],
                                env=env, capture_output=True, timeout=10, check=False)
    except (OSError, subprocess.SubprocessError):
        return None
    return {0: True, 1: False}.get(result.returncode)


def workspace_layout(workspace: Path, git_tool: dict) -> dict[str, object]:
    try:
        mode = os.lstat(workspace / TOOLS_DIR).st_mode
        root = "present" if stat.S_ISDIR(mode) else "unsafe"
    except FileNotFoundError:
        root = "missing"
    except OSError:
        root = "unknown"
    legacy = []
    try:
        if stat.S_ISDIR(os.lstat(workspace / LEGACY_TOOLS).st_mode):
            with os.scandir(workspace / LEGACY_TOOLS) as entries:
                legacy = sorted(entry.name for entry in entries)
    except OSError:
        pass
    return {"toolsRoot": root, "toolsIgnored": tools_ignored(workspace, git_tool),
            "legacyTools": legacy[:LEGACY_TOOLS_LIMIT], "legacyToolsCount": len(legacy)}


def diagnostics(workspace: Path | None) -> dict[str, object]:
    tools = {}
    for tool in managed_tools.MINIMUMS:
        try:
            tools[tool] = managed_tools.select(tool)
        except managed_tools.ToolUnavailable as error:
            tools[tool] = {"error": str(error)}
    valid = bool(workspace and is_workspace(workspace))
    return {
        "workspaceLayout": workspace_layout(workspace, tools.get("git", {})) if valid else None,
        "gitTools": tools,
        "gitOperationRecords": managed_tools.recording_health(dict(os.environ, PIVAN_WORKSPACE_ROOT=str(workspace))) if workspace else {"availability": "unavailable", "reason": "workspace-unavailable"},
        "cli": CLI_NAME,
        "version": version(),
        "packageRoot": str(PACKAGE_ROOT),
        "runtimeRoot": str(RUNTIME_ROOT),
        "runtimeAvailable": RUNTIME_ROOT.is_dir(),
        "taskIdDigits": 4,
        "taskIdProtocolAvailable": (RUNTIME_ROOT / "task-identity-protocol.json").is_file(),
        "workspace": str(workspace) if workspace else None,
        "workspaceValid": valid,
        "python": sys.executable,
        "pythonVersion": python_version(),
        "pythonMinimum": ".".join(str(part) for part in PYTHON_MINIMUM),
        "pythonSupported": sys.version_info >= PYTHON_MINIMUM,
        "sourceMode": any((parent / ".git").exists() for parent in PACKAGE_ROOT.parents),
    }


def doctor_problems(report: dict[str, object]) -> list[str]:
    problems = []
    if not report["runtimeAvailable"]:
        problems.append(f"runtime missing at {report['runtimeRoot']}: reinstall Pivan")
    if not report["pythonSupported"]:
        problems.append(f"Python {report['pythonVersion']} is below {report['pythonMinimum']}: reinstall Pivan")
    if not report["taskIdProtocolAvailable"]:
        problems.append("task identity protocol missing from runtime: reinstall Pivan")
    if not report["workspaceValid"]:
        problems.append("no valid workspace found: run from a Pivan session or select a workspace in the Pivan app")
    for name, tool in report["gitTools"].items():
        if "error" in tool:
            problems.append(f"{name}: {tool['error']}")
    records = report["gitOperationRecords"]
    benign = records.get("availability") == "available" or records.get("category") == "storage-missing"
    if report["workspaceValid"] and not benign:
        problems.append(f"git operation records {records.get('availability')} ({records.get('reason')}): {records.get('recovery', '')}".rstrip(": "))
    layout = report.get("workspaceLayout") if report["workspaceValid"] else None
    if layout:
        problems.extend(layout_problems(layout))
    return problems


def layout_problems(layout: dict[str, object]) -> list[str]:
    problems = []
    if layout["toolsRoot"] == "missing":
        problems.append(f".tools/ is missing: run {CLI_NAME} bootstrap to create it")
    elif layout["toolsRoot"] == "unsafe":
        problems.append(f".tools is a symlink or file, not a directory: replace it by hand; see {LAYOUT_DOC}")
    if layout["toolsIgnored"] is False:
        problems.append(f".tools/ is not Git-ignored: add /.tools/ to the workspace .gitignore; see {LAYOUT_DOC}")
    if layout["legacyToolsCount"]:
        names = ", ".join(layout["legacyTools"]) + (", ..." if layout["legacyToolsCount"] > len(layout["legacyTools"]) else "")
        problems.append(f"artifacts/tools/ still holds {entry_count(layout['legacyToolsCount'])} ({names}): "
                        f"move shared tools to .tools/; see {LAYOUT_DOC}")
    return problems


def entry_count(count: int) -> str:
    return f"{count} entry" if count == 1 else f"{count} entries"


def format_layout(layout: dict[str, object] | None) -> str:
    if not layout:
        return "not checked"
    ignored = {True: "ignored", False: "not ignored", None: "ignore unknown"}[layout["toolsIgnored"]]
    count = layout["legacyToolsCount"]
    legacy = f"{entry_count(count)} left in artifacts/tools" if count else "no legacy artifacts/tools"
    return f".tools/ {layout['toolsRoot']}, {ignored}; {legacy}"


def format_doctor(report: dict[str, object], problems: list[str]) -> str:
    mode = "source" if report["sourceMode"] else "installed"
    workspace = report["workspace"] or "not found"
    if report["workspace"]:
        workspace += " (valid)" if report["workspaceValid"] else " (invalid)"
    lines = [
        f"{CLI_NAME} {report['version']} ({mode})",
        f"  package:   {report['packageRoot']}",
        f"  python:    {report['pythonVersion']} {report['python']} (minimum {report['pythonMinimum']})",
        f"  workspace: {workspace}",
    ]
    for name, tool in report["gitTools"].items():
        if "error" in tool:
            lines.append(f"  {name + ':':10} unavailable")
        else:
            lines.append(f"  {name + ':':10} {tool['version']} {tool['origin']} {tool['path']} (minimum {tool['minimum']})")
    records = report["gitOperationRecords"]
    state = records.get("availability", "unknown")
    if records.get("category") == "storage-missing":
        state = "no records yet"
    elif state != "available" and records.get("reason"):
        state += f" ({records['reason']})"
    lines.append(f"  git operation records: {state}")
    if report["workspaceValid"]:
        lines.append(f"  layout:    {format_layout(report.get('workspaceLayout'))}")
    lines.append("Problems:" if problems else "No problems found.")
    lines.extend(f"  - {problem}" for problem in problems)
    return "\n".join(lines)


RETIRED = {
    "run": f"{CLI_NAME}: run is retired; nothing was executed. Use the named command (see: {CLI_NAME} --help).",
    "calc-proposal-cost": f"{CLI_NAME}: calc-proposal-cost is retired with the Proposed/cost-table workflow; "
                          "nothing was computed.",
    "script-tests": f"{CLI_NAME}: script-tests is retired; nothing was run. Run pytest from a Pivan source checkout "
                    "(see docs/development-testing.md).",
    "scan-open-kanban": f"{CLI_NAME}: scan-open-kanban is retired; nothing was scanned. The Kanban board shows "
                        f"open-task state; use {CLI_NAME} validate-harness for consistency checks.",
    "terminal-evidence": f"{CLI_NAME}: terminal-evidence is retired; nothing was recorded. Record validation and smoke "
                         "evidence in the task trace and PR; existing report files are inert history.",
    "kanban-terminal-state": f"{CLI_NAME}: kanban-terminal-state is retired; nothing was inspected. Close with "
                             f"{CLI_NAME} task-finalize, which performs its own lifecycle checks.",
    "kanban-remote-ci": f"{CLI_NAME}: kanban-remote-ci is retired; nothing was registered. CI registration is automatic: "
                        f"{CLI_NAME} task-pr registers the PR (rerun it for a PR made without it) and task-finalize "
                        "registers the base branch.",
    "task-merge": f"{CLI_NAME}: task-merge is retired; nothing was inspected or changed. Unattended merging is gone and "
                  f"historical merge controls are inert; merge with {CLI_NAME} task-pr-merge.",
    "task-worktree": f"{CLI_NAME}: task-worktree is retired; nothing was created. Use {CLI_NAME} task-source-setup <task> "
                     "(for workspace changes: --repo pivan-workspace --repo-path <absolute workspace>).",
    "validate-harness-core": f"{CLI_NAME}: validate-harness-core is retired; nothing was checked. Run {CLI_NAME} "
                             "validate-harness, which includes the core checks.",
    "index-audit": f"{CLI_NAME}: index-audit is retired; nothing was checked. Use {CLI_NAME} validate-harness "
                   f"[--scope <epic>] (add --repair-generated-progress to repair) or "
                   f"{CLI_NAME} sync-progress <epic> <task> for one task.",
    "task-successor": f"{CLI_NAME}: task-successor is retired; nothing was registered. Successor registration "
                      f"is automatic; finish the task with {CLI_NAME} task-finalize.",
    "task-ready": f"{CLI_NAME}: task-ready is retired; nothing was started or checked. Creators use "
                  f"{CLI_NAME} task-start <task>; already-started workers never reauthorize themselves.",
    "reserve-task-id": f"{CLI_NAME}: reserve-task-id is retired; nothing was reserved. Use "
                       f"{CLI_NAME} create-task-stub, which reserves the ID and publishes the task.",
}
RETIRED_UNLESS_DISPATCHED = frozenset({"kanban-terminal-state", "kanban-remote-ci"})
BUILTIN_COMMANDS = frozenset({"app", "git-index-lock", "git-record", "doctor", "task-content"})
IDENTITY_INDEPENDENT = frozenset({"agent/rh-pi-session-friction-scan.py", "agent/rh-workspace-publish.py"})
UNLEASED = frozenset({"agent/rh-task-retention.py"})


def retired_message(command: str) -> str | None:
    if command == "docs":
        return retired_docs()
    if command in RETIRED_UNLESS_DISPATCHED and command in COMMANDS:
        return None
    return RETIRED.get(command)


def route(args: list[str]) -> tuple[str, str | None, list[str]]:
    if args[:1] == ["help"] and len(args) > 1:
        target = args[1]
        if target in BUILTIN_HELP:
            return "builtin-help", target, []
        if target not in COMMANDS and target not in BUILTINS_WITH_HELP:
            return "unknown", target, []
        args = [target, "--help"]
    if not args or args[0] in {"-h", "--help", "help"}:
        return "usage", None, []
    if args[0] in {"-V", "--version", "version"}:
        return "version", None, []
    command, rest = args[0], args[1:]
    if command in BUILTIN_COMMANDS:
        return "builtin", command, rest
    if retired_message(command) is not None:
        return "retired", command, rest
    command = ALIASES.get(command, command)
    return ("runtime" if COMMANDS.get(command) else "unknown"), command, rest


def workspace_policy(command: str, args: list[str]) -> str:
    if command == "models":
        return "none"
    if args in (["--help"], ["-h"]):
        return "help"
    if command in {"kanban-classification-values", "notify"}:
        return "optional-cwd"
    if command in WORKSPACE_OPTIONAL:
        return "optional"
    return "required"


def argument_checks(command: str, args: list[str]) -> list[tuple[str, str]] | None:
    relative = COMMANDS[command]
    identity_sensitive = relative.startswith("agent/") or relative in {"ci/validate-harness.sh"}
    if not identity_sensitive or relative in IDENTITY_INDEPENDENT:
        return None
    checks = [("workspace-ids", "")] if relative != "agent/rh-task-start.py" else []
    for index, value in enumerate(args):
        previous = args[index - 1] if index else None
        if command == "create-task-stub" and previous in ("--work-type", "--area", "--brief"):
            continue
        if command == "window-capture" and previous in ("--app", "--title"):
            continue
        checks.append(("path", value))
        if previous == "--task-id":
            checks.append(("task-id", value))
    return checks


def builtin(command: str, args: list[str], explicit_workspace: str | None) -> int:
    if command == "app":
        import app_interface
        return app_interface.main(args, version())
    if command == "git-index-lock":
        import git_index_lock
        return git_index_lock.main(args, dict(os.environ))
    if command == "task-content":
        return retired_task_content(args, explicit_workspace)
    if command == "git-record":
        if args in (["--help"], ["-h"]):
            print(GIT_RECORD_HELP)
            return 0
        pretty = "--pretty" in args
        args = [arg for arg in args if arg != "--pretty"]
        if len(args) != 1 or not managed_tools.OPERATION_ID.fullmatch(args[0]):
            raise SystemExit(f"{CLI_NAME}: git-record requires one 32-hex operation ID (see: {CLI_NAME} help git-record)")
        workspace = resolve_workspace(explicit_workspace)
        result = managed_tools.read_operation(args[0], dict(os.environ, PIVAN_WORKSPACE_ROOT=str(workspace)))
        indent = 2 if pretty or sys.stdout.isatty() else None
        print(json.dumps(result, sort_keys=True, indent=indent))
        return 0 if result["availability"] == "available" else 1
    if args in (["--help"], ["-h"]):
        synopsis, summary = BUILTIN_HELP["doctor"]
        print(f"Usage: {CLI_NAME} {synopsis}\n\n{summary}")
        return 0
    workspace = optional_workspace(explicit_workspace)
    if args not in ([], ["--json"]):
        raise SystemExit(f"{CLI_NAME}: doctor accepts only --json (see: {CLI_NAME} help doctor)")
    report = diagnostics(workspace)
    problems = doctor_problems(report)
    if args == ["--json"]:
        print(json.dumps(report, indent=2, sort_keys=True))
    else:
        print(format_doctor(report, problems))
    return 1 if problems else 0


def main(argv: list[str] | None = None) -> int:
    raw = list(sys.argv[1:] if argv is None else argv)
    explicit_workspace, args = parse_global(raw)
    kind, command, args = route(args)
    if kind == "builtin-help":
        synopsis, summary = BUILTIN_HELP[command]
        print(f"Usage: {CLI_NAME} {synopsis}\n\n{summary}")
        return 0
    if kind == "usage":
        print(usage())
        return 0
    if kind == "version":
        print(f"{CLI_NAME} {version()}")
        return 0
    if kind == "unknown":
        print(unknown_command(command), file=sys.stderr)
        return 1
    if kind == "retired":
        print(retired_message(command), file=sys.stderr)
        return 1
    if kind == "builtin":
        return builtin(command, args, explicit_workspace)

    relative = COMMANDS[command]
    path = runtime_path(relative)
    policy = workspace_policy(command, args)
    if relative == "agent/rh-task-subscriptions.py":
        args = [command, *args]
    if policy == "none":
        with execution_environment(None, version()) as env:
            return subprocess.run(command_argv(path, args), env=env, check=False).returncode
    if policy == "help":
        workspace = optional_workspace(explicit_workspace)
        with execution_environment(workspace, version()) as env:
            return subprocess.run(command_argv(path, args), env=env, check=False).returncode
    invoker = Path.cwd()
    if policy == "optional-cwd":
        workspace = optional_workspace(explicit_workspace)
        with execution_environment(workspace, version()) as env:
            env["PIVAN_INVOKER_CWD"] = str(invoker)
            return subprocess.run(command_argv(path, args), cwd=workspace, env=env, check=False).returncode
    if policy == "optional":
        workspace = optional_workspace(explicit_workspace)
        if workspace is None:
            with execution_environment(None, version()) as env:
                return subprocess.run(command_argv(path, args), env=env, check=False).returncode
    else:
        workspace = resolve_workspace(explicit_workspace)
    checks = argument_checks(command, args)
    if checks is not None:
        sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
        from task_ids import require_task_id, validate_task_path_argument, validate_workspace_ids
        try:
            for check, value in checks:
                if check == "workspace-ids":
                    validate_workspace_ids(workspace)
                elif check == "path":
                    validate_task_path_argument(value, workspace, invoker)
                else:
                    require_task_id(value)
        except ValueError as exc:
            print(f"{CLI_NAME}: {exc}", file=sys.stderr)
            return 1
    sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
    from task_resource_fence import admission
    lease = nullcontext() if relative in UNLEASED else admission(workspace)
    with lease, execution_environment(workspace, version()) as env:
        env["PIVAN_INVOKER_CWD"] = str(invoker)
        completed = subprocess.run(command_argv(path, args), cwd=workspace, env=env, check=False)
        return completed.returncode


if __name__ == "__main__":
    raise SystemExit(main())
