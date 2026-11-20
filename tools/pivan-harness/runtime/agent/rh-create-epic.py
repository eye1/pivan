#!/usr/bin/env python3
"""Create, commit, and publish a canonical Pivan epic to origin/main.

Usage:
    pivan-harness create-epic ai-training --title "AI Training" --kind initiative \
      --goal-file /tmp/goal.md --why-file /tmp/why.md --scope-file /tmp/scope.md --json

The helper owns only the new epic directory and the README row that makes the
new epic visible on origin/main. Rich Markdown is supplied through UTF-8 files
so callers never have to interpolate long Markdown bodies into a shell command.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from repo_catalog import verify as verify_repo_catalog

WORKSPACE = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
README = WORKSPACE / "README.md"
EPICS_DIR = WORKSPACE / "epics"

EPIC_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$")
EPIC_DIR_RE = re.compile(r"^E(\d{4,})-[A-Za-z0-9_.-]+$")
README_EPIC_RE = re.compile(r"E(\d{4,})-[A-Za-z0-9_.-]+")
TASK_TABLE_HEADER = "| # | Slug | Progress | Status |"
TASK_TABLE_SEPARATOR = "|---|---|---|---|"
ZERO_PROGRESS = "□□□□□□□□□□   0%"
INITIATIVE_STATUS = "🟡 In progress"
ONGOING_STATUS = "🔵 Active — ongoing"


class EpicError(RuntimeError):
    """Raised when an epic cannot be safely published."""


@dataclass
class CommandResult:
    args: list[str]
    returncode: int
    stdout: str
    stderr: str


def run(args: list[str], *, check: bool = True) -> CommandResult:
    proc = subprocess.run(args, cwd=WORKSPACE, text=True, capture_output=True, check=False, timeout=120)
    result = CommandResult(args=args, returncode=proc.returncode, stdout=proc.stdout, stderr=proc.stderr)
    if check and proc.returncode != 0:
        detail = (proc.stderr or proc.stdout).strip()
        raise EpicError(f"command failed ({proc.returncode}): {' '.join(args)}\n{detail}")
    return result


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(WORKSPACE))
    except ValueError as exc:
        raise EpicError(f"path is outside workspace: {path}") from exc


def created_date() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def ensure_on_main() -> None:
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
        if os.environ.get(key):
            raise EpicError(f"Unset {key}; publication requires the selected checkout")
    branch = run(["git", "branch", "--show-current"]).stdout.strip()
    if branch != "main":
        raise EpicError(f"rh-create-epic.py must run from the primary checkout on main; current branch is {branch or '<detached>'}")


def ensure_no_conflicts() -> None:
    conflicts = run(["git", "diff", "--name-only", "--diff-filter=U"], check=False).stdout.splitlines()
    if conflicts:
        raise EpicError("working tree has unresolved conflicts; resolve before creating an epic:\n" + "\n".join(conflicts))


def creator_name_from_git_config() -> str:
    result = run(["git", "config", "user.name"], check=False)
    creator = result.stdout.strip()
    if result.returncode != 0 or not creator:
        raise EpicError("workspace git identity unavailable: set `git config user.name` before creating an epic")
    return creator


def fetch_and_fast_forward_main() -> str:
    run(["git", "fetch", "origin", "main"])
    run(["git", "merge", "--ff-only", "origin/main"])
    return run(["git", "rev-parse", "origin/main"]).stdout.strip()


def validate_slug(slug: str) -> str:
    value = slug.strip()
    if not EPIC_SLUG_RE.fullmatch(value):
        raise EpicError("slug must be lowercase kebab-case using only a-z, 0-9, and hyphen, with no leading/trailing hyphen")
    if value.startswith("e") and re.match(r"e\d{4}-", value):
        raise EpicError("slug must not include the E-number prefix; it is allocated by the helper")
    return value


def read_body_file(path_text: str, label: str) -> str:
    path = Path(path_text).expanduser()
    if not path.is_absolute():
        path = (Path.cwd() / path).resolve()
    try:
        text = path.read_text(encoding="utf-8")
    except UnicodeDecodeError as exc:
        raise EpicError(f"{label} file must be valid UTF-8: {path}") from exc
    except OSError as exc:
        raise EpicError(f"could not read {label} file: {path}: {exc}") from exc
    normalized = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not normalized:
        raise EpicError(f"{label} file must not be empty: {path}")
    return normalized + "\n"


def ensure_path_inside_workspace(path: Path) -> None:
    try:
        path.resolve().relative_to(WORKSPACE)
    except ValueError as exc:
        raise EpicError(f"helper-managed path escapes workspace: {path}") from exc


def status_paths(line: str) -> list[str]:
    raw = line[3:] if len(line) > 3 else line
    if " -> " in raw:
        return raw.split(" -> ")
    return [raw]


def path_is_target(path: str, epic_rel: str) -> bool:
    return path == epic_rel or path.startswith(epic_rel + "/")


def ensure_worktree_safe_for_epic(epic_dir: Path) -> None:
    ensure_no_conflicts()
    epic_rel = rel(epic_dir)
    blocking: list[str] = []
    for line in run(["git", "status", "--porcelain=v1", "--untracked-files=all"]).stdout.splitlines():
        paths = status_paths(line)
        status = line[:2]
        if any(path == rel(README) for path in paths):
            blocking.append(line)
        elif any(path_is_target(path, epic_rel) for path in paths):
            blocking.append(line)
        elif status != "??" and (status[0] != " " or status[1] != " "):
            # Unrelated tracked/index dirt is tolerated only if it is not staged;
            # pre-staged content could be swept into our commit, so block it.
            if status[0] != " ":
                blocking.append(line)
    if blocking:
        raise EpicError(
            "working tree has changes in helper-managed or pre-staged paths; clean these before publishing an epic:\n"
            + "\n".join(blocking)
        )


def existing_epic_numbers() -> list[int]:
    numbers: set[int] = set()
    if EPICS_DIR.is_dir():
        for child in EPICS_DIR.iterdir():
            if child.is_dir():
                match = EPIC_DIR_RE.match(child.name)
                if match:
                    numbers.add(int(match.group(1)))
    if README.is_file():
        for match in README_EPIC_RE.finditer(README.read_text(encoding="utf-8")):
            numbers.add(int(match.group(1)))
    return sorted(numbers)


def allocate_epic_id(slug: str) -> tuple[str, Path]:
    duplicate_slugs = sorted(EPICS_DIR.glob(f"E*-{slug}/")) if EPICS_DIR.is_dir() else []
    if duplicate_slugs:
        raise EpicError("target epic slug already exists: " + ", ".join(rel(path) for path in duplicate_slugs))
    next_number = (max(existing_epic_numbers()) + 1) if existing_epic_numbers() else 1
    for number in range(next_number, next_number + 100):
        epic_id = f"E{number:04d}"
        epic_dir = EPICS_DIR / f"{epic_id}-{slug}"
        if not epic_dir.exists():
            return epic_id, epic_dir
    raise EpicError("could not allocate an unused epic ID after 100 attempts")


def section_status(kind: str) -> str:
    return ONGOING_STATUS if kind == "ongoing" else INITIATIVE_STATUS


def write_epic_files(
    *,
    epic_id: str,
    epic_dir: Path,
    title: str,
    slug: str,
    kind: str,
    owner: str,
    goal: str,
    why: str,
    scope: str,
    repos: str | None,
) -> None:
    ensure_path_inside_workspace(epic_dir)
    if epic_dir.exists():
        raise EpicError(f"target epic path already exists: {epic_dir}")
    epic_dir.mkdir(parents=False)
    status = section_status(kind)
    epic_md = f"""← [README](../../README.md)

# Epic — {title.strip()}

**Status:** {status}
**Started:** {created_date()}
**Owner:** {owner}

## Goal

{goal}
## Why

{why}
## Scope

{scope}
See [INDEX.md](INDEX.md) for task-level status.
"""
    index_md = f"""← [README](../../README.md)

# {epic_id} {title.strip()} — Task Index

{TASK_TABLE_HEADER}
{TASK_TABLE_SEPARATOR}
"""
    (epic_dir / "epic.md").write_text(epic_md, encoding="utf-8")
    (epic_dir / "INDEX.md").write_text(index_md, encoding="utf-8")
    (epic_dir / "notes.md").touch(exist_ok=False)
    if repos is not None:
        (epic_dir / "repos.json").write_text(repos if repos.endswith("\n") else repos + "\n", encoding="utf-8")


def insert_readme_row(lines: list[str], section_heading: str, row: str) -> tuple[list[str], bool]:
    section_idx = None
    for i, line in enumerate(lines):
        if line.strip() == section_heading:
            section_idx = i
            break
    if section_idx is None:
        return lines, False
    new_match = README_EPIC_RE.search(row)
    new_epic = new_match.group(0) if new_match else ""
    insert_at = None
    for i in range(section_idx + 1, len(lines)):
        stripped = lines[i].strip()
        if stripped.startswith("## "):
            break
        if stripped.startswith("|"):
            existing_match = README_EPIC_RE.search(lines[i])
            if new_epic and existing_match and existing_match.group(0) > new_epic:
                insert_at = i
                break
            insert_at = i + 1
        elif insert_at is not None and stripped == "":
            break
    if insert_at is None:
        return lines, False
    result = list(lines)
    result.insert(insert_at, row)
    return result, True


def update_readme(epic_dir: Path, kind: str) -> None:
    if not README.is_file():
        raise EpicError(f"README.md not found: {README}")
    lines = README.read_text(encoding="utf-8").splitlines()
    epic_slug = epic_dir.name
    if any(epic_slug in line and line.strip().startswith("|") for line in lines):
        raise EpicError(f"README.md already contains row for {epic_slug}")
    if kind == "ongoing":
        row = f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | 0 done |"
        updated, inserted = insert_readme_row(lines, "## Ongoing", row)
    else:
        row = f"| [{epic_slug}](epics/{epic_slug}/INDEX.md) | {ZERO_PROGRESS} | {INITIATIVE_STATUS} | 0 done |"
        updated, inserted = insert_readme_row(lines, "## Initiatives", row)
    if not inserted:
        raise EpicError(f"could not insert README row; missing canonical section for {kind}")
    README.write_text("\n".join(updated) + "\n", encoding="utf-8")


def validate_created_artifacts(epic_dir: Path, kind: str, repos_expected: bool) -> None:
    index = (epic_dir / "INDEX.md").read_text(encoding="utf-8").splitlines()
    if TASK_TABLE_HEADER not in index or TASK_TABLE_SEPARATOR not in index:
        raise EpicError("generated INDEX.md does not contain the canonical empty task table")
    epic_text = (epic_dir / "epic.md").read_text(encoding="utf-8")
    if f"**Status:** {section_status(kind)}" not in epic_text:
        raise EpicError("generated epic.md has the wrong canonical status")
    notes = epic_dir / "notes.md"
    if notes.is_symlink() or not notes.is_file() or notes.read_bytes() != b"":
        raise EpicError("generated notes.md must be an empty regular file")
    if repos_expected != (epic_dir / "repos.json").is_file():
        raise EpicError("generated repos.json presence does not match input")
    readme = README.read_text(encoding="utf-8")
    if epic_dir.name not in readme:
        raise EpicError("README.md does not contain the generated epic row")


def commit_epic(epic_dir: Path, slug: str, epic_id: str) -> str:
    paths = [rel(README), rel(epic_dir)]
    run(["git", "add", "--", *paths])
    staged = run(["git", "diff", "--cached", "--name-only"]).stdout.splitlines()
    allowed_roots = {rel(README), rel(epic_dir)}
    unexpected = [path for path in staged if path != rel(README) and not path.startswith(rel(epic_dir) + "/")]
    if unexpected:
        raise EpicError("unexpected staged paths while publishing epic: " + ", ".join(unexpected))
    if not staged:
        raise EpicError("no staged paths while publishing epic")
    run(["git", "commit", "-m", f"epic({epic_id}): create {slug}"])
    return run(["git", "rev-parse", "HEAD"]).stdout.strip()


def cleanup_helper_changes(epic_dir: Path | None, ref: str = "HEAD") -> None:
    run(["git", "reset", "--", rel(README)], check=False)
    run(["git", "checkout", ref, "--", rel(README)], check=False)
    if epic_dir and epic_dir.exists():
        shutil.rmtree(epic_dir, ignore_errors=True)


class PushFailed(EpicError):
    def __init__(self, *, base_sha: str, epic_dir: Path, epic_id: str, commit_sha: str, push: CommandResult):
        super().__init__((push.stderr or push.stdout).strip())
        self.base_sha = base_sha
        self.epic_dir = epic_dir
        self.epic_id = epic_id
        self.commit_sha = commit_sha
        self.push = push


def reset_to_ref(ref: str, epic_dir: Path) -> None:
    run(["git", "reset", "--mixed", ref], check=False)
    cleanup_helper_changes(epic_dir, ref)


def publish_once(args: argparse.Namespace, owner: str, bodies: dict[str, str]) -> dict[str, Any]:
    base_sha = fetch_and_fast_forward_main()
    epic_id, epic_dir = allocate_epic_id(args.slug)
    ensure_worktree_safe_for_epic(epic_dir)
    try:
        write_epic_files(
            epic_id=epic_id,
            epic_dir=epic_dir,
            title=args.title,
            slug=args.slug,
            kind=args.kind,
            owner=owner,
            goal=bodies["goal"],
            why=bodies["why"],
            scope=bodies["scope"],
            repos=bodies.get("repos"),
        )
        update_readme(epic_dir, args.kind)
        validate_created_artifacts(epic_dir, args.kind, "repos" in bodies)
        commit_sha = commit_epic(epic_dir, args.slug, epic_id)
        push = run(["git", "push", "origin", "HEAD:main"], check=False)
        if push.returncode != 0:
            raise PushFailed(base_sha=base_sha, epic_dir=epic_dir, epic_id=epic_id, commit_sha=commit_sha, push=push)
        return {
            "epic_id": epic_id,
            "epic_slug": epic_dir.name,
            "epic_dir": str(epic_dir),
            "index_path": str(epic_dir / "INDEX.md"),
            "kind": args.kind,
            "commit": commit_sha,
            "push_status": "pushed",
            "base_sha": base_sha,
        }
    except PushFailed:
        raise
    except Exception:
        cleanup_helper_changes(epic_dir)
        raise


def create_and_publish(args: argparse.Namespace) -> dict[str, Any]:
    ensure_on_main()
    owner = creator_name_from_git_config()
    bodies = {
        "goal": read_body_file(args.goal_file, "goal"),
        "why": read_body_file(args.why_file, "why"),
        "scope": read_body_file(args.scope_file, "scope"),
    }
    if args.repo_catalog_file:
        bodies["repos"] = read_body_file(args.repo_catalog_file, "repo catalog")
        diagnostics = verify_repo_catalog(bodies["repos"], args.repo_catalog_file)
        if diagnostics:
            raise EpicError("invalid repository catalog:\n" + "\n".join(diagnostics))
    attempts: list[dict[str, Any]] = []
    for attempt_no in range(1, args.max_retries + 1):
        try:
            result = publish_once(args, owner, bodies)
            result["attempts"] = attempts + [
                {"attempt": attempt_no, "epic_id": result["epic_id"], "commit": result["commit"], "result": "pushed"}
            ]
            return result
        except PushFailed as exc:
            run(["git", "fetch", "origin", "main"], check=False)
            remote_sha = run(["git", "rev-parse", "origin/main"], check=False).stdout.strip()
            attempts.append(
                {
                    "attempt": attempt_no,
                    "epic_id": exc.epic_id,
                    "commit": exc.commit_sha,
                    "result": "push-failed-remote-moved" if remote_sha and remote_sha != exc.base_sha else "push-failed",
                    "stderr": exc.push.stderr.strip(),
                }
            )
            if not remote_sha or remote_sha == exc.base_sha or attempt_no >= args.max_retries:
                reset_to_ref(remote_sha or exc.base_sha, exc.epic_dir)
                raise EpicError(
                    "push failed and automatic retry is not safe or retries are exhausted; "
                    f"attempts={json.dumps(attempts, sort_keys=True)}"
                ) from exc
            reset_to_ref(remote_sha, exc.epic_dir)
            continue
    raise EpicError(f"exhausted retries while publishing epic: {json.dumps(attempts, sort_keys=True)}")


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="pivan-harness create-epic",
        description="Create, validate, commit, and push a canonical Pivan epic to origin/main"
    )
    parser.add_argument("slug", help="New epic slug without E-number prefix; lowercase kebab-case")
    parser.add_argument("--title", required=True, help="Human-readable epic title")
    parser.add_argument(
        "--kind",
        required=True,
        choices=("initiative", "ongoing"),
        help="README section/status contract: initiative=fixed-scope In progress, ongoing=perpetual Active",
    )
    parser.add_argument("--goal-file", required=True, help="UTF-8 Markdown file for the epic Goal section")
    parser.add_argument("--why-file", required=True, help="UTF-8 Markdown file for the epic Why section")
    parser.add_argument("--scope-file", required=True, help="UTF-8 Markdown file for the epic Scope section")
    parser.add_argument("--repo-catalog-file", help="Optional UTF-8 JSON catalog to write as the new epic repos.json")
    parser.add_argument("--json", action="store_true", help="Print machine-readable JSON result")
    parser.add_argument("--max-retries", type=int, default=3, help="Maximum publish attempts after remote movement")
    args = parser.parse_args(argv)
    args.slug = validate_slug(args.slug)
    args.title = args.title.strip()
    if not args.title:
        raise EpicError("--title must not be empty")
    if args.max_retries < 1:
        raise EpicError("--max-retries must be at least 1")
    return args


def print_result(result: dict[str, Any], as_json: bool) -> None:
    if as_json:
        print(json.dumps(result, sort_keys=True))
        return
    print(f"EPIC_ID={result['epic_id']}")
    print(f"EPIC_SLUG={result['epic_slug']}")
    print(f"EPIC_DIR={result['epic_dir']}")
    print(f"INDEX_PATH={result['index_path']}")
    print(f"KIND={result['kind']}")
    print(f"COMMIT={result['commit']}")
    print(f"PUSH_STATUS={result['push_status']}")


def main(argv: list[str] | None = None) -> int:
    try:
        args = parse_args(sys.argv[1:] if argv is None else argv)
        result = create_and_publish(args)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    print_result(result, args.json)
    return 0


if __name__ == "__main__":
    sys.exit(main())
