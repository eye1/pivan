import importlib.util
import json
import sys
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

import kanban_terminal_verification
import kanban_validation_rules as rules
from kanban_schema import ValidationError, display_lane
from kanban_schema_runtime import checklist_status, lifecycle_profile, validate
from kanban_validation_files import (
    creation_task_directory, ignored_scratch_paths_for, lock_details, paths_for, read_creation_file,
    scope_roots_for_values, selected_runtime_root, task_in_scope,
)
from kanban_validation_rules import task_dir_for_kanban, task_label


@dataclass
class Result:
    path: Path
    warnings: tuple[str, ...]


def terminal_state_module() -> Any:
    own_root = Path(__file__).resolve().parents[1]
    runtime_root = selected_runtime_root(own_root)
    module_path = runtime_root / "agent" / "kanban_terminal_verification.py"
    if module_path.resolve() == Path(kanban_terminal_verification.__file__).resolve():
        return kanban_terminal_verification
    spec = importlib.util.spec_from_file_location("rh_kanban_terminal_state_for_lock_validation", module_path)
    if spec is None or spec.loader is None:
        raise ValidationError(f"could not load terminal verifier at {module_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def lock_lifecycle_diagnostics(
    path: Path,
    data: Any,
    *,
    profile: str = "strict",
    scope_roots: list[Path] | None = None,
    verifier_for=terminal_state_module,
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
    lane, substate, run_state = rules.lock_state(data)
    retained_ownership = rules.retains_lock(lane, substate, status, profile)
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
        verifier = verifier_for()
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
    verifier_for=terminal_state_module,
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
            scope_roots=scope_roots,
            verifier_for=verifier_for,
        )
    )
    diagnostics.extend(completion_tail_diagnostics(path, data, scope_roots=scope_roots))
    return Result(path, tuple(diagnostics))


def validate_creation_configuration(task_dir: Path, *, allow_creating: bool = False) -> str:
    target = creation_task_directory(task_dir)
    checklist = read_creation_file(target / "checklist.md")
    profile = rules.creation_profile(checklist, allow_creating=allow_creating)
    if profile is None:
        state = "creating or finalized" if allow_creating else "finalized"
        raise ValidationError(f"creation configuration check is not applicable: require a {state} Not started or dependency-blocked new task; do not convert Proposed, active or terminal tasks")
    path = target / "kanban.json"
    try:
        path.lstat()
    except FileNotFoundError:
        return "creation configuration: no Kanban record (supported; none created); not Start eligibility or consent"
    data = json.loads(read_creation_file(path))
    try:
        validate(data, profile=profile)
    except ValidationError as exc:
        raise ValidationError(f"{exc}. {rules.CREATION_DEFAULTS}") from exc
    defects = rules.creation_defects(data)
    if defects:
        raise ValidationError(f"{'; '.join(defects)}. {rules.CREATION_DEFAULTS}")
    applicability = "dependency-blocked task retained; " if profile == "strict" else ""
    return f"creation configuration: valid ({applicability}configuration only, not Start eligibility, consent or installed readiness)"


@dataclass(frozen=True)
class Scan:
    files: int
    ignored_scratch: int
    valid: int
    warnings: list[str]
    warning_count: int
    omitted_count: int
    failures: list[str]


def scan(requested_root, scope_values, *, local_check_noise_policy, show_out_of_scope_warnings):
    root = requested_root.resolve()
    scope_roots = None if scope_values is None else scope_roots_for_values(root, scope_values)
    paths = paths_for(root)
    ignored_scratch = ignored_scratch_paths_for(root)
    failures: list[str] = []
    results: list[Result] = []
    verifier_for = cache(terminal_state_module)
    for path in paths:
        try:
            results.append(run(path, local_check_noise_policy=local_check_noise_policy, scope_roots=scope_roots, verifier_for=verifier_for))
        except (OSError, json.JSONDecodeError, ValidationError, TypeError) as exc:
            failures.append(f"{path}: {exc}")
    warnings: list[str] = []
    warning_count = 0
    omitted_count = 0
    for result in results:
        warning_count += len(result.warnings)
        task = task_dir_for_kanban(result.path)
        if (scope_roots is not None and not show_out_of_scope_warnings
                and task is not None and not task_in_scope(task, scope_roots)):
            omitted_count += len(result.warnings)
        else:
            warnings.extend(f"{result.path}: {warning}" for warning in result.warnings)
    if not paths and ignored_scratch:
        warnings.append(f"{root}: no kanban.json files were validated; {len(ignored_scratch)} ignored as scratch")
        warning_count += 1
    return Scan(len(paths), len(ignored_scratch), len(results), warnings, warning_count, omitted_count, failures)
