#!/usr/bin/env python3
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import re
import stat
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from kanban_schema import SCHEMA_VERSION as SCHEMA_VERSION, VALIDATION_PROFILES as VALIDATION_PROFILES
from kanban_schema import CURRENT_LANES as CURRENT_LANES, SCHEDULER_STATES as SCHEDULER_STATES
from kanban_schema import ValidationError as ValidationError, display_lane
from kanban_schema_runtime import checklist_status as checklist_status, lifecycle_profile as lifecycle_profile
from kanban_schema_runtime import validate as validate
import kanban_terminal_verification
from task_scratch import WORKSPACE_SCRATCH_DIR

@dataclass
class Result:
    path: Path
    warnings: tuple[str, ...]


def is_scratch_kanban_path(path: Path) -> bool:
    if path.name != "kanban.json":
        return False
    parts = path.parts
    for index, part in enumerate(parts):
        if (part == WORKSPACE_SCRATCH_DIR and len(parts) > index + 3
                and re.fullmatch(r"E[0-9]{4}", parts[index + 1])
                and re.fullmatch(r"T(?!0000)[0-9]{4}", parts[index + 2])):
            return True
        if part not in {"tmp", "smoke-workspace"}:
            continue
        if any(re.fullmatch(r"T(?!0000)[0-9]{4}(?:-.+)?", ancestor) for ancestor in parts[:index]):
            return True
    return False


def paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [] if is_scratch_kanban_path(root) else [root]
    pattern = "epics/*/T*/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(path for path in root.glob(pattern) if not is_scratch_kanban_path(path))


def ignored_scratch_paths_for(root: Path) -> list[Path]:
    if root.is_file():
        return [root] if is_scratch_kanban_path(root) else []
    pattern = "epics/**/kanban.json" if (root / "epics").is_dir() else "**/kanban.json"
    return sorted(path for path in root.glob(pattern) if is_scratch_kanban_path(path))


_terminal_state_module: Any | None = None


def terminal_state_module() -> Any:
    global _terminal_state_module
    if _terminal_state_module is not None:
        return _terminal_state_module
    own_root = Path(__file__).resolve().parents[1]
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", own_root))
    module_path = runtime_root / "agent" / "kanban_terminal_verification.py"
    if module_path.resolve() == Path(kanban_terminal_verification.__file__).resolve():
        _terminal_state_module = kanban_terminal_verification
        return _terminal_state_module
    spec = importlib.util.spec_from_file_location("rh_kanban_terminal_state_for_lock_validation", module_path)
    if spec is None or spec.loader is None:
        raise ValidationError(f"could not load terminal verifier at {module_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    _terminal_state_module = module
    return module


def task_dir_for_kanban(path: Path) -> Path | None:
    if path.name != "kanban.json":
        return None
    task_dir = path.parent
    if not re.match(r"^T(?!0000)[0-9]{4}-", task_dir.name):
        return None
    if not re.match(r"^E\d{4}-", task_dir.parent.name):
        return None
    if task_dir.parent.parent.name != "epics":
        return None
    return task_dir


def task_label(task_dir: Path) -> str:
    task_id = task_dir.name.split("-", 1)[0]
    epic = task_dir.parent.name.split("-", 1)[0]
    return f"{epic}/{task_id}"


def _path_is_relative_to(path: Path, base: Path) -> bool:
    try:
        path.relative_to(base)
    except ValueError:
        return False
    return True


def scope_roots_for_values(root: Path, scope_values: list[str]) -> list[Path]:
    scope_roots: list[Path] = []
    for value in scope_values:
        if not value:
            continue
        candidate = Path(value)
        if not candidate.is_absolute():
            if re.match(r"^E\d{4}-", value):
                candidate = root / "epics" / value
            else:
                candidate = root / value
        if candidate.name in {"kanban.json", "checklist.md", ".lock"}:
            candidate = candidate.parent
        scope_roots.append(candidate.resolve(strict=False))
    return scope_roots


def task_in_scope(task_dir: Path, scope_roots: list[Path] | None) -> bool:
    if scope_roots is None:
        return True
    task_path = task_dir.resolve(strict=False)
    return any(_path_is_relative_to(task_path, scope_root) for scope_root in scope_roots)


def lock_details(lock_path: Path) -> tuple[str, str]:
    try:
        raw = json.loads(lock_path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        raise ValidationError(f"malformed task lock at {lock_path}: {exc}") from exc
    if not isinstance(raw, dict):
        raise ValidationError(f"malformed task lock at {lock_path}: expected object")
    owner = raw.get("owner")
    started = raw.get("started")
    if not isinstance(owner, str) or not owner.strip():
        raise ValidationError(f"malformed task lock at {lock_path}: missing owner")
    if not isinstance(started, str) or not started.strip():
        raise ValidationError(f"malformed task lock at {lock_path}: missing started")
    return owner.strip(), started.strip()


ACTIVE_LOCK_LANES = {"Intake", "Coding", "QA", "Review/PR", "Integrate"}


def lock_lifecycle_diagnostics(
    path: Path,
    data: Any,
    *,
    profile: str = "strict",
    local_check_noise_policy: bool = False,
    scope_roots: list[Path] | None = None,
) -> list[str]:
    task_dir = task_dir_for_kanban(path)
    if task_dir is None:
        return []
    lock_path = task_dir / ".lock"
    if not lock_path.exists():
        return []

    label = task_label(task_dir)
    rel_lock = lock_path.relative_to(path.parents[4]) if len(path.parents) > 4 else lock_path
    status = checklist_status(path)
    lane = str(data.get("currentLane") or "") if isinstance(data, dict) else ""
    substate = str(data.get("substate") or "") if isinstance(data, dict) else ""
    scheduler = data.get("scheduler") if isinstance(data, dict) and isinstance(data.get("scheduler"), dict) else {}
    run_state = str(scheduler.get("runState") or "")
    retained_ownership = (
        lane in ACTIVE_LOCK_LANES
        and ((profile == "active" and status == "🟡 In progress") or status == "🔴 Blocked")
        and "done evidence pending" not in substate.lower()
    )
    if not task_in_scope(task_dir, scope_roots):
        try:
            owner, started = lock_details(lock_path)
            if retained_ownership:
                return []
            lock_summary = f"owner={owner} started={started}"
        except ValidationError as exc:
            lock_summary = f"malformed lock ({exc})"
        return [
            f"out-of-scope task lock ignored: {label} {lock_summary}; "
            f"scoped validation is not blocked by {rel_lock}; unscoped validation remains strict"
        ]

    owner, started = lock_details(lock_path)

    if status.startswith("✅ Done"):
        return [
            f"stale task lock: {label} owner={owner} started={started} status={status}; "
            f"next: remove stale Done lock after confirming finalization: rm {rel_lock}"
        ]

    if "done evidence pending" in substate.lower():
        verifier = terminal_state_module()
        terminal = verifier.verify(path, path.with_name("checklist.md"))
        if terminal.outcome == "close-eligible":
            return [
                f"close-eligible task lock: {label} owner={owner} started={started} "
                f"lane={display_lane(lane)} substate={substate}; next: task-finalize --close-authorized only for an explicit lifecycle judgment; independent worker/provider facts remain unchanged"
            ]
        finding_text = "; ".join(f"{finding.severity}: {finding.message}" for finding in terminal.findings) or terminal.outcome
        raise ValidationError(f"unsafe Done evidence pending task lock at {lock_path}: terminal verifier returned {terminal.outcome} ({finding_text})")

    if retained_ownership:
        return []

    raise ValidationError(
        f"unsafe active task lock at {lock_path}: owner={owner}, started={started}, "
        f"status={status or 'missing'}, lane={display_lane(lane)}, substate={substate or 'missing'}, runState={run_state or 'missing'}"
    )


def completion_tail_diagnostics(path: Path, data: Any, *, scope_roots: list[Path] | None = None) -> list[str]:
    task = task_dir_for_kanban(path)
    if task is None or checklist_status(path) != "✅ Done" or not isinstance(data, dict):
        return []
    lane, substate = data.get("currentLane"), data.get("substate")
    if lane == "Done" and substate == "Complete":
        return []
    scope = "out-of-scope observation; " if not task_in_scope(task, scope_roots) else ""
    return [
        f"incomplete completion tail: {task_label(task)} checklist=✅ Done "
        f"lane={display_lane(lane)} substate={substate or 'missing'}; {scope}"
        f"accepted lifecycle is not worker/test/merge certification; next: after current ownership/control inspection, "
        f"authorized recovery: pivan-harness task-finalize {task} --close-authorized "
        f"(requires matching finalizer/observer participants; no automatic repair or native binding backfill)"
    ]


def run(
    path: Path,
    *,
    local_check_noise_policy: bool = False,
    scope_roots: list[Path] | None = None,
) -> Result:
    data = json.loads(path.read_text())
    diagnostics: list[str] = []
    profile = lifecycle_profile(path)
    validate(
        data,
        profile=profile,
        diagnostics=diagnostics,
        local_check_noise_policy=local_check_noise_policy,
    )
    diagnostics.extend(
        lock_lifecycle_diagnostics(
            path,
            data,
            profile=profile,
            local_check_noise_policy=local_check_noise_policy,
            scope_roots=scope_roots,
        )
    )
    diagnostics.extend(completion_tail_diagnostics(path, data, scope_roots=scope_roots))
    return Result(path, tuple(diagnostics))


def read_creation_file(path: Path) -> str:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, encoding="utf-8") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValidationError(f"{path.name} must be a regular file")
        return stream.read()


def validate_creation_configuration(task_dir: Path) -> str:
    target = task_dir.absolute()
    if (target != target.resolve(strict=True) or not target.is_dir()
            or task_dir_for_kanban(target / "kanban.json") is None):
        raise ValidationError("--creation-ready requires one exact canonical epics/E000N-slug/TNNNN-slug directory without symlinks")
    checklist = read_creation_file(target / "checklist.md")
    statuses = re.findall(r"^## Status:[ \t]*(.+)$", checklist, re.MULTILINE)
    creation = re.findall(r"^\*\*Task creation state:\*\*[ \t]*(.+)$", checklist, re.MULTILINE)
    if creation != ["finalized"] or statuses not in (["🟡 Not started"], ["🔴 Blocked"]):
        raise ValidationError("creation configuration check is not applicable: require a finalized Not started or dependency-blocked new task; do not convert creating, Proposed, active or terminal tasks")
    path = target / "kanban.json"
    try:
        path.lstat()
    except FileNotFoundError:
        return "creation configuration: no Kanban record (supported; none created); not Start eligibility or consent"
    data = json.loads(read_creation_file(path))
    defaults = "Normal new-task defaults: modeType=Dispatcher-managed, autonomyLevel=A3; preserve explicit supported choices, saved gates and all execution controls. This check does not authorize Start."
    try:
        validate(data, profile="not-started" if statuses == ["🟡 Not started"] else "strict")
    except ValidationError as exc:
        raise ValidationError(f"{exc}. {defaults}") from exc
    defects = []
    if data["modeType"] != "Dispatcher-managed":
        defects.append("modeType must be Dispatcher-managed")
    autonomy = re.search(r"A([0-9])", data["autonomyLevel"] or "", re.IGNORECASE)
    if autonomy is None or int(autonomy[1]) < 1:
        defects.append("autonomyLevel must satisfy the existing A1-or-higher Start policy")
    if defects:
        raise ValidationError(f"{'; '.join(defects)}. {defaults}")
    applicability = "dependency-blocked task retained; " if statuses == ["🔴 Blocked"] else ""
    return f"creation configuration: valid ({applicability}configuration only, not Start eligibility, consent or installed readiness)"


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="pivan-harness kanban-json-validate", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Read-only kanban.json validation. Main use: check a newly created task's Kanban\n"
                    "configuration before handoff:\n\n"
                    "  pivan-harness kanban-json-validate \"<absolute-new-task-path>\" --creation-ready\n\n"
                    "For workspace validation use 'pivan-harness validate-harness [--scope ...]', which runs\n"
                    "this check together with the INDEX and core checks. Never writes; exit 1 on failures.")
    parser.add_argument(
        "--local-check-noise-policy",
        action="store_true",
        help="demote only bounded active-task local Check noise while preserving strict terminal validation",
    )
    parser.add_argument("root", type=Path, help="task directory (with --creation-ready), or workspace/task/kanban.json to validate")
    parser.add_argument(
        "--creation-ready",
        action="store_true",
        help="read-only new-creation configuration check for one exact finalized task directory; not Start admission",
    )
    parser.add_argument(
        "--scope",
        action="append",
        nargs="*",
        help="workspace-relative epic/task scope(s); out-of-scope task-lock findings become non-blocking warnings",
    )
    parser.add_argument(
        "--show-out-of-scope-warnings",
        action="store_true",
        help="include out-of-scope warning details under the existing display limit (default: scoped summary only)",
    )
    args = parser.parse_args()
    if args.creation_ready:
        if args.scope is not None or args.local_check_noise_policy or args.show_out_of_scope_warnings:
            parser.error("--creation-ready is an exact-task check and cannot be combined with workspace validation flags")
        try:
            print(validate_creation_configuration(args.root))
        except (OSError, UnicodeError, ValueError, TypeError) as exc:
            print(f"ERROR: creation configuration: {exc}")
            return 1
        return 0
    root = args.root.resolve()
    scope_values = None if args.scope is None else [item for group in args.scope for item in group]
    scope_roots = None if scope_values is None else scope_roots_for_values(root, scope_values)
    paths = paths_for(root)
    ignored_scratch = ignored_scratch_paths_for(root)
    failures: list[str] = []
    results: list[Result] = []
    for path in paths:
        try:
            results.append(run(path, local_check_noise_policy=args.local_check_noise_policy, scope_roots=scope_roots))
        except (OSError, json.JSONDecodeError, ValidationError, TypeError) as exc:
            failures.append(f"{path}: {exc}")
    warnings: list[str] = []
    warning_count = 0
    omitted_count = 0
    for result in results:
        warning_count += len(result.warnings)
        task = task_dir_for_kanban(result.path)
        if (scope_roots is not None and not args.show_out_of_scope_warnings
                and task is not None and not task_in_scope(task, scope_roots)):
            omitted_count += len(result.warnings)
        else:
            warnings.extend(f"{result.path}: {warning}" for warning in result.warnings)
    print(f"files: {len(paths)}")
    print(f"ignored scratch: {len(ignored_scratch)}")
    print(f"valid: {len(results)}")
    print(f"warnings: {warning_count}")
    if omitted_count:
        print(f"out-of-scope warnings omitted: {omitted_count} (use --show-out-of-scope-warnings for details)")
    for warning in warnings[:100]:
        print(f"WARN: {warning}")
    print(f"failures: {len(failures)}")
    for failure in failures[:100]:
        print(f"ERROR: {failure}")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
