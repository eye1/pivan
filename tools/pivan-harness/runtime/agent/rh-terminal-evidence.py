#!/usr/bin/env python3
"""Record/validate declarations or explicitly select/assess compatible consumers; never grant operation authority."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys

import terminal_evidence as evidence
import terminal_readiness as readiness
from task_resource_fence import AdmissionBusy, admission
from task_scratch import task_workspace


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness terminal-evidence", description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("capabilities", help="Print producer and opt-in consumer capabilities")
    for name in ("record", "validate", "activate", "adopt", "assess"):
        command = commands.add_parser(name)
        command.add_argument("task", help="Canonical task directory in selected workspace")
        command.add_argument("--source", action="append", required=name in ("record", "activate", "adopt"), help="name=/absolute/Git/worktree; repeat for each repository; omit only for an unbound creation record or assess")
        if name == "record":
            command.add_argument("--input", required=True, help="Workspace-relative candidate JSON under this task or its scratch")
        if name in ("record", "activate", "adopt"):
            command.add_argument("--expect", required=True, help="absent for creation, otherwise current evidence file SHA-256")
        if name in ("activate", "adopt"):
            command.add_argument("--capabilities", required=True, help="Workspace-relative JSON capability report from the selected compatible runtime")
    args = parser.parse_args(argv)
    if args.command == "capabilities":
        print(json.dumps({**evidence.CAPABILITIES, "consumerCapability": readiness.CAPABILITY}, sort_keys=True))
        return 0
    try:
        workspace = Path(os.path.abspath(os.environ["PIVAN_WORKSPACE_ROOT"]))
        task = Path(os.path.abspath(args.task))
        task_workspace(task, workspace)
        with admission(workspace):
            snapshots = evidence.source_snapshots(args.source or [], allow_empty=args.command in ("validate", "assess"))
            if args.command in ("activate", "adopt"):
                report = evidence.parse(evidence.confined_bytes(workspace, args.capabilities, evidence.MAX_JSON))
                selected_before = readiness.selected(task)
                selection = readiness.activate(workspace, task, snapshots, args.expect, report.get("consumerCapability") if isinstance(report, dict) else None,
                                               allow_unchanged=args.command == "adopt")
                status = ("unchanged" if selected_before else "adopted") if args.command == "adopt" else "activated"
                print(json.dumps({"status": status, "readiness": False, "authority": False, "selection": selection, "diagnostics": []}, sort_keys=True))
                return 0
            if args.command == "assess":
                evidence.require(readiness.selected(task), "mode", readiness.SELECTOR, "Explicitly activate compatible consumers first; assessment never selects mode.")
                assessment = readiness.assess(task, snapshots if args.source else None)
                print(json.dumps({"status": "sufficient" if assessment.sufficient else "unresolved", "mode": assessment.mode,
                                  "version": assessment.version, "readiness": False, "evidenceSufficient": assessment.sufficient, "diagnostics": assessment.findings,
                                  "omissions": assessment.omissions, "authority": False}, sort_keys=True))
                return 0 if assessment.sufficient else 2
            if args.command == "record":
                path = evidence.relative(args.input, "--input")
                allowed = (task.relative_to(workspace), evidence.task_scratch_path(task, workspace).relative_to(workspace))
                evidence.require(any(path.is_relative_to(root) for root in allowed), "path", "--input",
                                 "Put candidate JSON inside this task or canonical task scratch.")
                candidate = evidence.parse(evidence.confined_bytes(workspace, str(path), evidence.MAX_JSON))
                data, unresolved = evidence.record(workspace, task, candidate, snapshots, args.expect)
                status = "recorded"
            else:
                with evidence.directory(workspace, task.relative_to(workspace).parts) as fd:
                    data = evidence.current_bytes(fd)
                evidence.require(data is not None, "missing", evidence.FILENAME, "Record an explicit draft; absence is not success.")
                unresolved = evidence.validate_payload(evidence.parse(data), workspace, task, snapshots, stored=True)
                status = "unresolved" if unresolved else "valid"
            print(json.dumps({"status": status, "mode": "draft", "readiness": False,
                              "sha256": evidence.digest(data), "diagnostics": unresolved,
                              "provenance": "Session-reported outcomes; helper observes only receipt bytes and source identity."}, sort_keys=True))
            return 2 if args.command == "validate" and unresolved else 0
    except evidence.Invalid as error:
        diagnostic = error.diagnostic
    except (OSError, ValueError, KeyError, AdmissionBusy, subprocess.TimeoutExpired) as error:
        diagnostic = {"category": "access", "field": "task/source/receipt",
                      "nextAction": "Select existing confined non-symlink inputs and available source/admission; " + str(error)}
    print(json.dumps({"status": "refused" if args.command == "adopt" else "invalid", "readiness": False, "diagnostics": [diagnostic]}, sort_keys=True))
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
