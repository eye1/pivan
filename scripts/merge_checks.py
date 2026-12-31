#!/usr/bin/env python3
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Callable

PASSED, FOUND, NOT_RUN = 0, 1, 3
NOT_STARTED = {126, 127}
CHECK_SECONDS = 45
SOURCE_ENV = "PIVAN_MERGE_SOURCE"
CACHE_DIRECTORIES = {".cache", ".tmp", ".vite", ".vite-temp"}
MANIFEST_PATH = "src-tauri/Cargo.toml"
SETUP = "(see docs/contributor-setup.md#prepare-a-checkout)"
NPM_SETUP = f"Run npm ci --no-audit --no-fund {SETUP}."


@dataclass(frozen=True)
class Check:
    label: str
    commands: tuple[tuple[str, ...], ...]
    select: str | None = None
    unavailable: Callable[[bool], str | None] = lambda merge: None
    failure: str = ""
    quiet: bool = False
    required: bool = False


@dataclass(frozen=True)
class Outcome:
    status: int
    stdout: str = ""
    stderr: str = ""
    reason: str = ""


def succeeds(*argv):
    try:
        return subprocess.run(argv, capture_output=True, check=False, timeout=CHECK_SECONDS).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def pinned(requirements):
    match = re.search(r"^\w+==([0-9.]+)", Path(requirements).read_text(), re.MULTILINE)
    return match[1] if match else None


def python_tool(module, requirements, label, merge):
    probe = f"import {module}"
    if merge:
        probe += f"; from importlib.metadata import version; assert version('{module}') == '{pinned(requirements)}'"
    if succeeds("python3", "-I", "-c", probe):
        return None
    state = "is not importable at the pinned version" if merge else "is not importable"
    return (f"Skipping {label}: {module.title()} {state}. Install with python3 -m pip install "
            f"--only-binary=:all: --no-deps -r {requirements} {SETUP}.")


def no_merge_base(merge):
    if succeeds("git", "merge-base", "origin/main", "HEAD"):
        return None
    return ("Skipping script test enrollment: no merge base with origin/main. "
            "Run git fetch origin and make sure this checkout has main history.")


def no_frontend(merge):
    if shutil.which("node") and succeeds("node", "-e", 'require.resolve("typescript")'):
        return None
    return f"Skipping frontend size records: Node or the frontend dependencies are not installed. {NPM_SETUP}"


def no_knip(merge):
    locked = ('const installed = require("./node_modules/knip/package.json").version;'
              'const locked = require("./package-lock.json").packages["node_modules/knip"].version;'
              'process.exitCode = Number(installed !== locked);')
    if shutil.which("npx") and os.access("node_modules/.bin/knip", os.X_OK) and succeeds("node", "-e", locked):
        return None
    return f"Skipping production Knip: Node/npm or the lockfile-pinned Knip is not installed. {NPM_SETUP}"


def no_rustfmt(merge):
    if succeeds("cargo", "fmt", "--version"):
        return None
    return ("Cannot check Rust formatting: the Rust/rustfmt toolchain is unavailable. "
            f"Run rustup toolchain install from the checkout {SETUP}.")


def no_cargo(merge):
    if not merge or succeeds("cargo", "--version"):
        return None
    return f"Skipping Rust backend guardrails: the Rust toolchain is unavailable. Run rustup toolchain install {SETUP}."


def script(name, *args):
    return ("python3", f"scripts/{name}", *args)


def guard(name):
    return f"{name} check failed; fix the findings above before pushing."


CHECKS = (
    Check("code comments", (script("check_no_comments.py"),)),
    Check("ADR code locations", (script("check_adr_code_locations.py"),)),
    Check("harness layers", (script("check_harness_layers.py"),)),
    Check("production file sizes", (script("check_production_file_sizes.py"),)),
    Check("document budgets", (script("check_doc_budgets.py"),)),
    Check("Markdown links", (script("check_markdown_links.py"),)),
    Check("Python lint", (script("check_python_lint.py"),),
          unavailable=lambda merge: python_tool("ruff", "scripts/python-lint-requirements.txt", "Python lint", merge)),
    Check("nightly macOS selection",
          (("python3", "-B", "-m", "unittest", "scripts.tests.test_nightly_macos_gate."
            "SelectionContractTests.test_selected_files_exist_and_cfg_owners_are_listed"),),
          select="macos-selection",
          failure=guard("Nightly macOS selection (update RUST_CFG_OWNERS in scripts/nightly_macos_selection.py)")),
    Check("release-note fragments", (script("collect_release_note_fragments.py", "--check"),),
          select="release-notes", failure=guard("Release-note fragments")),
    Check("script test enrollment", (script("check_script_test_enrollment.py"),),
          select="script-enrollment", unavailable=no_merge_base, failure=guard("Script test enrollment")),
    Check("test-input registry", (script("check_doc_test_inputs.py"),),
          select="test-inputs", failure=guard("Test-input registry")),
    Check("Python dead code", (script("check_python_dead_code.py"),), select="harness", quiet=True,
          unavailable=lambda merge: python_tool(
              "vulture", "scripts/python-dead-code-requirements.txt", "Python dead code", merge)),
    Check("frontend size records",
          (("node", "scripts/check_frontend_decisions.mjs"), ("node", "scripts/check_frontend_test_types.mjs")),
          select="node", unavailable=no_frontend),
    Check("production Knip", (("npx", "knip", "--production"),), select="node", unavailable=no_knip),
    Check("Rust formatting", (("cargo", "fmt", "--all", "--manifest-path", MANIFEST_PATH, "--", "--check"),),
          select="rust", unavailable=no_rustfmt, required=True,
          failure=f"Rust formatting check failed; run cargo fmt --all --manifest-path {MANIFEST_PATH} before pushing."),
    Check("Rust backend guardrails", (script("check-rust-backend-guardrails.py"),),
          select="rust", unavailable=no_cargo, failure=guard("Rust backend guardrails")),
)


def execute(argv, merge):
    with tempfile.TemporaryFile() as out, tempfile.TemporaryFile() as err:
        try:
            status = subprocess.run(argv, stdout=out, stderr=err, check=False,
                                    timeout=CHECK_SECONDS if merge else None).returncode
        except subprocess.TimeoutExpired:
            return Outcome(NOT_RUN, reason=f"not finished within {CHECK_SECONDS} seconds")
        except OSError as error:
            status = 127
            err.write(f"{error}\n".encode())
        out.seek(0)
        err.seek(0)
        stdout, stderr = out.read().decode(errors="replace"), err.read().decode(errors="replace")
    if merge and (status < 0 or status in NOT_STARTED):
        return Outcome(NOT_RUN, reason=f"{argv[0]} did not run (status {status})")
    return Outcome(FOUND if status else PASSED, stdout, stderr)


def run_check(check, merge):
    if reason := check.unavailable(merge):
        return [Outcome(NOT_RUN, reason=reason)]
    outcomes = [execute(argv, merge) for argv in check.commands]
    return [Outcome(NOT_RUN, reason=f"Skipping {check.label}: {item.reason}") if item.status == NOT_RUN else item
            for item in outcomes]


def direct_dependencies_current(candidate):
    try:
        manifest = json.loads(Path("package.json").read_text())
        locked = json.loads(Path("package-lock.json").read_text())["packages"]
        for name in {**manifest.get("dependencies", {}), **manifest.get("devDependencies", {})}:
            installed = json.loads((candidate / "node_modules" / name / "package.json").read_text())
            if installed["version"] != locked[f"node_modules/{name}"]["version"]:
                return False
    except (OSError, ValueError, KeyError, TypeError):
        return False
    return True


def primary_of(source):
    result = subprocess.run(["git", "-C", str(source), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                            capture_output=True, text=True, check=False, timeout=CHECK_SECONDS)
    return Path(result.stdout.strip()).parent if result.returncode == 0 else None


def borrow_node_modules(source):
    target = Path("node_modules")
    if target.exists() or not Path("package.json").is_file():
        return
    for candidate in (source, primary_of(source)):
        if candidate and (candidate / "node_modules").is_dir() and direct_dependencies_current(candidate):
            target.mkdir()
            for entry in (candidate / "node_modules").iterdir():
                if entry.name not in CACHE_DIRECTORIES:
                    (target / entry.name).symlink_to(entry)
            return


def report_merge(check, outcome):
    if outcome.status == FOUND:
        print(f"== {check.label} ==\n{outcome.stdout}{outcome.stderr}", file=sys.stderr, flush=True)


def report_pre_push(check, outcome):
    if outcome.status == NOT_RUN:
        print(outcome.reason, file=sys.stderr, flush=True)
        return
    found = outcome.status == FOUND
    sys.stderr.write(outcome.stderr)
    if outcome.stdout and (found or not check.quiet):
        stream = sys.stderr if check.quiet else sys.stdout
        stream.write(outcome.stdout)
        stream.flush()
    if found and check.failure:
        print(check.failure, file=sys.stderr, flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Run the cheap whole-tree checks listed in this repository.")
    parser.add_argument("--pre-push", metavar="SELECTION",
                        help="space-separated path selection from the pre-push hook (default: run every check)")
    args = parser.parse_args(argv)
    merge = args.pre_push is None
    selected = [check for check in CHECKS
                if merge or check.select is None or check.select in args.pre_push.split()]
    os.environ["RUSTUP_AUTO_INSTALL"] = "0"
    os.environ["npm_config_offline"] = "true"
    os.environ["npm_config_yes"] = "false"
    if merge and (source := os.environ.get(SOURCE_ENV)):
        borrow_node_modules(Path(source))
    found, not_run = False, []
    with ThreadPoolExecutor(max_workers=len(selected)) as pool:
        for check, outcomes in zip(selected, pool.map(lambda item: run_check(item, merge), selected)):
            for outcome in outcomes:
                (report_merge if merge else report_pre_push)(check, outcome)
                if outcome.status == NOT_RUN:
                    not_run.append(" ".join(outcome.reason.split()))
                found = found or outcome.status == FOUND or (
                    outcome.status == NOT_RUN and check.required and not merge)
    if merge:
        for line in not_run:
            print(line, flush=True)
    return FOUND if found else NOT_RUN if not_run else PASSED


if __name__ == "__main__":
    sys.exit(main())
