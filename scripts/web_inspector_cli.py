#!/usr/bin/env python3
"""Local-only, explicitly authorized macOS native Inspector capture."""
from __future__ import annotations

import argparse
from dataclasses import replace
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys

from web_inspector.artifacts import read_json, validate_export
from web_inspector.controller import Capture
from web_inspector.model import CaptureError, EXIT, Limits
from web_inspector.memory_timeline import public_summary, validate_memory_timeline
from web_inspector.snapshot_export import inspect_export
from web_inspector.safari import Safari
from web_inspector.storage import canonical, private_directory


def parser():
    root = argparse.ArgumentParser(description=__doc__)
    commands = root.add_subparsers(dest="command", required=True)
    capture = commands.add_parser("capture", help="Capture heaps, Memory timeline or one inactive snapshot archive from an opted-in app; Safari UI is exclusive")
    capture.add_argument("--pid", type=int, required=True)
    capture.add_argument("--bridge-port", type=int, required=True)
    capture.add_argument("--output", type=Path, required=True, help="New absolute private run directory; parent must exist")
    capture.add_argument("--authorize-capture", action="store_true", required=True)
    capture.add_argument("--allow-development", action="store_true", help="Explicitly admit a matching unbundled dev instance")
    capture.add_argument("--mode", choices=("heaps", "memory", "snapshot"), default="heaps",
                         help="heaps: full A/B/C validation; memory: categories only; snapshot: one inactive camera/archive with metadata-only inspection")
    capture.add_argument("--observe-seconds", type=float, default=None,
                         help="Memory-only observation, 1..60 seconds (default 15); within total duration budget")
    capture.add_argument("--duration-seconds", type=float, default=120)
    capture.add_argument("--interval-seconds", type=float, default=2)
    capture.add_argument("--max-snapshots", type=int, default=24)
    capture.add_argument("--max-artifact-mib", type=int, default=128)
    capture.add_argument("--max-total-mib", type=int, default=384)
    capture.add_argument("--min-memory-free-percent", type=int, default=15)
    capture.add_argument("--leave-enabled", action="store_true", help="Detach but preserve operator opt-in; default revokes via About")
    analyze = commands.add_parser("analyze", help="Validate a native export offline; no external identity/retention claim")
    analyze.add_argument("artifact", type=Path)
    analyze.add_argument("--mode", choices=("heaps", "memory", "snapshot"), default="heaps")
    analyze.add_argument("--max-artifact-mib", type=int, default=128)
    for name in ("status", "cancel"):
        command = commands.add_parser(name)
        command.add_argument("run", type=Path)
    return root


def summary(manifest, path):
    allowed = set(EXIT) | {"succeeded", "running"}
    outcome = manifest.get("outcome")
    if manifest.get("schemaVersion") != "pivan.web-inspector-run.v1" or outcome not in allowed:
        raise CaptureError("invalid-run-manifest")
    error = manifest.get("error")
    if error is not None and (not isinstance(error, str) or not re.fullmatch(r"[a-z][a-z0-9-]{0,95}", error)):
        error = "unrecognized-error-code"
    result = {"schemaVersion": "pivan.web-inspector-result.v1", "outcome": outcome,
              "manifest": str(path), "validatedCheckpoints": len(manifest.get("checkpoints", [])),
              "error": error, "details": "See private manifest/analysis; raw exports must stay local."}
    analysis = manifest.get("analysisSummary", {})
    if not isinstance(analysis, dict):
        raise CaptureError("invalid-run-manifest")
    deltas = analysis.get("shallowJsByteDeltas", {})
    if not isinstance(deltas, dict):
        raise CaptureError("invalid-run-manifest")
    if all(type(deltas.get(key)) is int and abs(deltas[key]) < 2**128 for key in ("AB", "BC", "AC")):
        result["shallowJsByteDeltas"] = {key: deltas[key] for key in ("AB", "BC", "AC")}
        result["interpretation"] = "Shallow JS accounting, not retained size or physical footprint; export gaps are explicit."
    mode = manifest.get("captureMode", "heaps")
    if mode not in ("heaps", "memory", "snapshot"):
        raise CaptureError("invalid-run-manifest")
    if mode == "snapshot":
        inspected = manifest.get("validatedSnapshotExportMetadata")
        if type(inspected) is not bool or manifest.get("fullHeapGraphValidated") is not False or result["validatedCheckpoints"] != 0:
            raise CaptureError("invalid-run-manifest")
        result.update(captureMode=mode, validatedSnapshotExportMetadata=inspected,
                      fullHeapGraphValidated=False, referencesValidated=False,
                      retainerAnalysisPerformed=False,
                      interpretation="Inactive snapshot archive mode. Successful inspection covers outer envelope/header only; graph bodies/references unvalidated. Separate bounded offline query required.")
    if mode == "memory":
        validated = manifest.get("validatedMemoryTimeline")
        if type(validated) is not bool:
            raise CaptureError("invalid-run-manifest")
        result["captureMode"] = mode
        result["validatedMemoryTimeline"] = validated
        if validated:
            result["memorySummary"] = public_summary(analysis.get("memorySummary"))
            result["interpretation"] = "Sampled memory categories, not heap retainers or process footprint. No heap requests."
    return result


def tool_identity():
    script = Path(__file__).resolve()
    files = [script] + [script.parent / "web_inspector" / name for name in
        ("__init__.py", "model.py", "storage.py", "artifacts.py", "memory_timeline.py", "snapshot_export.py", "controller.py", "safari.py", "safari_ax.m")]
    hashes = {str(path.relative_to(script.parent)): hashlib.sha256(path.read_bytes()).hexdigest() for path in files}
    result = {"version": 1, "sourceDigest": hashlib.sha256(json.dumps(hashes, sort_keys=True).encode()).hexdigest(),
              "files": hashes, "pythonVersion": sys.version.split()[0], "sourceCommit": None, "sourceDirty": None}
    try:
        head = subprocess.run(["git", "-C", str(script.parent.parent), "rev-parse", "HEAD"],
                              text=True, capture_output=True, timeout=5)
        if head.returncode == 0 and re.fullmatch(r"[0-9a-f]{40,64}", head.stdout.strip()):
            result["sourceCommit"] = head.stdout.strip()
            status = subprocess.run(["git", "-C", str(script.parent.parent), "status", "--porcelain", "--",
                                     "scripts/web_inspector", "scripts/web_inspector_cli.py"],
                                    text=True, capture_output=True, timeout=5)
            result["sourceDirty"] = bool(status.stdout) if status.returncode == 0 else None
    except (OSError, subprocess.TimeoutExpired):
        pass  # File fingerprints still identify an unpacked/non-Git CLI.
    return result


def main(argv=None):
    args = parser().parse_args(argv)
    os.umask(0o077)
    try:
        if args.command == "capture":
            if args.pid <= 1 or not 1024 <= args.bridge_port <= 65535:
                raise CaptureError("invalid-target", "identity")
            if args.mode != "memory" and args.observe_seconds is not None:
                raise CaptureError("observation-requires-memory-mode", "unsupported")
            limits = replace(Limits(), duration_seconds=args.duration_seconds, interval_seconds=args.interval_seconds,
                max_snapshots=args.max_snapshots, max_artifact_bytes=args.max_artifact_mib * 1024**2,
                max_total_bytes=args.max_total_mib * 1024**2, min_memory_free_percent=args.min_memory_free_percent)
            state = Path(os.environ.get("PIVAN_WEB_INSPECTOR_STATE_ROOT",
                         str(Path.home() / "Library/Caches/com.pivan.app/web-inspector")))
            backend = Safari(args.pid, args.bridge_port, state, args.allow_development)
            capture = Capture(backend, args.output, limits, revoke=not args.leave_enabled,
                              mode=args.mode, observe_seconds=15 if args.observe_seconds is None else args.observe_seconds)
            capture.manifest["tool"] = tool_identity()
            capture.persist()
            def cancel(_number, _frame):
                capture.cancel_requested = True
            previous = {sig: signal.signal(sig, cancel) for sig in (signal.SIGINT, signal.SIGTERM)}
            try:
                manifest = capture.run()
            finally:
                for sig, handler in previous.items():
                    signal.signal(sig, handler)
            result = summary(manifest, capture.store.manifest_path)
            exit_code = EXIT.get(manifest["outcome"], 0)
        elif args.command == "analyze":
            limits = replace(Limits(), max_artifact_bytes=args.max_artifact_mib * 1024**2)
            limits.validate()
            if args.mode == "memory":
                export = validate_memory_timeline(canonical(args.artifact), limits)
                result = {"schemaVersion": "pivan.web-inspector-memory-analysis.v1", "outcome": "validated",
                          "sha256": export.metadata["sha256"], "bytes": export.metadata["bytes"],
                          "nativeSnapshots": 0, "memorySummary": export.summary, "recordingGaps": 0,
                          "processCohort": "not-proved-by-standalone-file", "retainedSize": None, "rootPaths": None}
            elif args.mode == "snapshot":
                meta = inspect_export(canonical(args.artifact), limits)
                result = {"schemaVersion": "pivan.web-inspector-snapshot-export.v1", "outcome": "metadata-inspected",
                          "sha256": meta["sha256"], "bytes": meta["bytes"], "nativeSnapshots": 1,
                          "validationScope": meta["validationScope"], "fullHeapGraphValidated": False,
                          "referencesValidated": False, "retainerAnalysisPerformed": False,
                          "processCohort": "not-proved-by-standalone-file"}
            else:
                export = validate_export(canonical(args.artifact), limits)
                result = {"schemaVersion": "pivan.web-inspector-analysis.v1", "outcome": "validated",
                          "sha256": export.metadata["sha256"], "bytes": export.metadata["bytes"],
                          "nativeSnapshots": len(export.metadata["snapshots"]), "latest": export.latest.metadata,
                          "recordingGaps": len(export.metadata["discontinuities"]),
                          "processCohort": "not-proved-by-standalone-file", "retainedSize": None, "rootPaths": None}
            exit_code = 0
        else:
            run = canonical(args.run)
            if not run.is_dir():
                raise CaptureError("run-not-found")
            manifest, _, _ = read_json(run / "manifest.json", 1024 * 1024)
            result = summary(manifest, run / "manifest.json")
            result["persistedStateOnly"] = True
            if args.command == "cancel" and manifest["outcome"] == "running":
                private_directory(run)
                token = run / "cancel.request"
                try:
                    fd = os.open(token, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
                    os.close(fd)
                except FileExistsError:
                    if token.is_symlink():
                        raise CaptureError("unsafe-cancel-token")
                result["cancellationRequested"] = True
                result["details"] = "Cooperative request only; wait for manifest cleanup acknowledgment. No process is killed."
            exit_code = 0
        print(json.dumps(result, allow_nan=False))
        return exit_code
    except CaptureError as error:
        print(json.dumps({"schemaVersion": "pivan.web-inspector-result.v1", "outcome": error.outcome, "error": error.code}))
        return EXIT[error.outcome]
    except (OSError, ValueError, TypeError, KeyError):
        print(json.dumps({"schemaVersion": "pivan.web-inspector-result.v1", "outcome": "partial", "error": "invalid-local-input"}))
        return EXIT["partial"]


if __name__ == "__main__":
    sys.exit(main())
