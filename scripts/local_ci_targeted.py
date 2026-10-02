#!/usr/bin/env python3
"""Reviewed targeted-final selection; unknown impact uses the existing final profile.

No arbitrary command selection, cross-head reuse, or merge authority. The saved
pre-sync base makes incoming changes part of impact even after a merge hides
those paths from origin/main...HEAD. Every selected command executes fresh.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from scripts.ci_path_classifier import classify_paths, is_docs_or_release_asset
from scripts.local_full_ci_applicability import evaluate

# Deliberately small, reviewed ownership closures, not filename-derived guesses.
# Adding an owner requires source/adjacent-consumer review and negative fixtures.
OWNERS = {
    "velocity-chart": {
        "domain": "frontend",
        "inputs": ("src/features/kanban/model/kanbanVelocityChart.ts",
                   "src/__tests__/kanbanVelocityChart.test.ts",
                   "src/__tests__/kanbanVelocityDialog.test.tsx"),
        "tests": ("src/__tests__/kanbanVelocityChart.test.ts",
                  "src/__tests__/kanbanVelocityDialog.test.tsx"),
        "reason": "chart options and dialog consumer; lint/type/build check all frontend consumers",
    },
    "checklist-progress": {
        "domain": "rust",
        "inputs": ("src-tauri/crates/pivan-domain/src/task/progress.rs",),
        "tests": ("pivan-domain", "task_metadata::tests::"),
        "reason": "complete pure-domain tests plus native metadata consumer tests; backend guards remain local",
    },
    "trace": {
        "domain": "harness",
        "inputs": ("tools/pivan-harness/runtime/agent/rh-trace.py",
                   "tools/pivan-harness/tests/agent/test_rh_trace.py"),
        "tests": ("tools/pivan-harness/tests/agent/test_rh_trace.py",
                  "tools/pivan-harness/tests/test_cli.py"),
        "reason": "trace positive/negative cases and copied-package public CLI consumer",
    },
}
HOSTED_COMMANDS = {
    "frontend": ('if: ${{ needs.classify-changes.outputs.node_ci == \'true\' }}',
                 'npm test -- --shard=1/2', 'npm test -- --shard=2/2', 'npm run -s build', 'npx knip --production'),
    "rust": ('if: ${{ needs.classify-changes.outputs.rust_ci == \'true\' }}',
             'cargo test --workspace --manifest-path src-tauri/Cargo.toml -- --test-threads=1',
             'cargo clippy --workspace --all-targets', 'cargo build --workspace'),
    "harness": ('if: ${{ needs.classify-changes.outputs.harness_ci == \'true\' }}',
                'python3 -m pytest tools/pivan-harness/tests -q'),
}
HOSTED = {
    "frontend": ("Lint / Format / TS Build", "Frontend Tests (Vitest 1/2)",
                 "Frontend Tests (Vitest 2/2)", "Dead Code Check (knip)"),
    "rust": ("Rust Format / Backend Guardrails", "Rust Clippy", "Rust Build", "Rust Tests"),
    "harness": ("Harness tooling (Linux)",),
}


def select(paths, *, restrictions=()):
    decision = evaluate(paths)
    files = list(decision.files)
    active = [p for p in files if not is_docs_or_release_asset(p)]
    owners = [name for name, owner in OWNERS.items() if set(active) & set(owner["inputs"])]
    covered = {p for name in owners for p in OWNERS[name]["inputs"]}
    reasons = list(restrictions)
    if decision.profile not in HOSTED:
        reasons.append(decision.reason)
    unknown = sorted(set(active) - covered)
    if unknown:
        reasons.append("No reviewed test/adjacent-consumer closure: " + ", ".join(unknown))
    if not owners:
        reasons.append("No supported source/test owner selected")
    commands = []
    domain = decision.profile
    tests = sorted({p for name in owners for p in OWNERS[name]["tests"]})
    if not reasons:
        commands.append(["git", "diff", "--check"])
        if domain == "frontend":
            commands += [["npm", "run", "-s", c] for c in ("version:check", "format:js", "lint", "build")]
            commands += [["npx", "vitest", "run", *tests], ["npx", "knip", "--production"]]
        elif domain == "rust":
            commands += [["cargo", "fmt", "--all", "--manifest-path", "src-tauri/Cargo.toml", "--", "--check"],
                         ["python3", "scripts/check-rust-backend-guardrails.py"],
                         ["python3", "-m", "unittest", "scripts.tests.test_rust_backend_guardrails"],
                         ["cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "-p", "pivan-domain", "--", "--test-threads=1"],
                         ["cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "-p", "pivan", "--lib", "task_metadata::tests::", "--", "--test-threads=1"]]
        else:
            commands += [["python3", "-m", "pytest", *tests, "-q", "-x"],
                         ["python3", "tools/pivan-harness/cli.py", "--version"]]
        commands.append(["python3", "scripts/collect_release_note_fragments.py", "--check"])
    return {"route": "local-full" if reasons else "targeted-final", "profile": domain,
            "files": files, "owners": owners, "rationale": [OWNERS[n]["reason"] for n in owners],
            "commands": commands, "hostedChecks": list(HOSTED.get(domain, ())),
            "fallbackReasons": reasons, "fallbackCommand": ["/bin/bash", "scripts/local-full-ci.sh", "--final"]}


def git(root, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    return subprocess.check_output(["git", "-C", str(root), *args], env=env, text=True, stderr=subprocess.PIPE, timeout=15).strip()


def plan(root, sync_from, *, require_sync=True, restrictions=()):
    reasons = list(restrictions)
    try:
        if not re.fullmatch(r"[0-9a-f]{40}", sync_from):
            raise ValueError("--sync-from must be the exact saved pre-sync base commit")
        git(root, "merge-base", "--is-ancestor", sync_from, "HEAD")
        if require_sync:
            git(root, "merge-base", "--is-ancestor", "origin/main", "HEAD")
        if git(root, "status", "--porcelain", "--untracked-files=normal"):
            reasons.append("Dirty/untracked source: commit reviewed inputs before final evidence")
        # -z and --no-renames retain deleted/old paths without quoted-path parsing.
        branch = git(root, "diff", "--name-only", "--no-renames", "-z", "origin/main...HEAD").split("\0")
        integrated = git(root, "diff", "--name-only", "--no-renames", "-z", sync_from, "HEAD").split("\0")
        result = select([p for p in branch + integrated if p], restrictions=reasons)
        result.update(revision=git(root, "rev-parse", "HEAD"), base=git(root, "rev-parse", "origin/main"), syncFrom=sync_from)
        if result["route"] == "targeted-final":
            for path in result["files"]:
                if is_docs_or_release_asset(path):
                    continue
                target = root / path
                if not target.is_file() or target.is_symlink() or not target.resolve().is_relative_to(root.resolve()):
                    result["fallbackReasons"].append("Deleted/renamed/unsafe owner input: " + path)
                elif any(marker in target.read_text() for marker in ('target_os = "macos"', '@tauri-apps/', '#[cfg(target_os')):
                    result["fallbackReasons"].append("Platform/native impact needs stronger validation: " + path)
            if result["fallbackReasons"]:
                result["route"], result["commands"] = "local-full", []
        if result["route"] == "targeted-final":
            result["commands"][0] += [sync_from, "HEAD"]
        hosted = classify_paths(result["files"])
        if result["route"] == "targeted-final" and not getattr(hosted, {"frontend": "node_ci", "rust": "rust_ci", "harness": "harness_ci"}[result["profile"]]):
            result["fallbackReasons"].append("Hosted classifier does not enroll the selected domain")
            result["route"], result["commands"] = "local-full", []
        workflow = (root / ".github/workflows/ci.yaml").read_text()
        if result["route"] == "targeted-final" and not all(check in workflow for check in (*result["hostedChecks"], *HOSTED_COMMANDS[result["profile"]])):
            result["fallbackReasons"].append("Matching hosted job ownership is absent")
            result["route"], result["commands"] = "local-full", []
        return result
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        return {**select([], restrictions=["Git/input/hosted coverage discovery failed: " + str(error)]), "syncFrom": sync_from}


def task_restrictions(metadata):
    reasons = []
    if metadata.get("schemaVersion") != 3 or (metadata.get("localValidation") or {}).get("version") != 2:
        reasons.append("Unsupported/historical task profile")
    if any((metadata.get("hitlGates") or {}).values()):
        reasons.append("Selected HITL gate requires stronger local validation")
    if any(metadata.get(k) for k in ("forbiddenActions", "stopConditions")):
        reasons.append("Explicit saved restrictions require review/stronger validation")
    if metadata.get("guardrails"):
        reasons.append("Structured guardrails require their saved validation route")
    if (metadata.get("scheduler") or {}).get("stopRequested") or (metadata.get("scheduler") or {}).get("pauseRequested"):
        reasons.append("Stop/Pause forbids new execution")
    remote = metadata.get("remoteCi") or {}
    if any(r.get("state") == "failed" for r in remote.get("activeRequests", [])):
        reasons.append("Known failed hosted request blocks targeted delivery; triage the actual guardrail")
    journal = metadata.get("localValidation") or {}
    if journal.get("legacyFailure") or journal.get("legacyJournal"):
        reasons.append("Saved legacy evidence requires stronger validation")
    definitions = {r["id"]: r for r in journal.get("requirements", [])}
    observations = journal.get("observations", [])
    # An owned helper's incomplete-first targeted admission is not a prior failure.
    records = [o for o in observations if not (o is observations[-1] and o["outcome"] == "incomplete" and o["provenance"] == "helper-execution"
               and o["executionId"] == o["requestId"] and "--targeted-final" in definitions[o["requirementId"]]["argv"])]
    finals = [o for o in records if definitions[o["requirementId"]]["kind"] == "final-validation"]
    last = finals[-1] if finals else None
    unresolved = [o for o in records if o["outcome"] != "passed" and definitions[o["requirementId"]]["kind"] in ("focused", "final-validation")
                  and (not last or o["sequence"] >= last["sequence"] or last["outcome"] != "passed")]
    if unresolved:
        reasons.append("Failed/interrupted local checks require stronger revalidation")
    return reasons


def execute(result, root):
    if result["route"] != "targeted-final":
        print("Targeted route refused; execute the listed stronger final profile.", file=sys.stderr)
        return 3
    from scripts.local_ci_inputs import source_snapshot
    before = source_snapshot(root)
    for index, command in enumerate(result["commands"]):
        print("Targeted check: " + json.dumps(command), flush=True)
        started = time.monotonic()
        status = subprocess.call(command, cwd=root)
        print(f"Targeted timing: command={index + 1} elapsed={time.monotonic() - started:.3f}s status={status}", flush=True)
        if status:
            print(f"Targeted final failed/interrupted; {len(result['commands']) - index - 1} later commands not executed.", flush=True)
            return status if status > 0 else 128 - status
    if before != source_snapshot(root) or git(root, "rev-parse", "HEAD") != result["revision"]:
        print("Source/inputs changed during targeted execution; result incomplete, not passed.", file=sys.stderr)
        return 3
    print("Targeted local final passed; hosted full coverage remains asynchronous, not green.", flush=True)
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sync-from", required=True)
    parser.add_argument("--plan", action="store_true", help="Read-only reviewable selection")
    parser.add_argument("--task", type=Path, help="Canonical task required for execution")
    args = parser.parse_args(argv)
    restrictions = []
    if not args.plan:
        if not args.task:
            parser.error("execution requires --task; source/profile/ownership are not inferred")
        sys.path.insert(0, str(ROOT / "tools/pivan-harness/runtime/agent"))
        from task_evidence import metadata_for_write, source, execution_revoked
        metadata, _ = metadata_for_write(args.task)
        if execution_revoked(metadata):
            raise ValueError("Stop/Pause forbids execution")
        repos = [r["name"] for r in metadata["repositories"] if source(args.task, metadata, r["name"])[0] == ROOT]
        if len(repos) != 1:
            raise ValueError("Task source alias does not match this checkout")
        restrictions = task_restrictions(metadata)
    # A plan is not synchronization/execution authority. The durable action
    # assessor also uses it after squash merge, proving merged containment itself.
    result = plan(ROOT, args.sync_from, require_sync=not args.plan, restrictions=restrictions)
    print(json.dumps(result, sort_keys=True), flush=True)
    return 0 if args.plan else execute(result, ROOT)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        print("Targeted final refused: " + str(error), file=sys.stderr)
        raise SystemExit(3)
