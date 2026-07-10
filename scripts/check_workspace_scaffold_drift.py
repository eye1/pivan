#!/usr/bin/env python3
"""Check app workspace scaffold files against a canonical km-repo-tasks checkout.

The check is intentionally scoped to reusable harness files that a fresh Pivan
workspace should inherit. Live workspace indexes, seeded E0001 fixtures, and
workspace-side extra files are reported as informational detail instead of
failures.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

REQUIRED_ROOT_FILES = {
    "AGENTS.md",
    ".gitignore",
    "docs/kanban.schema.json",
    "docs/kanban-json-schema.md",
}
REQUIRED_PREFIXES = (
    ".agents/",
    ".githooks/",
    "scripts/agent/",
    "scripts/bootstrap/",
    "scripts/ci/",
    "scripts/hygiene/",
)
INSPECTED_EXTRA_PREFIXES = (
    ".agents",
    ".githooks",
    "scripts/agent",
    "scripts/bootstrap",
    "scripts/ci",
    "scripts/hygiene",
    "docs/kanban.schema.json",
    "docs/kanban-json-schema.md",
)
INTENTIONAL_TEMPLATE_VARIANCE = (
    "README.md",
    "epics/E0001-harness-improvements/INDEX.md",
    "epics/E0001-harness-improvements/epic.md",
)


def rel_files(root: Path, paths: tuple[str, ...] | None = None) -> set[str]:
    if not root.exists():
        return set()
    if root.is_file():
        return {root.name}
    if paths is None:
        candidates = [root]
    else:
        candidates = [root / path for path in paths]
    files: set[str] = set()
    for candidate in candidates:
        if not candidate.exists():
            continue
        if candidate.is_file():
            files.add(candidate.relative_to(root).as_posix())
            continue
        files.update(
            path.relative_to(root).as_posix()
            for path in candidate.rglob("*")
            if path.is_file()
        )
    return files


def is_required(path: str) -> bool:
    return path in REQUIRED_ROOT_FILES or path.startswith(REQUIRED_PREFIXES)


def normalize_template_bytes(data: bytes) -> bytes:
    while data.endswith(b"\n\n"):
        data = data[:-1]
    return data


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--workspace-root",
        required=True,
        type=Path,
        help="Canonical km-repo-tasks workspace to compare against",
    )
    parser.add_argument(
        "--scaffold-root",
        type=Path,
        default=Path("src-tauri/workspace-scaffold"),
        help="Repo-local scaffold root (default: src-tauri/workspace-scaffold)",
    )
    args = parser.parse_args()

    scaffold = args.scaffold_root.resolve()
    workspace = args.workspace_root.resolve()
    inspected_paths = tuple(sorted(REQUIRED_ROOT_FILES)) + INSPECTED_EXTRA_PREFIXES
    scaffold_files = rel_files(scaffold, inspected_paths)
    workspace_files = rel_files(workspace, inspected_paths)
    required_scaffold = sorted(path for path in scaffold_files if is_required(path))

    missing_in_workspace: list[str] = []
    changed: list[str] = []
    missing_in_scaffold: list[str] = []
    for path in required_scaffold:
        scaffold_path = scaffold / path
        workspace_path = workspace / path
        if not workspace_path.is_file():
            missing_in_workspace.append(path)
        elif normalize_template_bytes(scaffold_path.read_bytes()) != normalize_template_bytes(
            workspace_path.read_bytes()
        ):
            changed.append(path)

    required_workspace = sorted(path for path in workspace_files if is_required(path))
    scaffold_required_set = set(required_scaffold)
    for path in required_workspace:
        if path not in scaffold_required_set:
            missing_in_scaffold.append(path)

    existing_intentional = [
        path
        for path in INTENTIONAL_TEMPLATE_VARIANCE
        if (scaffold / path).is_file() and (workspace / path).is_file()
    ]
    extras = sorted(
        path
        for prefix in INSPECTED_EXTRA_PREFIXES
        for path in workspace_files
        if path == prefix or path.startswith(f"{prefix}/")
    )
    extras = sorted(set(extras) - scaffold_required_set)

    print(f"scaffold required files checked: {len(required_scaffold)}")
    print(f"missing in workspace: {len(missing_in_workspace)}")
    print(f"changed required files: {len(changed)}")
    print(f"workspace-only required-scope files: {len(missing_in_scaffold)}")
    print(f"intentional fixture variance paths: {len(existing_intentional)}")
    print(f"workspace-side extra informational files: {len(extras)}")

    if changed:
        print("\nChanged required files:")
        for path in changed:
            print(f"- {path}")
    if missing_in_workspace:
        print("\nMissing required files in workspace:")
        for path in missing_in_workspace:
            print(f"- {path}")
    if missing_in_scaffold:
        print("\nRequired-scope workspace files missing from scaffold:")
        for path in missing_in_scaffold[:40]:
            print(f"- {path}")
        if len(missing_in_scaffold) > 40:
            print(f"- … +{len(missing_in_scaffold) - 40} more")
    if existing_intentional:
        print("\nIntentional scaffold fixture/live workspace variance (not failures):")
        for path in existing_intentional:
            print(f"- {path}")
    if extras:
        print("\nWorkspace-side extras ignored as informational (sample):")
        for path in extras[:20]:
            print(f"- {path}")
        if len(extras) > 20:
            print(f"- … +{len(extras) - 20} more")

    if missing_in_workspace or changed or missing_in_scaffold:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
