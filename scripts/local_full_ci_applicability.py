#!/usr/bin/env python3
"""Decide the change-aware local CI profile for Pivan task branches."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

sys.dont_write_bytecode = True

from scripts.ci_path_classifier import (
    has_scaffold_changes,
    is_docs_or_release_asset,
    is_frontend_path,
    is_harness_path,
    is_rust_path,
    normalize_paths,
)
from scripts.doc_test_inputs import DOMAINS, registered_input_domains

LOCAL_DOMAIN = {"node": "frontend", "rust": "rust", "harness": "harness"}

FINAL_STAGES = {
    "none": (),
    "exempt": ("Release-note fragments",),
    "frontend": (
        "No code comments",
        "Tool availability",
        "npm dependencies",
        "Version consistency",
        "JavaScript format",
        "ESLint",
        "TypeScript/Vite build",
        "Frontend tests (uninstrumented)",
        "Dead code check (knip)",
        "Release-note fragments",
    ),
    "rust": (
        "No code comments",
        "Rust final prerequisites",
        "Tool availability",
        "Rust format",
        "Rust backend guardrails",
        "Rust clippy",
        "Rust build",
        "Rust tests",
        "cargo-udeps",
        "Release-note fragments",
    ),
    "harness": (
        "No code comments",
        "Portable harness prerequisites",
        "Tool availability",
        "Portable harness tests",
        "Bash 3.2 compatibility",
        "Source CLI diagnostics",
        "Release-note fragments",
    ),
    "full": (
        "No code comments",
        "Portable harness prerequisites",
        "Rust final prerequisites",
        "Tool availability",
        "npm dependencies",
        "Rust format",
        "Rust backend guardrails",
        "Version consistency",
        "JavaScript format",
        "ESLint",
        "TypeScript/Vite build",
        "Frontend tests (uninstrumented)",
        "Dead code check (knip)",
        "Release-note fragments",
        "Portable harness tests",
        "Bash 3.2 compatibility",
        "Source CLI diagnostics",
        "Rust clippy",
        "Rust build",
        "Rust tests",
        "cargo-udeps",
        "Tauri app build (no raw DMG)",
    ),
}

FAST_STAGES = {
    "none": (),
    "exempt": ("Release-note fragments",),
    "frontend": (
        "No code comments",
        "Tool availability",
        "npm dependencies",
        "Version consistency",
        "JavaScript format",
        "ESLint",
        "TypeScript/Vite build",
        "Release-note fragments",
    ),
    "rust": (
        "No code comments",
        "Tool availability",
        "Rust format",
        "Rust backend guardrails",
        "Release-note fragments",
    ),
    "harness": (
        "No code comments",
        "Tool availability",
        "Bash 3.2 compatibility",
        "Source CLI diagnostics",
        "Release-note fragments",
    ),
    "full": (
        "No code comments",
        "Tool availability",
        "npm dependencies",
        "Version consistency",
        "JavaScript format",
        "ESLint",
        "TypeScript/Vite build",
        "Release-note fragments",
        "Bash 3.2 compatibility",
        "Source CLI diagnostics",
        "Rust format",
        "Rust backend guardrails",
    ),
}


@dataclass(frozen=True)
class LocalCiDecision:
    required: bool
    profile: str
    domains: tuple[str, ...]
    reason: str
    files: tuple[str, ...]
    release_notes_changed: bool = False
    classification_failed: bool = False

    @property
    def app_build_required(self) -> bool:
        return self.profile == "full" or any(is_app_assembly_input(path) for path in self.files)

    def stages_for(self, tier: str) -> tuple[str, ...]:
        stages = FAST_STAGES[self.profile] if tier == "fast" else FINAL_STAGES[self.profile]
        if tier == "final" and self.app_build_required and self.profile != "full":
            if "npm dependencies" not in stages:
                index = stages.index("Tool availability") + 1
                stages = stages[:index] + ("npm dependencies",) + stages[index:]
            stages += ("Tauri app build (no raw DMG)",)
        if tier == "final" and self.required:
            stages = ("Python dead code", "Python correctness lint") + stages
        if self.profile != "none":
            stages = ("ADR code locations", "Harness layers", "Production file sizes", "Doc budgets", "Markdown links",
                      "Doc test inputs") + stages
        return (("Scaffold ownership",) + stages) if has_scaffold_changes(self.files) else stages

    def to_payload(self, tier: str) -> dict[str, object]:
        return {
            "required": self.required,
            "applicable": self.required,
            "tier": tier,
            "profile": self.profile,
            "domains": list(self.domains),
            "reason": self.reason,
            "files": list(self.files),
            "release_notes_changed": self.release_notes_changed,
            "classification_failed": self.classification_failed,
            "scaffold_changed": has_scaffold_changes(self.files),
            "app_build_required": tier == "final" and self.app_build_required,
            "stages": list(self.stages_for(tier)),
        }


def is_app_assembly_input(path: str) -> bool:
    if path.startswith(("src-tauri/harness-skills/", "src-tauri/bundled-pi-cli/",
                        "src-tauri/icons/", "public/")):
        return True
    if is_docs_or_release_asset(path):
        return False
    if path.startswith("src-tauri/"):
        if (path.startswith(("src-tauri/crates/", "src-tauri/tests/"))
                and path.endswith(".rs") and not path.endswith("/build.rs")):
            return False
        return True
    return path in {"index.html", "vite.config.ts", "tsconfig.json",
                    "tsconfig.app.json", "tsconfig.node.json",
                    "scripts/prepare-bundled-pi-cli.sh", "scripts/prepare-bundled-node.sh"}


def is_neutral_path(path: str) -> bool:
    return is_docs_or_release_asset(path) and not is_app_assembly_input(path)


def _domains_for(path: str) -> set[str]:
    if is_neutral_path(path):
        return set()
    return {domain for domain, matches in (("frontend", is_frontend_path), ("rust", is_rust_path),
                                            ("harness", is_harness_path)) if matches(path)}


def evaluate(paths: Iterable[str]) -> LocalCiDecision:
    files = tuple(normalize_paths(paths))
    release_notes_changed = any(path.startswith("release-notes/") for path in files)

    if not files:
        return LocalCiDecision(
            required=False,
            profile="none",
            domains=(),
            reason="no changed files supplied; local CI profile is not applicable",
            files=files,
            release_notes_changed=release_notes_changed,
        )

    try:
        test_domains = registered_input_domains(files)
    except ValueError as exc:
        return LocalCiDecision(
            required=True, profile="full", domains=tuple(sorted(LOCAL_DOMAIN[domain] for domain in DOMAINS)),
            reason=f"test input routing unavailable ({exc}); validate all domains",
            files=files, release_notes_changed=release_notes_changed, classification_failed=True,
        )

    source_domains = {path: _domains_for(path) for path in files}
    by_path = {path: source_domains[path] | {LOCAL_DOMAIN[domain] for domain in test_domains.get(path, ())}
               for path in files}
    if all(is_neutral_path(path) and not by_path[path] for path in files):
        return LocalCiDecision(
            required=False,
            profile="exempt",
            domains=(),
            reason="all changed paths are docs, release-note fragments, or PR smoke assets",
            files=files,
            release_notes_changed=release_notes_changed,
        )

    domains = sorted(set().union(*by_path.values()))
    ambiguous = [path for path in files if not is_neutral_path(path) and not source_domains[path]]

    if ambiguous:
        return LocalCiDecision(
            required=True,
            profile="full",
            domains=tuple(domains),
            reason=(
                "at least one changed path is dependency, workflow/build/config, script, asset, "
                f"or otherwise outside the narrow local allowlists; fail closed to the complete non-coverage profile: {', '.join(ambiguous)}"
            ),
            files=files,
            release_notes_changed=release_notes_changed,
        )

    if len(domains) == 1:
        domain = domains[0]
        label = {"frontend": "Node/frontend", "rust": "Rust", "harness": "portable harness"}[domain]
        return LocalCiDecision(
            required=True,
            profile=domain,
            domains=(domain,),
            reason=f"changed paths match the narrow {label} local profile; neutral docs/release-note paths do not broaden scope",
            files=files,
            release_notes_changed=release_notes_changed,
        )

    return LocalCiDecision(
        required=True,
        profile="full",
        domains=tuple(domains),
        reason="changed paths span multiple heavyweight domains; fail closed to the complete non-coverage profile",
        files=files,
        release_notes_changed=release_notes_changed,
    )


def fail_closed(reason: str) -> LocalCiDecision:
    return LocalCiDecision(
        required=True,
        profile="full",
        domains=(),
        reason=f"could not determine changed paths ({reason}); fail closed to the complete non-coverage profile",
        files=tuple(),
        classification_failed=True,
    )


def changed_paths_from_git(base: str, head: str) -> tuple[list[str], str | None]:
    commands = [
        ["git", "diff", "--no-renames", "--name-only", f"{base}...{head}"],
        ["git", "diff", "--no-renames", "--name-only", "--cached"],
        ["git", "diff", "--no-renames", "--name-only"],
        ["git", "ls-files", "--others", "--exclude-standard"],
    ]
    files: set[str] = set()
    for command in commands:
        result = subprocess.run(
            command,
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if result.returncode != 0:
            return [], result.stderr.strip() or f"{' '.join(command)} failed"
        files.update(line for line in result.stdout.splitlines() if line)
    return sorted(files), None


def print_text(payload: dict[str, object]) -> None:
    print(f"required={'true' if payload['required'] else 'false'}")
    print(f"applicable={'true' if payload['applicable'] else 'false'}")
    print(f"tier={payload['tier']}")
    print(f"profile={payload['profile']}")
    domains = payload["domains"]
    if domains:
        print("domains=" + ",".join(str(domain) for domain in domains))
    else:
        print("domains=")
    print(f"release_notes_changed={'true' if payload['release_notes_changed'] else 'false'}")
    print(f"classification_failed={'true' if payload['classification_failed'] else 'false'}")
    print(f"scaffold_changed={'true' if payload['scaffold_changed'] else 'false'}")
    print(f"app_build_required={'true' if payload['app_build_required'] else 'false'}")
    print(f"reason={payload['reason']}")
    stages = payload["stages"]
    if stages:
        print("stages:")
        for stage in stages:
            print(f"- {stage}")
    files = payload["files"]
    if files:
        print("files:")
        for path in files:
            print(f"- {path}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="*", help="Changed paths to evaluate; defaults to git diff BASE...HEAD plus local changes")
    parser.add_argument("--base", default="origin/main", help="Base ref for diff mode (default: origin/main)")
    parser.add_argument("--head", default="HEAD", help="Head ref for diff mode (default: HEAD)")
    parser.add_argument("--tier", choices=("fast", "final"), default="final", help="Local CI tier to describe (default: final)")
    parser.add_argument("--json", action="store_true", help="Print JSON instead of shell-friendly text")
    args = parser.parse_args(argv)

    paths = list(args.paths)
    diff_error: str | None = None
    if not paths:
        paths, diff_error = changed_paths_from_git(args.base, args.head)

    decision = fail_closed(diff_error) if diff_error else evaluate(paths)
    payload = decision.to_payload(args.tier)
    if args.json:
        print(json.dumps(payload, sort_keys=True))
    else:
        print_text(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
