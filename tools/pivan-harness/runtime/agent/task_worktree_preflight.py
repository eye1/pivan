"""Read-only primary/worktree write-set preflight; no staging or cleanup authority."""
from __future__ import annotations

import argparse
from collections import Counter
import json
import os
from pathlib import Path
import re
import subprocess
import sys


TASK_STATE = re.compile(
    r"epics/E(?!0000)[0-9]{4}-[a-z0-9-]+/T(?!0000)[0-9]{4}-[a-z0-9-]+/"
    r"(?:checklist\.md|plan\.md|trace\.md|tech-spec\.md|friction\.md|kanban\.json|\.lock)"
)
EPIC_SUMMARY = re.compile(r"epics/E(?!0000)[0-9]{4}-[a-z0-9-]+/(?:INDEX|epic)\.md")
OPERATIONS = ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer")


def git(repo: Path, *args: str) -> bytes:
    result = subprocess.run(
        ["git", "-C", str(repo), *args], capture_output=True, check=False,
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
    )
    if result.returncode:
        raise ValueError("Git preflight probe failed: " + os.fsdecode(result.stderr)[:400])
    return result.stdout


def status_entries(raw: bytes):
    """Porcelain v1 -z: destination first, then a separate rename/copy source."""
    records = iter(raw.split(b"\0"))
    for record in records:
        if not record:
            continue
        if len(record) < 4 or record[2:3] != b" ":
            raise ValueError("malformed Git status record")
        status = record[:2].decode("ascii")
        paths = [os.fsdecode(record[3:])]
        if "R" in status or "C" in status:
            source = next(records, b"")
            if not source:
                raise ValueError("missing Git rename/copy source")
            paths.append(os.fsdecode(source))
        yield status, paths


def inside(path: Path, parent: Path) -> bool:
    return path == parent or parent in path.parents


def check_write_paths(repo: Path, target: Path, roots: list[Path]) -> None:
    primary = repo.resolve(strict=True)
    resolved_target = target.resolve()
    if target.is_symlink() or inside(resolved_target, primary) or inside(primary, resolved_target):
        raise ValueError("unsafe target overlap/symlink with primary checkout")
    for root in roots:
        if inside(root.resolve(), primary):
            raise ValueError("unsafe write-root overlap with primary checkout")
        marker = root / ".metadata_never_index"
        if marker.is_symlink() or (marker.exists() and not marker.is_file()):
            raise ValueError("unsafe Spotlight marker at " + json.dumps(str(marker)))
    if target.exists():
        # A branch spelling alone cannot establish repository/registration identity.
        from task_worktree_owner import registration
        admin = registration(target)
        common = Path(os.fsdecode(git(repo, "rev-parse", "--git-common-dir")).strip())
        if not common.is_absolute():
            common = repo / common
        if not admin.parent.samefile(common / "worktrees"):
            raise ValueError("target belongs to a different repository")


def regular_path(repo: Path, name: str) -> bool:
    path = repo / name
    parts = Path(name).parts
    return path.is_file() and all(not repo.joinpath(*parts[:index]).is_symlink()
                                  for index in range(1, len(parts) + 1))


def existing_packet(repo: Path, directory: str) -> bool:
    checklist = directory + "/checklist.md"
    return regular_path(repo, checklist) and git(repo, "ls-tree", "HEAD", "--", checklist).startswith(b"100644 ")


def generated_only(repo: Path, name: str) -> bool:
    """Check both boundaries; staged human prose cannot hide behind an inverse edit."""
    if not git(repo, "ls-tree", "HEAD", "--", name).startswith(b"100644 "):
        return False
    head = git(repo, "show", "HEAD:" + name)
    index = git(repo, "show", ":" + name)
    working = (repo / name).read_bytes()
    if name.endswith("/epic.md"):
        pattern = rb"\*\*Status:\*\*[^\r\n]*(?:\r?\n|$)"
    elif name == "README.md":
        pattern = rb"\| *\[E[0-9]{4}[^\r\n]*\| *(?:\r?\n|$)"
    else:
        pattern = rb"\| *\[T[0-9]{4}[^\r\n]*\| *(?:\r?\n|$)"
    def generated_bytes(data: bytes) -> bytes:
        return b"".join(line for line in data.splitlines(keepends=True) if re.fullmatch(pattern, line))
    def remainder(data: bytes) -> bytes:
        return b"".join(line for line in data.splitlines(keepends=True) if not re.fullmatch(pattern, line))
    # Require generated lines to exist, not just an empty/no-diff non-text file.
    return bool(generated_bytes(head)) and remainder(head) == remainder(index) == remainder(working)


def classify(repo: Path):
    workspace = regular_path(repo, "AGENTS.md") and (repo / "epics").is_dir()
    for operation in OPERATIONS:
        path = Path(os.fsdecode(git(repo, "rev-parse", "--git-path", operation)).strip())
        if not path.is_absolute():
            path = repo / path
        if path.exists():
            raise ValueError("in-progress Git operation: " + operation + "; finish or resolve it first")
    for status, paths in status_entries(git(repo, "status", "--porcelain=v1", "-z", "--untracked-files=all")):
        name = paths[0]
        if "U" in status or status in ("AA", "DD"):
            category = "unmerged"
        elif status == "??":
            category = "untracked"
        elif any(((repo / path).exists() or (repo / path).is_symlink())
                 and not regular_path(repo, path) for path in paths):
            category = "unsafe-path"
        elif set(status) - set(" MA") or len(paths) != 1:
            category = "tracked-unclassified"
        elif workspace and TASK_STATE.fullmatch(name) and existing_packet(repo, name.rsplit("/", 1)[0]):
            category = "task-state"
        elif workspace and (name == "README.md" or EPIC_SUMMARY.fullmatch(name)) and generated_only(repo, name):
            category = "generated-summary"
        else:
            category = "tracked-unclassified"
        yield category, status, paths


def preflight(args) -> str:
    repo = Path(args.primary)
    check_write_paths(repo, Path(args.target), [Path(root) for root in args.write_root])
    entries = list(classify(repo))
    if not entries:
        return "clean"
    counts = Counter(category for category, _, _ in entries)
    print("WARN: primary dirt classification: " + ", ".join(f"{key}={value}" for key, value in sorted(counts.items())), file=sys.stderr)
    # Show refusals before tolerated paths so a large operational batch cannot
    # hide the actionable blocking category within the row budget.
    priority = {"unmerged": 0, "unsafe-path": 1, "tracked-unclassified": 2}
    entries.sort(key=lambda entry: priority.get(entry[0], 3))
    for category, status, paths in entries[:10]:
        escaped = json.dumps(paths, ensure_ascii=True)
        print(f"  {category} {status}: {escaped[:200]}", file=sys.stderr)
    if len(entries) > 10:
        print(f"  ... {len(entries) - 10} additional entries omitted", file=sys.stderr)
    if counts["unmerged"] or counts["unsafe-path"]:
        raise ValueError("unmerged index or unsafe tracked path; dirty override cannot bypass this gate")
    if counts["tracked-unclassified"] and not args.allow_dirty_primary:
        raise ValueError("primary checkout has uncommitted changes requiring explicit classification; resolve them or pass --allow-dirty-primary only for explained unrelated dirt")
    print("WARN: primary content/index preserved; feature checkout uses the committed base, not primary dirt", file=sys.stderr)
    return "explained dirt accepted" if counts["tracked-unclassified"] else "classified dirt accepted"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--primary", required=True)
    parser.add_argument("--target", required=True)
    parser.add_argument("--write-root", action="append", default=[])
    parser.add_argument("--allow-dirty-primary", action="store_true")
    try:
        print(preflight(parser.parse_args()))
    except (ValueError, OSError) as exc:
        print("ERROR: " + str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
