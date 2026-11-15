#!/usr/bin/env python3
"""Linux admission gate for nightly macOS validation.

Skips only with positive proof: the newest ancestor revision whose macOS job
actually *succeeded* is compared with the current revision and every changed
path (both sides of renames) is documentation prose. Anything unknown runs.
"""
from __future__ import annotations

import fnmatch
import json
import os
import subprocess
import sys
from typing import Callable, Iterable

WORKFLOW_FILE = "nightly-macos-validation.yaml"
HISTORY_LIMIT = 50
MAC_JOB_PREFIX = "macOS"

# Prose that no production, embedded-resource or test input reads. Everything
# else (including Markdown under src-tauri/, which is embedded) is relevant.
IRRELEVANT_PATTERNS = (
    "docs/*.md",
    "docs/**/*.md",
    "release-notes/*.md",
    "release-notes/**/*.md",
    "README.md",
    "SETUP.md",
    "CHANGELOG.md",
)


class GateUncertain(Exception):
    """Evidence could not be assembled; the caller fails open to validation."""


def is_irrelevant(path: str) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in IRRELEVANT_PATTERNS)


def relevant_paths(paths: Iterable[str]) -> list[str]:
    return [path for path in paths if not is_irrelevant(path)]


def decide(
    event: str,
    current_sha: str,
    list_runs: Callable[[], list[dict]],
    mac_succeeded: Callable[[int], bool],
    is_ancestor: Callable[[str, str], bool],
    changed_paths: Callable[[str, str], list[str]],
) -> tuple[bool, str]:
    """Return (should_run, reason). Callables may raise; any error runs validation."""
    if event == "workflow_dispatch":
        return True, "manual dispatch always validates the requested revision"
    try:
        baseline = None
        for run in list_runs()[:HISTORY_LIMIT]:
            if run.get("head_sha") and mac_succeeded(run["id"]):
                baseline = run["head_sha"]
                break
        if baseline is None:
            return True, "no prior successful macOS validation found"
        if baseline == current_sha:
            return False, f"main {current_sha} already passed macOS validation"
        if not is_ancestor(baseline, current_sha):
            return True, f"validated revision {baseline} is not an ancestor of {current_sha}"
        paths = changed_paths(baseline, current_sha)
        if not paths:
            return False, f"no file changes since validated revision {baseline}"
        relevant = relevant_paths(paths)
        if relevant:
            shown = ", ".join(relevant[:5]) + (" ..." if len(relevant) > 5 else "")
            return True, f"{len(relevant)} relevant path(s) changed since validated revision {baseline}: {shown}"
        return False, f"only documentation prose changed ({len(paths)} path(s)) since validated revision {baseline}"
    except (GateUncertain, OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as exc:
        return True, f"could not prove irrelevance; fail open to validation ({exc})"


def _run(args: list[str]) -> str:
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=120).stdout


def _gh_json(repo: str, endpoint: str) -> dict:
    return json.loads(_run(["gh", "api", f"repos/{repo}/{endpoint}"]))


def _live(repo: str):
    def list_runs() -> list[dict]:
        data = _gh_json(repo, f"actions/workflows/{WORKFLOW_FILE}/runs?branch=main&status=success&per_page={HISTORY_LIMIT}")
        runs = data["workflow_runs"]
        if not isinstance(runs, list):
            raise GateUncertain("malformed run history")
        return runs

    def mac_succeeded(run_id: int) -> bool:
        jobs = _gh_json(repo, f"actions/runs/{run_id}/jobs?per_page=100")["jobs"]
        return any(
            str(job["name"]).startswith(MAC_JOB_PREFIX) and job["conclusion"] == "success" for job in jobs
        )

    def is_ancestor(base: str, head: str) -> bool:
        return subprocess.run(["git", "merge-base", "--is-ancestor", base, head], capture_output=True).returncode == 0

    def changed_paths(base: str, head: str) -> list[str]:
        out = _run(["git", "diff", "--name-only", "-z", "--no-renames", base, head])
        return [item for item in out.split("\0") if item]

    return list_runs, mac_succeeded, is_ancestor, changed_paths


def _emit(should_run: bool, reason: str) -> None:
    text = "true" if should_run else "false"
    safe_reason = " ".join(reason.split())
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        out.write(f"should_run={text}\nreason={safe_reason}\n")
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
        decision = "run macOS validation" if should_run else "skip macOS validation (positive proof)"
        out.write(f"### Nightly macOS validation\n\n- Decision: {decision}\n- Reason: {safe_reason}\n")


def main() -> int:
    live = _live(os.environ["GITHUB_REPOSITORY"])
    should_run, reason = decide(os.environ["EVENT_NAME"], os.environ["CURRENT_SHA"], *live)
    _emit(should_run, reason)
    return 0


if __name__ == "__main__":
    sys.exit(main())
