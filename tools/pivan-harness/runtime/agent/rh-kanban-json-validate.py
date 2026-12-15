#!/usr/bin/env python3
from __future__ import annotations

import argparse
import sys

from caller_paths import resolve_arg
from kanban_validation import scan, validate_creation_configuration


def main() -> int:
    parser = argparse.ArgumentParser(
        prog="pivan-harness kanban-json-validate", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Read-only kanban.json validation. Main use: check a newly created task's Kanban\n"
                    "configuration before handoff:\n\n"
                    "  pivan-harness kanban-json-validate \"<absolute-new-task-path>\" --creation-ready\n\n"
                    "For workspace validation use 'pivan-harness validate-harness [--scope ...]', which runs\n"
                    "this check together with the INDEX and core checks. Never writes; exit 1 on failures.")
    parser.add_argument(
        "--local-check-noise-policy",
        action="store_true",
        help="demote only bounded active-task local Check noise while preserving strict terminal validation",
    )
    parser.add_argument("root", type=resolve_arg, help="task directory (with --creation-ready), or workspace/task/kanban.json to validate")
    parser.add_argument(
        "--creation-ready",
        action="store_true",
        help="read-only new-creation configuration check for one exact finalized task directory; not Start admission",
    )
    parser.add_argument(
        "--scope",
        action="append",
        nargs="*",
        help="workspace-relative epic/task scope(s); out-of-scope task-lock findings become non-blocking warnings",
    )
    parser.add_argument(
        "--show-out-of-scope-warnings",
        action="store_true",
        help="include out-of-scope warning details under the existing display limit (default: scoped summary only)",
    )
    args = parser.parse_args()
    if args.creation_ready:
        if args.scope is not None or args.local_check_noise_policy or args.show_out_of_scope_warnings:
            parser.error("--creation-ready is an exact-task check and cannot be combined with workspace validation flags")
        try:
            print(validate_creation_configuration(args.root))
        except (OSError, UnicodeError, ValueError, TypeError) as exc:
            print(f"ERROR: creation configuration: {exc}")
            return 1
        return 0
    scope_values = None if args.scope is None else [item for group in args.scope for item in group]
    result = scan(args.root, scope_values, local_check_noise_policy=args.local_check_noise_policy,
                  show_out_of_scope_warnings=args.show_out_of_scope_warnings)
    print(f"files: {result.files}")
    print(f"ignored scratch: {result.ignored_scratch}")
    print(f"valid: {result.valid}")
    print(f"warnings: {result.warning_count}")
    if result.omitted_count:
        print(f"out-of-scope warnings omitted: {result.omitted_count} (use --show-out-of-scope-warnings for details)")
    for warning in result.warnings[:100]:
        print(f"WARN: {warning}")
    if result.files == 0 and result.ignored_scratch:
        print(f"WARNING: no kanban.json files were validated; {result.ignored_scratch} ignored as scratch", file=sys.stderr)
    print(f"failures: {len(result.failures)}")
    for failure in result.failures[:100]:
        print(f"ERROR: {failure}")
    return 1 if result.failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
