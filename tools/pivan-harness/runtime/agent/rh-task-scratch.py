#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import sys

from scratch_filesystem import (DIRECTORY_FLAGS as DIRECTORY_FLAGS, directory_has_acl as directory_has_acl,
                                prepare_scheduled_directory as prepare_scheduled_directory, remove_tree_at as remove_tree_at)
from caller_paths import resolve_arg
from task_scratch import task_scratch_path


def print_import(task, images, workspace, as_json):
    from task_scratch_import import import_input_images
    rows = []
    try:
        rows.extend(import_input_images(task, images, workspace))
    finally:
        if as_json:
            print(json.dumps(rows, indent=2))
        else:
            for i, row in enumerate(rows, start=1):
                print(f'- [Screenshot {i}]({row["link"]}) — source {ascii(row["source"])}, '
                      f'destination {ascii(row["destination"])}, {row["size"]} bytes, SHA-256 {row["sha256"]}')


def main():
    parser = argparse.ArgumentParser(
        prog="pivan-harness task-scratch",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Resolve task scratch, inspect its contents or import guided Create images.\n\n"
                    "  task-scratch path <task> --category evidence --create\n"
                    "  task-scratch hygiene <task> [--json]\n"
                    "  task-scratch import-input-images <task> --image <absolute-path> [--image ...] [--json]\n\n"
                    "Import prints verified copies in evidence/input-images/. A failure is nonzero and keeps earlier copies.")
    commands = ("path", "hygiene", "import-input-images")
    parser.add_argument("command", choices=commands)
    parser.add_argument("task", type=lambda value: str(resolve_arg(value)), help="absolute canonical task directory")
    parser.add_argument("--create", action="store_true", help="path: create the folder or category")
    parser.add_argument("--category", choices=("evidence", "disposable"), help="path: select a category")
    parser.add_argument("--json", action="store_true", help="hygiene/import: structured results")
    parser.add_argument("--recovery-justification", help="hygiene: invocation-scoped exact-tree/group recovery JSON")
    parser.add_argument("--image", action="append", type=lambda value: str(resolve_arg(value)), help="import: absolute manifest path; repeat for each image")
    args = parser.parse_args()
    if args.command != "path" and (args.create or args.category):
        parser.error("--create and --category apply to path")
    if args.command != "hygiene" and args.recovery_justification is not None:
        parser.error("--recovery-justification applies to hygiene")
    if args.command != "import-input-images" and args.image:
        parser.error("--image applies to import-input-images")
    if args.command == "path" and args.json:
        parser.error("--json applies to hygiene/import-input-images")
    try:
        selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
        if args.command == "hygiene":
            from task_scratch_hygiene import inspect, render, exit_code
            report = inspect(args.task, selected, recovery_justification=args.recovery_justification)
            print(json.dumps(report, indent=2) if args.json else render(report))
            return exit_code(report)
        if args.command == "import-input-images":
            if not args.image:
                parser.error("import-input-images requires --image")
            print_import(args.task, args.image, selected, args.json)
        else:
            print(task_scratch_path(args.task, selected, create=args.create, category=args.category))
        return 0
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"task-scratch: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
