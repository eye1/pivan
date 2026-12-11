from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
from typing import Any

import epic_creation_rules as rules
from atomic_write import write_atomic
from epic_creation_io import CommandResult, created_date, read_body_file, redirected_git_key, remove_epic, run
from epic_creation_rules import EpicError
from repo_catalog import verify as verify_repo_catalog


@dataclass(frozen=True)
class EpicRequest:
    slug: str
    title: str
    kind: str
    goal_file: str
    why_file: str
    scope_file: str
    repo_catalog_file: str | None
    max_retries: int


class PushFailed(EpicError):
    def __init__(self, *, base_sha: str, epic_dir: Path, epic_id: str, commit_sha: str, push: CommandResult):
        super().__init__((push.stderr or push.stdout).strip())
        self.base_sha = base_sha
        self.epic_dir = epic_dir
        self.epic_id = epic_id
        self.commit_sha = commit_sha
        self.push = push


class EpicPublication:
    def __init__(self, workspace: Path):
        self.workspace = workspace
        self.readme = workspace / "README.md"
        self.epics = workspace / "epics"

    def run(self, args: list[str], *, check: bool = True) -> CommandResult:
        return run(self.workspace, args, check=check)

    def rel(self, path: Path) -> str:
        try:
            return str(path.resolve().relative_to(self.workspace))
        except ValueError as exc:
            raise EpicError(f"path is outside workspace: {path}") from exc

    def ensure_on_main(self) -> None:
        if key := redirected_git_key():
            raise EpicError(f"Unset {key}; publication requires the selected checkout")
        branch = self.run(["git", "branch", "--show-current"]).stdout.strip()
        if branch != "main":
            raise EpicError(f"rh-create-epic.py must run from the primary checkout on main; current branch is {branch or '<detached>'}")

    def ensure_no_conflicts(self) -> None:
        conflicts = self.run(["git", "diff", "--name-only", "--diff-filter=U"], check=False).stdout.splitlines()
        if conflicts:
            raise EpicError("working tree has unresolved conflicts; resolve before creating an epic:\n" + "\n".join(conflicts))

    def creator_name_from_git_config(self) -> str:
        result = self.run(["git", "config", "user.name"], check=False)
        creator = result.stdout.strip()
        if result.returncode != 0 or not creator:
            raise EpicError("workspace git identity unavailable: set `git config user.name` before creating an epic")
        return creator

    def fetch_and_fast_forward_main(self) -> str:
        self.run(["git", "fetch", "origin", "main"])
        self.run(["git", "merge", "--ff-only", "origin/main"])
        return self.run(["git", "rev-parse", "origin/main"]).stdout.strip()

    def ensure_path_inside_workspace(self, path: Path) -> None:
        try:
            path.resolve().relative_to(self.workspace)
        except ValueError as exc:
            raise EpicError(f"helper-managed path escapes workspace: {path}") from exc

    def ensure_worktree_safe_for_epic(self, epic_dir: Path) -> None:
        self.ensure_no_conflicts()
        epic_rel = self.rel(epic_dir)
        blocking: list[str] = []
        for line in self.run(["git", "status", "--porcelain=v1", "--untracked-files=all"]).stdout.splitlines():
            paths = rules.status_paths(line)
            if any(path == self.rel(self.readme) for path in paths) or rules.blocks_publication(line, paths, epic_rel):
                blocking.append(line)
        if blocking:
            raise EpicError(
                "working tree has changes in helper-managed or pre-staged paths; clean these before publishing an epic:\n"
                + "\n".join(blocking)
            )

    def existing_epic_numbers(self) -> list[int]:
        numbers: set[int] = set()
        if self.epics.is_dir():
            for child in self.epics.iterdir():
                if child.is_dir():
                    match = rules.EPIC_DIR_RE.match(child.name)
                    if match:
                        numbers.add(int(match.group(1)))
        if self.readme.is_file():
            for match in rules.README_EPIC_RE.finditer(self.readme.read_text(encoding="utf-8")):
                numbers.add(int(match.group(1)))
        return sorted(numbers)

    def allocate_epic_id(self, slug: str) -> tuple[str, Path]:
        duplicate_slugs = sorted(self.epics.glob(f"E*-{slug}/")) if self.epics.is_dir() else []
        if duplicate_slugs:
            raise EpicError("target epic slug already exists: " + ", ".join(self.rel(path) for path in duplicate_slugs))
        next_number = (max(self.existing_epic_numbers()) + 1) if self.existing_epic_numbers() else 1
        for number in range(next_number, next_number + 100):
            epic_id = f"E{number:04d}"
            epic_dir = self.epics / f"{epic_id}-{slug}"
            if not epic_dir.exists():
                return epic_id, epic_dir
        raise EpicError("could not allocate an unused epic ID after 100 attempts")

    def write_epic_files(
        self,
        *,
        epic_id: str,
        epic_dir: Path,
        title: str,
        kind: str,
        owner: str,
        goal: str,
        why: str,
        scope: str,
        repos: str | None,
    ) -> None:
        self.ensure_path_inside_workspace(epic_dir)
        if epic_dir.exists():
            raise EpicError(f"target epic path already exists: {epic_dir}")
        epic_dir.mkdir(parents=False)
        epic_md, index_md = rules.epic_markdown(epic_id, title, kind, owner, goal, why, scope, created_date())
        write_atomic(epic_dir / "epic.md", epic_md)
        write_atomic(epic_dir / "INDEX.md", index_md)
        (epic_dir / "notes.md").touch(exist_ok=False)
        if repos is not None:
            write_atomic(epic_dir / "repos.json", repos if repos.endswith("\n") else repos + "\n")

    def update_readme(self, epic_dir: Path, kind: str) -> None:
        if not self.readme.is_file():
            raise EpicError(f"README.md not found: {self.readme}")
        write_atomic(self.readme, rules.readme_update(self.readme.read_text(encoding="utf-8"), epic_dir.name, kind))

    def validate_created_artifacts(self, epic_dir: Path, kind: str, repos_expected: bool) -> None:
        rules.validate_index((epic_dir / "INDEX.md").read_text(encoding="utf-8").splitlines())
        rules.validate_epic_status((epic_dir / "epic.md").read_text(encoding="utf-8"), kind)
        notes = epic_dir / "notes.md"
        if notes.is_symlink() or not notes.is_file() or notes.read_bytes() != b"":
            raise EpicError("generated notes.md must be an empty regular file")
        if repos_expected != (epic_dir / "repos.json").is_file():
            raise EpicError("generated repos.json presence does not match input")
        readme = self.readme.read_text(encoding="utf-8")
        if epic_dir.name not in readme:
            raise EpicError("README.md does not contain the generated epic row")

    def commit_epic(self, epic_dir: Path, slug: str, epic_id: str) -> str:
        paths = [self.rel(self.readme), self.rel(epic_dir)]
        self.run(["git", "add", "--", *paths])
        staged = self.run(["git", "diff", "--cached", "--name-only"]).stdout.splitlines()
        unexpected = [path for path in staged if path != self.rel(self.readme) and not path.startswith(self.rel(epic_dir) + "/")]
        if unexpected:
            raise EpicError("unexpected staged paths while publishing epic: " + ", ".join(unexpected))
        if not staged:
            raise EpicError("no staged paths while publishing epic")
        self.run(["git", "commit", "-m", f"epic({epic_id}): create {slug}"])
        return self.run(["git", "rev-parse", "HEAD"]).stdout.strip()

    def cleanup_helper_changes(self, epic_dir: Path | None, ref: str = "HEAD") -> None:
        self.run(["git", "reset", "--", self.rel(self.readme)], check=False)
        self.run(["git", "checkout", ref, "--", self.rel(self.readme)], check=False)
        remove_epic(epic_dir)

    def reset_to_ref(self, ref: str, epic_dir: Path) -> None:
        self.run(["git", "reset", "--mixed", ref], check=False)
        self.cleanup_helper_changes(epic_dir, ref)

    def publish_once(self, args: EpicRequest, owner: str, bodies: dict[str, str]) -> dict[str, Any]:
        base_sha = self.fetch_and_fast_forward_main()
        epic_id, epic_dir = self.allocate_epic_id(args.slug)
        self.ensure_worktree_safe_for_epic(epic_dir)
        try:
            self.write_epic_files(
                epic_id=epic_id,
                epic_dir=epic_dir,
                title=args.title,
                kind=args.kind,
                owner=owner,
                goal=bodies["goal"],
                why=bodies["why"],
                scope=bodies["scope"],
                repos=bodies.get("repos"),
            )
            self.update_readme(epic_dir, args.kind)
            self.validate_created_artifacts(epic_dir, args.kind, "repos" in bodies)
            commit_sha = self.commit_epic(epic_dir, args.slug, epic_id)
            push = self.run(["git", "push", "origin", "HEAD:main"], check=False)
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
            self.cleanup_helper_changes(epic_dir)
            raise

    def create_and_publish(self, args: EpicRequest) -> dict[str, Any]:
        self.ensure_on_main()
        owner = self.creator_name_from_git_config()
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
                result = self.publish_once(args, owner, bodies)
                result["attempts"] = attempts + [
                    {"attempt": attempt_no, "epic_id": result["epic_id"], "commit": result["commit"], "result": "pushed"}
                ]
                return result
            except PushFailed as exc:
                self.run(["git", "fetch", "origin", "main"], check=False)
                remote_sha = self.run(["git", "rev-parse", "origin/main"], check=False).stdout.strip()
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
                    self.reset_to_ref(remote_sha or exc.base_sha, exc.epic_dir)
                    raise EpicError(
                        "push failed and automatic retry is not safe or retries are exhausted; "
                        f"attempts={json.dumps(attempts, sort_keys=True)}"
                    ) from exc
                self.reset_to_ref(remote_sha, exc.epic_dir)
                continue
        raise EpicError(f"exhausted retries while publishing epic: {json.dumps(attempts, sort_keys=True)}")
