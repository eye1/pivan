#!/usr/bin/env python3
"""Fail-closed CI path classification for routine GitHub Actions pushes."""

from __future__ import annotations

import argparse
from dataclasses import dataclass, replace
import json
import os
import re
import subprocess
from pathlib import Path
from typing import Callable, Iterable


@dataclass(frozen=True)
class CiClassification:
    files: list[str]
    full_ci: bool
    docs_only: bool
    release_notes_changed: bool
    node_ci: bool
    rust_ci: bool
    harness_ci: bool
    reason: str
    release_metadata_only: bool = False

    def as_github_outputs(self) -> dict[str, str]:
        def truth(value: bool) -> str:
            return "true" if value else "false"

        return {
            "full_ci": truth(self.full_ci),
            "docs_only": truth(self.docs_only),
            "release_notes_changed": truth(self.release_notes_changed),
            "node_ci": truth(self.node_ci),
            "rust_ci": truth(self.rust_ci),
            "harness_ci": truth(self.harness_ci),
            "scaffold_changed": truth(has_scaffold_changes(self.files)),
            "release_metadata_only": truth(self.release_metadata_only),
        }


def normalize_paths(paths: Iterable[str]) -> list[str]:
    normalized: set[str] = set()
    for raw in paths:
        path = raw.strip().replace("\\", "/")
        while path.startswith("./"):
            path = path[2:]
        if path and not path.startswith("/"):
            normalized.add(path)
    return sorted(normalized)


def is_docs_or_release_asset(path: str) -> bool:
    return (
        path.endswith(".md")
        or path.startswith("docs/")
        or path.startswith("release-notes/")
        or path.startswith(".github/pr-assets/")
    )


def has_scaffold_changes(paths: Iterable[str]) -> bool:
    return any(path.startswith("src-tauri/workspace-scaffold/") for path in paths)


def is_frontend_path(path: str) -> bool:
    return path.startswith("src/") or path in {
        # Exact script ownership exceptions are shared with local CI.
        "scripts/coverage.sh",
        "index.html",
        "vite.config.ts",
        "vitest.config.ts",
        "eslint.config.js",
        "tsconfig.json",
        "tsconfig.app.json",
        "tsconfig.node.json",
    }


def is_rust_path(path: str) -> bool:
    return path.startswith("src-tauri/") or path in {
        "scripts/check-rust-backend-guardrails.py",
        "scripts/tests/test_rust_backend_guardrails.py",
    }


def is_harness_path(path: str) -> bool:
    return path.startswith("tools/pivan-harness/") or path == "scripts/task_worktree.sh"


def classify_paths(paths: Iterable[str]) -> CiClassification:
    files = normalize_paths(paths)
    release_notes_changed = any(path.startswith("release-notes/") for path in files)

    if not files:
        return CiClassification(
            files=files,
            full_ci=True,
            docs_only=False,
            release_notes_changed=False,
            node_ci=True,
            rust_ci=True,
            harness_ci=True,
            reason="No changed files detected; fail closed to all heavyweight CI jobs.",
        )

    docs_only = all(is_docs_or_release_asset(path) for path in files)
    if docs_only:
        if release_notes_changed:
            reason = "All changed paths are docs/release-note allowlisted; run release-note validation and skip heavyweight CI jobs."
        else:
            reason = "All changed paths are docs/pr-asset allowlisted; skip heavyweight CI jobs."
        return CiClassification(
            files=files,
            full_ci=False,
            docs_only=True,
            release_notes_changed=release_notes_changed,
            node_ci=False,
            rust_ci=False,
            harness_ci=False,
            reason=reason,
        )

    # Neutral inputs never add domains, including when their prefix is source-owned.
    source_files = [path for path in files if not is_docs_or_release_asset(path)]
    frontend = [path for path in source_files if is_frontend_path(path)]
    rust = [path for path in source_files if is_rust_path(path)]
    harness = [path for path in source_files if is_harness_path(path)]
    recognized = set(frontend + rust + harness)
    ambiguous = [path for path in files if path not in recognized and not is_docs_or_release_asset(path)]

    if ambiguous:
        return CiClassification(
            files=files,
            full_ci=True,
            docs_only=False,
            release_notes_changed=release_notes_changed,
            node_ci=True,
            rust_ci=True,
            harness_ci=True,
            reason=(
                "At least one changed path is workflow, dependency/config, script, asset, or otherwise outside the "
                f"narrow frontend/Rust/harness allowlists; fail closed to all heavyweight CI jobs: {', '.join(ambiguous)}"
            ),
        )

    selected: list[str] = []
    if frontend:
        selected.append("Node/frontend")
    if rust:
        selected.append("Rust")
    if harness:
        selected.append("harness tooling")

    return CiClassification(
        files=files,
        full_ci=True,
        docs_only=False,
        release_notes_changed=release_notes_changed,
        node_ci=bool(frontend),
        rust_ci=bool(rust),
        harness_ci=bool(harness),
        reason=(
            "Changed paths match narrow allowlists; run only the relevant heavyweight jobs: "
            + ", ".join(selected)
            + ". Ambiguous or mixed config/workflow changes still fail closed to all jobs."
        ),
    )


def fail_closed(files: Iterable[str], reason: str) -> CiClassification:
    normalized = normalize_paths(files)
    return CiClassification(
        files=normalized,
        full_ci=True,
        docs_only=False,
        release_notes_changed=any(path.startswith("release-notes/") for path in normalized),
        node_ci=True,
        rust_ci=True,
        harness_ci=True,
        reason=reason,
    )


# An inert immutable-tree interface shared by hosted Git and packaged provider
# adapters. No repository code is fetched/executed to prove this exception.
VERSION_FILES = frozenset(("package.json", "package-lock.json", "src-tauri/tauri.conf.json",
                           "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"))
MAX_METADATA_BYTES = 4 * 1024 * 1024
Tree = dict[str, tuple[str, str]]  # path -> (Git mode, blob identity)


def release_note_path(path: str) -> bool:
    return path == "RELEASE_NOTES.md" or (path.startswith("release-notes/") and path.endswith(".md"))


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def reject_json_constant(value):
    raise ValueError("non-finite JSON")


def masked_version(path: str, text: str):
    """Return owned versions and the remainder; ambiguous formats never certify."""
    if path.endswith(".json"):
        data = json.loads(text, object_pairs_hook=unique_object,
                          parse_constant=reject_json_constant)
        versions = [data["version"]]
        data["version"] = None
        if path == "package-lock.json":
            versions.append(data["packages"][""]["version"])
            data["packages"][""]["version"] = None
        return versions, json.dumps(data, sort_keys=True, ensure_ascii=True, allow_nan=False)
    # Python <3.11 remains supported for ordinary path classification, but cannot
    # claim this shortcut without the standard-library TOML validator.
    import tomllib
    data = tomllib.loads(text)
    if path.endswith("Cargo.toml"):
        package = data["package"]
        if package["name"] != "pivan":
            raise ValueError("unexpected app package")
        version = package["version"]
        sections = list(re.finditer(r"(?m)^\[package\][ \t]*(?:#.*)?\r?$", text))
    else:
        packages = data["package"]
        if not isinstance(packages, list) or any(not isinstance(package, dict) for package in packages):
            raise ValueError("invalid Cargo package array")
        owned = [package for package in packages if package.get("name") == "pivan"]
        identities = [(package.get("name"), package.get("version"), package.get("source")) for package in packages]
        if len(owned) != 1 or len(set(identities)) != len(identities):
            raise ValueError("ambiguous Cargo package identity")
        version = owned[0]["version"]
        sections = [match for match in re.finditer(r"(?m)^\[\[package\]\][ \t]*(?:#.*)?\r?$", text)
                    if re.search(r'(?m)^name[ \t]*=[ \t]*"pivan"[ \t]*(?:#.*)?\r?$',
                                 text[match.end():next_section(text, match.end())])]
    if len(sections) != 1:
        raise ValueError("unsupported owned TOML section")
    start = sections[0].end()
    end = next_section(text, start)
    section = text[start:end]
    matches = list(re.finditer(r'(?m)^(version[ \t]*=[ \t]*)"([^"\n]+)"([ \t]*(?:#.*)?\r?)$', section))
    if len(matches) != 1 or matches[0][2] != version:
        raise ValueError("unsupported owned TOML version")
    match = matches[0]
    masked = text[:start + match.start(2)] + "<app-version>" + text[start + match.end(2):]
    return [version], masked


def next_section(text: str, start: int) -> int:
    match = re.search(r"(?m)^\[", text[start:])
    return start + match.start() if match else len(text)


def version_snapshot(tree: Tree, read_blob: Callable[[str], str]):
    versions, masked = [], {}
    for path in sorted(VERSION_FILES):
        if path not in tree or tree[path][0] != "100644":
            raise ValueError("missing or non-regular version mirror")
        values, masked[path] = masked_version(path, read_blob(tree[path][1]))
        versions.extend(values)
    if (not versions or any(not isinstance(value, str) or not re.fullmatch(
            r"(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)", value) for value in versions)
            or len(set(versions)) != 1):
        raise ValueError("invalid or inconsistent all-five version mirrors")
    return tuple(map(int, versions[0].split("."))), masked


def classify_trees(old: Tree, new: Tree, read_blob: Callable[[str], str]) -> CiClassification:
    paths = sorted(path for path in old.keys() | new.keys() if old.get(path) != new.get(path))
    normal = classify_paths(paths)
    if not VERSION_FILES <= set(paths) or any(path not in VERSION_FILES and not release_note_path(path) for path in paths):
        return normal
    for path in paths:
        before, after = old.get(path), new.get(path)
        if (path in VERSION_FILES and (not before or not after)
                or any(entry and entry[0] != "100644" for entry in (before, after))):
            return replace(normal, reason="Release metadata proof rejected: added/deleted/renamed or non-regular metadata; normal CI.")
    # Invalid candidate mirrors are a fatal lightweight check, not a silent green
    # certification or a promise that an unrelated heavyweight test checks locks.
    try:
        old_version, old_masked = version_snapshot(old, read_blob)
        new_version, new_masked = version_snapshot(new, read_blob)
    except (KeyError, TypeError, ImportError, ValueError) as exc:
        raise ValueError("release metadata mirror check failed: " + type(exc).__name__) from exc
    if old_masked != new_masked or new_version <= old_version:
        return replace(normal, reason="Release metadata proof rejected: substantive content or non-increasing version; normal CI.")
    return CiClassification(paths, False, False, normal.release_notes_changed, False, False, False,
                            "Content-proven release metadata only; all five version mirrors agree; skip heavyweight CI.", True)


def git_output(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, text=True, encoding="utf-8",
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60).stdout


def git_tree(revision: str) -> Tree:
    # NUL records preserve unusual names; modes and both sides preserve type,
    # deletion and rename effects without path normalization or rename heuristics.
    raw = git_output("ls-tree", "-rz", "--full-tree", revision)
    result = {}
    for record in raw.split("\0"):
        if not record:
            continue
        meta, path = record.split("\t", 1)
        mode, kind, sha = meta.split()
        if path in result or kind not in {"blob", "commit"}:
            raise ValueError("malformed Git tree")
        result[path] = (mode, sha)
    return result


def git_blob(sha: str) -> str:
    if not 0 < int(git_output("cat-file", "-s", sha)) <= MAX_METADATA_BYTES:
        raise ValueError("metadata blob exceeds supported bound")
    # Decode bytes directly: text-mode subprocess newline conversion must not
    # erase otherwise substantive TOML CRLF/line-ending changes.
    return subprocess.run(["git", "cat-file", "blob", sha], check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, timeout=60).stdout.decode("utf-8")


def classify_push(before: str, after: str, ref: str) -> tuple[CiClassification, str]:
    if not re.fullmatch(r"[0-9a-f]{40}", after):
        raise ValueError("unusable head SHA")
    if ref != "refs/heads/main":
        git_output("fetch", "--no-tags", "origin", "main")
        base = git_output("merge-base", "origin/main", after).strip()
    else:
        base = before
    if not re.fullmatch(r"[0-9a-f]{40}", base or "") or set(base) == {"0"}:
        raise ValueError("unusable base SHA")
    return classify_trees(git_tree(base), git_tree(after), git_blob), base


def write_github_outputs(classification: CiClassification, output_path: Path, summary_path: Path) -> None:
    with output_path.open("a", encoding="utf-8") as output:
        for key, value in classification.as_github_outputs().items():
            output.write(f"{key}={value}\n")

    with summary_path.open("a", encoding="utf-8") as summary:
        summary.write("### CI path classification\n\n")
        summary.write(f"- Full CI: `{'yes' if classification.full_ci else 'no'}`\n")
        summary.write(f"- Docs/release-note only: `{'yes' if classification.docs_only else 'no'}`\n")
        summary.write(f"- Release notes changed: `{'yes' if classification.release_notes_changed else 'no'}`\n")
        summary.write(f"- Node/frontend jobs: `{'yes' if classification.node_ci else 'no'}`\n")
        summary.write(f"- Rust jobs: `{'yes' if classification.rust_ci else 'no'}`\n")
        summary.write(f"- Harness tooling job: `{'yes' if classification.harness_ci else 'no'}`\n")
        summary.write(f"- Release metadata only (all-five mirrors checked): `{classification.release_metadata_only}`\n")
        summary.write(f"- Reason: {classification.reason}\n")
        if classification.files:
            summary.write("\nChanged files:\n")
            for path in classification.files:
                summary.write(f"- `{path}`\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="*", help="Changed files to classify")
    parser.add_argument("--push", action="store_true", help="Classify exact BEFORE/AFTER/REF Git inputs, including content proof")
    parser.add_argument("--github-output", type=Path, help="Append GitHub Actions outputs to this file")
    parser.add_argument("--summary", type=Path, help="Append a GitHub Actions step summary to this file")
    args = parser.parse_args()

    status = 0
    classification = classify_paths(args.files)
    if args.push:
        try:
            classification, base = classify_push(os.environ.get("BEFORE", ""), os.environ.get("AFTER", ""), os.environ.get("REF", ""))
            print(f"CI comparison: {base}..{os.environ.get('AFTER', '')}")
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            classification = fail_closed([], "Git/content proof unavailable: " + type(exc).__name__ + "; fail closed to all domains.")
            # Unknown discovery cannot prove conditional note/ownership scope
            # either. Fail the required lightweight job; never emit a green
            # classifier while silently dropping those checks.
            status = 1
    if args.github_output and args.summary:
        write_github_outputs(classification, args.github_output, args.summary)
    else:
        for key, value in classification.as_github_outputs().items():
            print(f"{key}={value}")
        print(f"reason={classification.reason}")
    return status


if __name__ == "__main__":
    raise SystemExit(main())
