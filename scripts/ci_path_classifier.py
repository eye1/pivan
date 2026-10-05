#!/usr/bin/env python3
"""Fail-closed CI path classification for routine GitHub Actions pushes."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable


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
        summary.write(f"- Reason: {classification.reason}\n")
        if classification.files:
            summary.write("\nChanged files:\n")
            for path in classification.files:
                summary.write(f"- `{path}`\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("files", nargs="*", help="Changed files to classify")
    parser.add_argument("--github-output", type=Path, help="Append GitHub Actions outputs to this file")
    parser.add_argument("--summary", type=Path, help="Append a GitHub Actions step summary to this file")
    args = parser.parse_args()

    classification = classify_paths(args.files)
    if args.github_output and args.summary:
        write_github_outputs(classification, args.github_output, args.summary)
    else:
        for key, value in classification.as_github_outputs().items():
            print(f"{key}={value}")
        print(f"reason={classification.reason}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
