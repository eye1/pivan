#!/usr/bin/env python3
"""Create, commit, and publish a minimal Pivan task stub to origin/main.

Usage:
    pivan-harness create-task-stub epics/E0007-repohub-gui my-task-slug --title "My task" --json

The helper intentionally commits only the new stub files plus generated summary
files (epic INDEX.md, README.md, epic.md), then pushes immediately to
origin/main so the reserved task ID is visible to other operators before the LLM
expands the task details.
"""

from __future__ import annotations

import argparse
import fcntl
import time
import os
import importlib.util
import json
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
RUNTIME_ROOT = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1])).resolve()
RESERVE_SCRIPT = RUNTIME_ROOT / "agent" / "rh-reserve-task-id.py"
CHECKLIST_SCRIPT = RUNTIME_ROOT / "agent" / "rh-checklist.py"
SYNC_SCRIPT = RUNTIME_ROOT / "agent" / "rh-sync-progress.py"
README = WORKSPACE / "README.md"


class StubError(RuntimeError):
    """Raised when the task stub cannot be safely published."""


@dataclass
class CommandResult:
    args: list[str]
    returncode: int
    stdout: str
    stderr: str


def run(args: list[str], *, check: bool = True, env: dict[str, str] | None = None) -> CommandResult:
    proc = subprocess.run(
        args,
        cwd=WORKSPACE,
        env=env,
        text=True,
        capture_output=True,
        check=False,
    )
    result = CommandResult(args=args, returncode=proc.returncode, stdout=proc.stdout, stderr=proc.stderr)
    if check and proc.returncode != 0:
        cmd = " ".join(args)
        detail = (proc.stderr or proc.stdout).strip()
        raise StubError(f"command failed ({proc.returncode}): {cmd}\n{detail}")
    return result


def is_index_lock_contention(result: CommandResult) -> bool:
    """Recognize Git's C-locale index acquisition failure, not arbitrary lock text."""
    return result.returncode == 128 and re.match(
        r"\Afatal: Unable to create '([^\r\n]+/index\.lock)': File exists\.?(?:\r?\n|\Z)",
        result.stderr,
    ) is not None


class IndexLockRecovery:
    """One invocation's staging recovery budget, separate from publication attempts."""

    def __init__(self, *, clock=time.monotonic, sleep=time.sleep):
        self.clock = clock
        self.sleep = sleep
        self.remaining = 10.0

    def stage(self, paths: list[str]) -> None:
        # Only add's failed index acquisition is safe to replay. Do not extend
        # this to commit (hooks), merge, push, or unchecked cleanup commands.
        args = ["git", "add", "--", *paths]
        env = {**os.environ, "LC_ALL": "C"}
        result = run(args, check=False, env=env)
        started = None
        retries = 0
        delay = 0.1
        try:
            while result.returncode != 0:
                if not is_index_lock_contention(result):
                    raise StubError(
                        f"command failed ({result.returncode}): {' '.join(args)}\n"
                        f"{(result.stderr or result.stdout).strip()}"
                    )
                if started is None:
                    started = self.clock()
                remaining = self.remaining - (self.clock() - started)
                if remaining > 0:
                    wait = min(delay, remaining)
                    print(f"git index-lock contention: retrying staging in {wait:.2f}s "
                          f"({remaining:.2f}s recovery budget left)", file=sys.stderr)
                    self.sleep(wait)
                # Sleep can overshoot (or be interrupted); never start a retry
                # at/after exhaustion. Ordinary Git commands have no new timeout.
                if self.clock() - started >= self.remaining:
                    raise StubError(
                        f"git index-lock recovery exhausted (10s invocation budget, {retries} staging retries): "
                        f"{' '.join(args)}\n{result.stderr.strip()}\n"
                        "Let the owning Git operation finish, inspect any incomplete cleanup, then retry; "
                        "no Git lock was removed."
                    )
                retries += 1
                result = run(args, check=False, env=env)
                delay = min(delay * 2, 1.0)
        finally:
            if started is not None:
                self.remaining = max(0.0, self.remaining - (self.clock() - started))


def load_reservation_module():
    spec = importlib.util.spec_from_file_location("rh_reserve_task_id", RESERVE_SCRIPT)
    if spec is None or spec.loader is None:
        raise StubError(f"could not load reservation helper: {RESERVE_SCRIPT}")
    module = importlib.util.module_from_spec(spec)
    previous = sys.dont_write_bytecode
    sys.dont_write_bytecode = True
    try:
        spec.loader.exec_module(module)
    finally:
        sys.dont_write_bytecode = previous
    return module


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(WORKSPACE))
    except ValueError as exc:
        raise StubError(f"path is outside workspace: {path}") from exc


def ensure_on_main() -> None:
    branch = run(["git", "branch", "--show-current"]).stdout.strip()
    if branch != "main":
        raise StubError(f"rh-create-task-stub.py must run from the primary checkout on main; current branch is {branch or '<detached>'}")


def is_reservation_lock_path(path: str) -> bool:
    return path.startswith("tmp/task-id-reservation-locks/")


def is_target_task_path(path: str, epic_rel: str, slug: str) -> bool:
    """Return whether an untracked path is the new target task path or under it.

    The target task folder is ``epics/<epic>/TNNNN-<slug>``; ``NNN`` is reserved by
    ``rh-reserve-task-id.py``. Untracked files there would be staged by the stub
    commit (``git add rel(task_dir)``) and removed by retry cleanup
    (``cleanup_helper_changes`` rmtree's ``task_dir``), so they must stay hard
    blockers even though unrelated untracked task-state paths are tolerated.
    """
    prefix = f"{epic_rel}/"
    if not path.startswith(prefix):
        return False
    rest = path[len(prefix):]
    return bool(re.match(rf"^T(?!0000)[0-9]{{4}}-{re.escape(slug)}(?:/.*)?$", rest))


def status_paths(line: str) -> list[str]:
    """Return path(s) referenced by a porcelain v1 status line."""

    raw = line[3:] if len(line) > 3 else line
    if " -> " in raw:
        return raw.split(" -> ")
    return [raw]


def helper_generated_paths(epic_dir: Path) -> set[str]:
    return {
        rel(README),
        rel(epic_dir / "INDEX.md"),
        rel(epic_dir / "epic.md"),
    }


def generated_summary_diff_is_reconcilable(path: str) -> bool:
    """Return whether dirty generated-summary content is safe to resync/stage.

    ``rh-sync-progress.py`` owns table rows in README/INDEX files and the
    top-level ``**Status:**`` line in epic.md. A dirty helper-managed summary is
    tolerated only when its existing diff is already limited to those generated
    shapes; arbitrary prose edits in these files remain hard blockers because
    the task-stub commit intentionally stages generated summaries.
    """
    allowed_prefixes = ("|",) if path == rel(README) or path.endswith("/INDEX.md") else ("**Status:**",)
    allow_blank = path.endswith("/epic.md")
    for diff_args in (["git", "diff", "--", path], ["git", "diff", "--cached", "--", path]):
        diff = run(diff_args, check=False).stdout.splitlines()
        for line in diff:
            if not line or line.startswith(("diff --git ", "index ", "@@ ", "--- ", "+++ ")):
                continue
            if line[0] not in "+-":
                continue
            content = line[1:].strip()
            if allow_blank and not content:
                continue
            if not any(content.startswith(prefix) for prefix in allowed_prefixes):
                return False
    return True


def generated_summary_status_is_reconcilable(status: str) -> bool:
    if "U" in status:
        return False
    if "D" in status:
        return False
    return True


def ensure_worktree_safe_for_stub(epic_dir: Path, slug: str) -> None:
    status_lines = run(["git", "status", "--porcelain=v1", "--untracked-files=all"]).stdout.splitlines()
    generated_paths = helper_generated_paths(epic_dir)
    epic_rel = rel(epic_dir)
    blocking = []
    tolerated_generated = []
    tolerated_tracked = []
    ignored_untracked = []
    for line in status_lines:
        paths = status_paths(line)
        if all(is_reservation_lock_path(path) for path in paths):
            continue
        status = line[:2]
        dirty_generated = [path for path in paths if path in generated_paths]
        if dirty_generated:
            if generated_summary_status_is_reconcilable(status) and all(
                generated_summary_diff_is_reconcilable(path) for path in dirty_generated
            ):
                tolerated_generated.append(line)
            else:
                blocking.append(line)
        elif status == "??":
            # Tolerate (warn-only) unrelated untracked files, including task-state
            # under existing task folders elsewhere under epics/. Only the new
            # target task path stays a hard blocker; generated summaries are
            # handled above, and the helper never stages tolerated untracked paths.
            if is_target_task_path(paths[-1], epic_rel, slug):
                blocking.append(line)
            else:
                ignored_untracked.append(line)
        else:
            tolerated_tracked.append(line)
    if blocking:
        raise StubError(
            "working tree has changes in paths that task-stub publishing may overwrite, clean, or use for generated summaries; "
            "commit/stash/revert these before publishing a task stub:\n" + "\n".join(blocking)
        )
    if tolerated_generated:
        print(
            "warning: reconciling deterministic generated summary paths while publishing task stub:\n"
            + "\n".join(tolerated_generated),
            file=sys.stderr,
        )
    if tolerated_tracked:
        print(
            "warning: leaving unrelated tracked paths unstaged while publishing task stub:\n"
            + "\n".join(tolerated_tracked),
            file=sys.stderr,
        )
    if ignored_untracked:
        print(
            "warning: leaving unrelated untracked paths uncommitted while publishing task stub:\n"
            + "\n".join(ignored_untracked),
            file=sys.stderr,
        )


def fetch_and_fast_forward_main() -> str:
    run(["git", "fetch", "origin", "main"])
    run(["git", "merge", "--ff-only", "origin/main"])
    return run(["git", "rev-parse", "origin/main"]).stdout.strip()


def validate_epic_in_workspace(epic_path: Path) -> Path:
    epic_dir = epic_path if epic_path.is_absolute() else WORKSPACE / epic_path
    epic_dir = epic_dir.resolve()
    try:
        epic_dir.relative_to(WORKSPACE / "epics")
    except ValueError as exc:
        raise StubError(f"epic path must be under {WORKSPACE / 'epics'}: {epic_dir}") from exc
    if not epic_dir.is_dir():
        raise StubError(f"epic path does not exist: {epic_dir}")
    return epic_dir


def escape_md(text: str) -> str:
    return text.replace("|", "\\|").strip()


def creator_name_from_git_config() -> str:
    result = run(["git", "config", "user.name"], check=False)
    creator = result.stdout.strip()
    if result.returncode != 0 or not creator:
        raise StubError("workspace git identity unavailable: set `git config user.name` before creating a task stub")
    return creator


def created_at_timestamp() -> str:
    """Return the canonical task-stub creation timestamp."""
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def write_stub_files(
    epic_dir: Path,
    reservation: dict[str, str],
    title: str,
    slug: str,
    creator: str,
    created_at: str,
) -> None:
    task_id = reservation["task_id"]
    task_dir = Path(reservation["task_dir"])
    task_state_dir = Path(reservation["version_dir"])
    safe_title = escape_md(title)
    safe_creator = escape_md(creator)
    safe_created_at = escape_md(created_at)
    epic_slug = epic_dir.name
    epic_index_link = os.path.relpath(epic_dir / "INDEX.md", task_state_dir).replace(os.sep, "/")

    plan = f"""← [checklist](checklist.md)

# Plan — {safe_title}

## Stub notice

This is a remote-published Pivan task stub. It exists to reserve `{task_id}` and make the ID visible on `origin/main` before the LLM expands the task details.

## Goal

Expand this stub into the full task plan before any execution starts.

## Required expansion

1. Replace this stub notice with the durable task contract: goal/problem, desired outcome, scope/non-goals, acceptance criteria, analyzed context, constraints, risks, assumption resolutions, and high-level implementation strategy.
2. Update `checklist.md` so `## 👉 What's left` and `## Phases` contain the current granular execution checklist; phase names may align with the plan, but checklist action items should not be repeated as plan steps.
3. Preserve `**Created by:** {safe_creator}` and `**Created at:** {safe_created_at}` in the checklist metadata block.
4. Set `**Task creation state:** finalized` in `checklist.md` only after the full plan/checklist/trace expansion is complete.
5. Run `pivan-harness checklist verify {rel(task_state_dir / 'checklist.md')}`.
6. Run `pivan-harness plan-checklist-lint {rel(task_state_dir)}`.
7. Run `pivan-harness sync-progress {epic_slug} {task_id}` after expansion.

## Risk notes

- Do not execute implementation work from this stub; expand the plan/checklist first.
- Keep status `🟡 Not started` unless the operator explicitly activates the task.
"""

    checklist = f"""# Task {task_id} — {safe_title}
← [{epic_slug}]({epic_index_link})
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 Not started
**Epic:** {epic_slug}
**Created by:** {safe_creator}
**Created at:** {safe_created_at}
**Progress:** ░░░░░░░░░░  0%
**Task creation state:** creating

## 👉 What's left

1. Expand this remote-published stub into a full task plan and checklist before execution.
2. Set `**Task creation state:** finalized` after expansion succeeds.
3. Run checklist verification and generated progress sync after expansion.

## Goal

Remote-published stub for `{slug}`. Expand this section with the real task goal before work begins.

## Phases

### Phase 1 — Expand stub

- [ ] Replace `plan.md` with the durable contract and high-level implementation strategy, not a copied execution checklist.
- [ ] Replace this checklist with task-specific phases and granular actionable steps.
- [ ] Set `**Task creation state:** finalized` in the expanded checklist.
- [ ] Run `pivan-harness checklist verify {rel(task_state_dir / 'checklist.md')}`.
- [ ] Run `pivan-harness plan-checklist-lint {rel(task_state_dir)}`.
- [ ] Run `pivan-harness sync-progress {epic_slug} {task_id}`.

## Notes

Created by `pivan-harness create-task-stub`; `**Created by:**` is canonical task creator metadata from workspace `git config user.name`, `**Created at:**` is the canonical RFC3339 UTC creation timestamp, and task creation state is `creating` until full ticket expansion sets it to `finalized`.
"""

    trace = f"""← [checklist](checklist.md)

# Trace — {safe_title}
"""

    (task_state_dir / "plan.md").write_text(plan)
    (task_state_dir / "checklist.md").write_text(checklist)
    (task_state_dir / "trace.md").write_text(trace)


def harness_python() -> str:
    return os.environ.get("PIVAN_HARNESS_PYTHON") or sys.executable


def verify_and_sync(epic_dir: Path, reservation: dict[str, str]) -> None:
    task_id = reservation["task_id"]
    checklist = Path(reservation["version_dir"]) / "checklist.md"
    python = harness_python()
    run([python, str(CHECKLIST_SCRIPT), "verify", rel(checklist)])
    run([python, str(SYNC_SCRIPT), epic_dir.name, task_id])


def commit_stub(epic_dir: Path, reservation: dict[str, str], slug: str, recovery: IndexLockRecovery) -> str:
    task_id = reservation["task_id"]
    task_dir = Path(reservation["task_dir"])
    paths = [
        rel(task_dir),
        rel(epic_dir / "INDEX.md"),
        rel(epic_dir / "epic.md"),
        rel(README),
    ]
    recovery.stage(paths)
    staged = run(["git", "diff", "--cached", "--name-only"]).stdout.splitlines()
    allowed = set(paths)
    unexpected = [path for path in staged if path not in allowed and not path.startswith(rel(task_dir) + "/")]
    if unexpected:
        raise StubError("unexpected staged paths while publishing task stub: " + ", ".join(unexpected))
    run(["git", "commit", "-m", f"task-stub({task_id}): create {slug}"])
    return run(["git", "rev-parse", "HEAD"]).stdout.strip()


def cleanup_helper_changes(epic_dir: Path, reservation: dict[str, str] | None, ref: str = "HEAD") -> None:
    generated_paths = sorted(helper_generated_paths(epic_dir))
    staged_paths = generated_paths + ([rel(Path(reservation["task_dir"]))] if reservation else [])
    for args in (["git", "reset", "--", *staged_paths], ["git", "checkout", ref, "--", *generated_paths]):
        result = run(args, check=False)
        if result.returncode != 0:
            print(f"warning: incomplete task-stub cleanup; helper files retained for inspection: "
                  f"{' '.join(args)}\n{(result.stderr or result.stdout).strip()}", file=sys.stderr)
            return
    if reservation:
        task_dir = Path(reservation.get("task_dir", ""))
        if task_dir.exists():
            shutil.rmtree(task_dir, ignore_errors=True)


def cleanup_failed_attempt(epic_dir: Path, reservation: dict[str, str] | None) -> None:
    cleanup_helper_changes(epic_dir, reservation, "HEAD")


def remote_task_id_exists(epic_dir: Path, task_id: str) -> bool:
    epic_rel = rel(epic_dir)
    listing = run(["git", "ls-tree", "-d", "--name-only", f"origin/main:{epic_rel}"], check=False)
    if listing.returncode != 0:
        return False
    return any(name.startswith(f"{task_id}-") for name in listing.stdout.splitlines())


def reset_to_ref(ref: str, epic_dir: Path, reservation: dict[str, str]) -> None:
    run(["git", "reset", "--mixed", ref], check=False)
    cleanup_helper_changes(epic_dir, reservation, ref)


def reset_to_origin_main(epic_dir: Path, reservation: dict[str, str]) -> None:
    reset_to_ref("origin/main", epic_dir, reservation)


def reset_to_sha(sha: str, epic_dir: Path, reservation: dict[str, str]) -> None:
    reset_to_ref(sha, epic_dir, reservation)


def publish_once(epic_dir: Path, slug: str, title: str, creator: str, created_at: str,
                 recovery: IndexLockRecovery) -> dict[str, Any]:
    reservation_module = load_reservation_module()
    base_sha = fetch_and_fast_forward_main()
    ensure_worktree_safe_for_stub(epic_dir, slug)
    reservation: dict[str, str] | None = None
    try:
        reservation = reservation_module.reserve(epic_dir, slug)
        write_stub_files(epic_dir, reservation, title, slug, creator, created_at)
        verify_and_sync(epic_dir, reservation)
        commit_sha = commit_stub(epic_dir, reservation, slug, recovery)
        push = run(["git", "push", "origin", "HEAD:main"], check=False)
        if push.returncode != 0:
            raise PushFailed(base_sha=base_sha, reservation=reservation, commit_sha=commit_sha, push=push)
        return {
            **reservation,
            "commit": commit_sha,
            "push_status": "pushed",
            "base_sha": base_sha,
        }
    except PushFailed:
        raise
    except Exception:
        cleanup_failed_attempt(epic_dir, reservation)
        raise


class PushFailed(StubError):
    def __init__(self, *, base_sha: str, reservation: dict[str, str], commit_sha: str, push: CommandResult):
        super().__init__((push.stderr or push.stdout).strip())
        self.base_sha = base_sha
        self.reservation = reservation
        self.commit_sha = commit_sha
        self.push = push


def create_and_publish(epic_dir: Path, slug: str, title: str, max_retries: int) -> dict[str, Any]:
    # Serialize this origin's publications, not merely notification arrival order.
    lock = None
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if channel:
        try:
            lock = (Path(channel) / "publication.lock").open("a")
            fcntl.flock(lock, fcntl.LOCK_EX)
        except OSError:
            if lock:
                lock.close()
            lock = None  # Publication remains usable; notify reports the channel failure.
    try:
        return publish_with_retries(epic_dir, slug, title, max_retries)
    finally:
        if lock:
            lock.close()


def publish_with_retries(epic_dir: Path, slug: str, title: str, max_retries: int) -> dict[str, Any]:
    ensure_on_main()
    creator = creator_name_from_git_config()
    created_at = created_at_timestamp()
    attempts: list[dict[str, Any]] = []
    recovery = IndexLockRecovery()

    for attempt_no in range(1, max_retries + 1):
        try:
            result = publish_once(epic_dir, slug, title, creator, created_at, recovery)
            result["attempts"] = attempts + [
                {
                    "attempt": attempt_no,
                    "task_id": result["task_id"],
                    "commit": result["commit"],
                    "result": "pushed",
                }
            ]
            notify_task_created(result)
            return result
        except PushFailed as exc:
            run(["git", "fetch", "origin", "main"], check=False)
            remote_sha = run(["git", "rev-parse", "origin/main"], check=False).stdout.strip()
            task_id = exc.reservation["task_id"]
            conflict = bool(remote_sha and remote_sha != exc.base_sha and remote_task_id_exists(epic_dir, task_id))
            attempts.append(
                {
                    "attempt": attempt_no,
                    "task_id": task_id,
                    "commit": exc.commit_sha,
                    "result": "push-failed-remote-moved",
                    "remote_task_id_conflict": conflict,
                    "stderr": exc.push.stderr.strip(),
                }
            )
            if not remote_sha or remote_sha == exc.base_sha or attempt_no >= max_retries:
                reset_to_sha(remote_sha or exc.base_sha, epic_dir, exc.reservation)
                raise StubError(
                    "push failed and automatic retry is not safe or retries are exhausted; "
                    f"attempts={json.dumps(attempts, sort_keys=True)}"
                ) from exc
            reset_to_origin_main(epic_dir, exc.reservation)
            continue

    raise StubError(f"exhausted retries while publishing task stub: {json.dumps(attempts, sort_keys=True)}")


def notify_task_created(result: dict[str, Any]) -> None:
    """Post-push fact delivery is independent of CLI presentation and publication retry."""
    channel = os.environ.get("PIVAN_TASK_CREATED_CHANNEL")
    if not channel:
        return  # Ordinary CLI use has no app dependency.
    try:
        outbox = Path(channel)
        context = json.loads((outbox / "context.json").read_text())
        if context["schemaVersion"] != 1 or Path(context["workspaceRoot"]).resolve() != WORKSPACE:
            raise ValueError("invalid channel workspace/version")
        task = Path(result["task_dir"])
        task = (WORKSPACE / task).resolve()
        relative = task.relative_to(WORKSPACE).as_posix()
        with (outbox / "sequence").open("a+") as counter:
            fcntl.flock(counter, fcntl.LOCK_EX)
            counter.seek(0)
            sequence = int(counter.read() or "0") + 1
            retained = list(outbox.glob("receipt-*.json"))
            for path in retained[:64]:
                try:
                    existing = json.loads(path.read_text())
                except FileNotFoundError:
                    continue  # Native acknowledgment may prune consumed receipts concurrently.
                if existing.get("eventId") == result["commit"]:
                    return  # Stable publication identity makes producer redelivery idempotent.
            if len(retained) >= 64:
                raise ValueError("receipt retention limit reached")
            receipt = {
                "schemaVersion": 1, "type": "task-created",
                "eventId": result["commit"], "origin": context["origin"],
                "workspaceRoot": str(WORKSPACE), "taskPath": relative,
                "taskId": result["task_id"], "commit": result["commit"],
                "sequence": sequence, "publishedAt": int(time.time()),
            }
            counter.seek(0)
            counter.truncate()
            counter.write(str(sequence))
            counter.flush()
            os.fsync(counter.fileno())
            temporary = outbox / f".receipt-{os.getpid()}.tmp"
            with temporary.open("w") as output:
                json.dump(receipt, output, sort_keys=True)
                output.flush()
                os.fsync(output.fileno())
            temporary.replace(outbox / f"receipt-{sequence:020d}.json")
        print(f"task-created: retained {result['task_id']} {result['commit']}", file=sys.stderr)
    except Exception as exc:
        # Never let a notification exception enter publication cleanup/retry.
        print(f"task-created: notification failed after successful push ({type(exc).__name__}); "
              f"task={result['task_id']} commit={result['commit']}", file=sys.stderr)


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Create and publish a minimal Pivan task stub to origin/main")
    parser.add_argument("epic_path", help="Path to an E000N-* epic directory under epics/")
    parser.add_argument("slug", help="Task slug to append after the reserved TNNNN")
    parser.add_argument("--title", required=True, help="Human-readable task title")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON")
    parser.add_argument("--max-retries", type=int, default=3, help="Maximum publish attempts after remote movement")
    return parser.parse_args(argv)


def print_result(result: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"TASK_ID={result['task_id']}")
    print(f"TASK_DIR={result['task_dir']}")
    print(f"TASK_STATE_DIR={result['version_dir']}")
    print(f"COMMIT={result['commit']}")
    print(f"PUSH_STATUS={result['push_status']}")


def main(argv: list[str] | None = None) -> int:
    args = parse_args(sys.argv[1:] if argv is None else argv)
    try:
        if args.max_retries < 1:
            raise StubError("--max-retries must be at least 1")
        epic_dir = validate_epic_in_workspace(Path(args.epic_path))
        result = create_and_publish(epic_dir, args.slug, args.title, args.max_retries)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
