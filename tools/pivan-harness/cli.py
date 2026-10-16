#!/usr/bin/env python3
"""Installed dispatcher for Pivan-owned harness tooling."""

from __future__ import annotations

from contextlib import nullcontext
import json
import os
import subprocess
import sys
from pathlib import Path

# Source and installed package both carry this narrow execution policy.
import managed_tools
from runtime_context import execution_environment

CLI_NAME = "pivan-harness"
PYTHON_MINIMUM = (3, 9)
RUNTIME_ROOT = Path(__file__).resolve().parent / "runtime"
PACKAGE_ROOT = Path(__file__).resolve().parent

COMMANDS = {
    "artifact-backup": "agent/rh-artifact-backup.py",
    "artifact-folder-backup": "agent/rh-artifact-folder-backup.py",
    "calc-proposal-cost": "agent/rh-calc-proposal-cost.py",
    "checklist": "agent/rh-checklist.py",
    "create-epic": "agent/rh-create-epic.py",
    "create-task-stub": "agent/rh-create-task-stub.py",
    "task-ready": "agent/rh-task-ready.py",
    "task-start": "agent/rh-task-start.py",
    "task-merge": "agent/rh-task-merge.py",
    "task-successor": "agent/rh-task-successor.py",
    "index-audit": "agent/rh-index-audit.py",
    "kanban-json-validate": "agent/rh-kanban-json-validate.py",
    "kanban-transition": "agent/kanban_transition.py",
    "kanban-pr-disposition": "agent/kanban_pr_disposition.py",
    "pr-smoke-assets": "agent/rh-pr-smoke-assets.py",
    "kanban-remote-ci": "agent/rh-kanban-remote-ci.py",
    "kanban-terminal-state": "agent/rh-kanban-terminal-state.py",
    "terminal-evidence": "agent/rh-terminal-evidence.py",
    "lock": "agent/rh-lock.py",
    "pi-session-friction-scan": "agent/rh-pi-session-friction-scan.py",
    "plan-checklist-lint": "agent/rh-plan-checklist-lint.py",
    "reserve-task-id": "agent/rh-reserve-task-id.py",
    "sync-progress": "agent/rh-sync-progress.py",
    "task-content": "agent/rh-task-content.py",
    "task-finalize": "agent/rh-task-finalize.py",
    "task-pr": "agent/rh-task-pr.sh",
    "task-pr-merge": "agent/rh-task-pr-merge.py",
    "task-source-setup": "agent/rh-task-source-setup.py",
    "task-scratch": "agent/rh-task-scratch.py",
    "task-retention": "agent/rh-task-retention.py",
    "task-worktree": "agent/rh-task-worktree.sh",
    "trace": "agent/rh-trace.py",
    "validate-harness-core": "agent/rh-validate-harness.py",
    "bootstrap": "bootstrap/bootstrap-pivan-machine.sh",
    "script-tests": "ci/run-script-tests.sh",
    "scan-open-kanban": "ci/scan-open-kanban.sh",
    "validate-harness": "ci/validate-harness.sh",
    "dev-process-audit": "hygiene/rh-dev-process-audit.py",
    "worktree-audit": "hygiene/rh-worktree-audit.py",
}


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


def find_workspace(start: Path) -> Path | None:
    candidate = start.expanduser().resolve()
    if candidate.is_file():
        candidate = candidate.parent
    for path in (candidate, *candidate.parents):
        if is_workspace(path):
            return path
    return None


def resolve_workspace(explicit: str | None) -> Path:
    candidates = [explicit, os.environ.get("PIVAN_WORKSPACE_ROOT")]
    for raw in candidates:
        if raw:
            resolved = find_workspace(Path(raw))
            if resolved:
                return resolved
            if raw == explicit:
                raise SystemExit(f"{CLI_NAME}: --workspace does not identify a valid Pivan workspace: {raw}")
    resolved = find_workspace(Path.cwd())
    if resolved:
        return resolved
    raise SystemExit(
        f"{CLI_NAME}: could not discover a workspace; pass --workspace <path> "
        "(requires AGENTS.md, README.md, and epics/)"
    )


def usage() -> str:
    commands = "\n".join(f"  {name:26} {path}" for name, path in sorted(COMMANDS.items()))
    return f"""Usage:
  {CLI_NAME} [--workspace PATH] <command> [args...]
  {CLI_NAME} [--workspace PATH] run <runtime-relative-path> [args...]
  {CLI_NAME} [--workspace PATH] doctor [--json]
  {CLI_NAME} docs list|show <name>|path <name>
  {CLI_NAME} --version

Commands:
{commands}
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


def diagnostics(workspace: Path | None) -> dict[str, object]:
    tools = {}
    for tool in managed_tools.MINIMUMS:
        try:
            tools[tool] = managed_tools.select(tool)
        except managed_tools.ToolUnavailable as error:
            tools[tool] = {"error": str(error)}
    return {
        "gitTools": tools,
        "cli": CLI_NAME,
        "version": version(),
        "packageRoot": str(PACKAGE_ROOT),
        "runtimeRoot": str(RUNTIME_ROOT),
        "runtimeAvailable": RUNTIME_ROOT.is_dir(),
        "taskIdDigits": 4,
        "taskIdProtocolAvailable": (RUNTIME_ROOT / "task-identity-protocol.json").is_file(),
        "workspace": str(workspace) if workspace else None,
        "workspaceValid": bool(workspace and is_workspace(workspace)),
        "python": sys.executable,
        "pythonVersion": python_version(),
        "pythonMinimum": ".".join(str(part) for part in PYTHON_MINIMUM),
        "pythonSupported": sys.version_info >= PYTHON_MINIMUM,
        "sourceMode": any((parent / ".git").exists() for parent in PACKAGE_ROOT.parents),
    }


def main(argv: list[str] | None = None) -> int:
    raw = list(sys.argv[1:] if argv is None else argv)
    explicit_workspace, args = parse_global(raw)
    if not args or args[0] in {"-h", "--help", "help"}:
        print(usage())
        return 0
    if args[0] in {"-V", "--version", "version"}:
        print(f"{CLI_NAME} {version()}")
        return 0

    command = args.pop(0)
    if command == "docs":
        import reference_docs
        return reference_docs.main(args)
    if command == "app":
        # A separate public adapter, not a route through COMMANDS or `run`.
        import app_interface
        return app_interface.main(args, version())
    if command == "doctor":
        workspace = None
        try:
            workspace = resolve_workspace(explicit_workspace)
        except SystemExit:
            if explicit_workspace:
                raise
        report = diagnostics(workspace)
        if args == ["--json"]:
            print(json.dumps(report, indent=2, sort_keys=True))
        elif args:
            raise SystemExit(f"{CLI_NAME}: doctor accepts only --json")
        else:
            for key, value in report.items():
                print(f"{key}: {value}")
        return 0 if report["runtimeAvailable"] else 1

    if command == "run":
        if not args:
            raise SystemExit(f"{CLI_NAME}: run requires a runtime-relative path")
        relative = args.pop(0)
    else:
        relative = COMMANDS.get(command, "")
        if not relative:
            raise SystemExit(f"{CLI_NAME}: unknown command: {command}\n\n{usage()}")

    workspace = resolve_workspace(explicit_workspace)
    path = runtime_path(relative)
    # Task operations must not silently process a subset of an unmigrated workspace.
    # Identity-independent diagnostics remain available for incompatible workspaces.
    identity_independent = {
        "agent/rh-calc-proposal-cost.py",
        "agent/rh-pi-session-friction-scan.py",
        "agent/rh-task-worktree.sh",
    }
    identity_sensitive = relative.startswith("agent/") or relative in {
        "ci/validate-harness.sh", "ci/scan-open-kanban.sh",
    }
    if identity_sensitive and relative not in identity_independent:
        sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
        from task_ids import require_task_id, validate_task_path_argument, validate_workspace_ids
        try:
            # Targeted launch/inspection validates its consumed target, not generated
            # INDEX or unrelated packets. Other workspace mutations stay strict.
            if relative not in {"agent/rh-task-ready.py", "agent/rh-task-start.py"}:
                validate_workspace_ids(workspace)
            for index, value in enumerate(args):
                validate_task_path_argument(value, workspace)
                if index and args[index - 1] == "--task-id":
                    require_task_id(value)
        except ValueError as exc:
            print(f"{CLI_NAME}: {exc}", file=sys.stderr)
            return 1
    sys.path.insert(0, str(RUNTIME_ROOT / "agent"))
    from task_resource_fence import admission
    # Retention owns its exclusive lease internally; all other packaged command
    # lifetimes participate, including nested source setup/worktree subprocesses.
    # Directory-inode admission is itself read-only, including help/probes.
    lease = nullcontext() if relative == "agent/rh-task-retention.py" else admission(workspace)
    with lease, execution_environment(workspace, version()) as env:
        completed = subprocess.run(command_argv(path, args), cwd=workspace, env=env, check=False)
        return completed.returncode


if __name__ == "__main__":
    raise SystemExit(main())
