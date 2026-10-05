#!/usr/bin/env python3
"""Check app workspace scaffold files against a canonical Pivan workspace checkout.

The check uses the explicit scaffold ownership manifest. Only scaffold-owned
files are required byte-for-byte drift inputs; mutable seeds and workspace-owned
additions are reported as informational detail instead of failures.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path, PurePosixPath

INSPECTED_EXTRA_PREFIXES = (
    ".agents",
    ".githooks",
)
INTENTIONAL_TEMPLATE_VARIANCE = (
    "README.md",
    "epics/E0001-harness-improvements/INDEX.md",
    "epics/E0001-harness-improvements/epic.md",
)
OWNERSHIP_MANIFEST = "scaffold-ownership.json"
VALID_OWNERSHIPS = {"scaffold-owned", "workspace-mutable-seed"}


def validate_manifest_path(path: str) -> str | None:
    if not path or path.startswith("/") or "\\" in path:
        return "path must be non-empty, relative, and use / separators"
    parsed = PurePosixPath(path)
    if any(part in {"", ".", ".."} for part in parsed.parts):
        return "path must not contain empty, current, or parent components"
    return None


def load_ownership_manifest(scaffold: Path) -> dict[str, str]:
    manifest_path = scaffold / OWNERSHIP_MANIFEST
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise SystemExit(f"{manifest_path}: failed to read ownership manifest: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise SystemExit(f"{manifest_path}: invalid JSON: {exc}") from exc

    if manifest.get("schemaVersion") != 1:
        raise SystemExit(f"{manifest_path}: unsupported schemaVersion {manifest.get('schemaVersion')!r}; expected 1")
    files = manifest.get("files")
    if not isinstance(files, list):
        raise SystemExit(f"{manifest_path}: files must be a list")

    ownership: dict[str, str] = {}
    for index, record in enumerate(files):
        if not isinstance(record, dict):
            raise SystemExit(f"{manifest_path}: files[{index}] must be an object")
        path = record.get("path")
        value = record.get("ownership")
        if not isinstance(path, str):
            raise SystemExit(f"{manifest_path}: files[{index}].path must be a string")
        reason = validate_manifest_path(path)
        if reason:
            raise SystemExit(f"{manifest_path}: files[{index}].path {path!r}: {reason}")
        if path == OWNERSHIP_MANIFEST:
            raise SystemExit(f"{manifest_path}: manifest must not classify itself")
        if value not in VALID_OWNERSHIPS:
            raise SystemExit(f"{manifest_path}: {path}: invalid ownership {value!r}")
        if path in ownership:
            raise SystemExit(f"{manifest_path}: duplicate path {path}")
        ownership[path] = value

    embedded = rel_files(scaffold) - {OWNERSHIP_MANIFEST}
    missing = sorted(embedded - set(ownership))
    stale = sorted(set(ownership) - embedded)
    if missing:
        raise SystemExit(f"{manifest_path}: embedded files missing ownership records: {', '.join(missing[:20])}")
    if stale:
        raise SystemExit(f"{manifest_path}: stale ownership records: {', '.join(stale[:20])}")
    return ownership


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


def normalize_template_bytes(data: bytes) -> bytes:
    while data.endswith(b"\n\n"):
        data = data[:-1]
    return data


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check-manifest", action="store_true", help="Validate embedded paths/ownership only, without a workspace comparison")
    mode.add_argument(
        "--workspace-root",
        type=Path,
        help="Canonical Pivan workspace to compare against",
    )
    parser.add_argument(
        "--scaffold-root",
        type=Path,
        default=Path("src-tauri/workspace-scaffold"),
        help="Repo-local scaffold root (default: src-tauri/workspace-scaffold)",
    )
    args = parser.parse_args()

    scaffold = args.scaffold_root.resolve()
    ownership = load_ownership_manifest(scaffold)
    if args.check_manifest:
        print(f"scaffold ownership valid: {len(ownership)} embedded files classified")
        return 0
    workspace = args.workspace_root.resolve()
    inspected_paths = INSPECTED_EXTRA_PREFIXES
    workspace_files = rel_files(workspace, inspected_paths)
    scaffold_owned = sorted(path for path, role in ownership.items() if role == "scaffold-owned")
    mutable_seeds = sorted(path for path, role in ownership.items() if role == "workspace-mutable-seed")

    missing_in_workspace: list[str] = []
    changed: list[str] = []
    for path in scaffold_owned:
        scaffold_path = scaffold / path
        workspace_path = workspace / path
        if not workspace_path.is_file():
            missing_in_workspace.append(path)
        elif normalize_template_bytes(scaffold_path.read_bytes()) != normalize_template_bytes(
            workspace_path.read_bytes()
        ):
            changed.append(path)

    existing_intentional = [
        path
        for path in INTENTIONAL_TEMPLATE_VARIANCE
        if (scaffold / path).is_file() and (workspace / path).is_file()
    ]
    embedded = set(ownership)
    extras = sorted(
        path
        for prefix in INSPECTED_EXTRA_PREFIXES
        for path in workspace_files
        if path == prefix or path.startswith(f"{prefix}/")
    )
    extras = sorted(set(extras) - embedded)

    print(f"scaffold owned files checked: {len(scaffold_owned)}")
    print(f"mutable workspace seeds classified: {len(mutable_seeds)}")
    print(f"missing scaffold-owned files in workspace: {len(missing_in_workspace)}")
    print(f"changed scaffold-owned files: {len(changed)}")
    print(f"intentional fixture variance paths: {len(existing_intentional)}")
    print(f"workspace-side extra informational files: {len(extras)}")

    if changed:
        print("\nChanged scaffold-owned files:")
        for path in changed:
            print(f"- {path}")
    if missing_in_workspace:
        print("\nMissing scaffold-owned files in workspace:")
        for path in missing_in_workspace:
            print(f"- {path}")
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

    if missing_in_workspace or changed:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
