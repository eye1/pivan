#!/usr/bin/env python3

from __future__ import annotations

import sys
from pathlib import Path

from checklist_progress import derived_progress_percent, summarize_phase_leaves
from caller_paths import resolve_arg
from checklist_rules import is_valid_created_at as is_valid_created_at, verify_content as _verify_content

def verify(path: Path) -> list[str]:
    return _verify_content(path.read_text(encoding="utf-8"), path)


def item_operation(operation: str, path: Path, selectors: list[str]) -> None:
    from checklist_items import checked_content, index_items, read_snapshot, select_items

    if path.is_dir():
        raise ValueError(f"Expected a checklist file, not a directory: {path}. "
                         f"Pass {path / 'checklist.md'} explicitly.")
    with read_snapshot(path, writable=operation == "check") as snapshot:
        content = snapshot.data.decode("utf-8")
        violations = _verify_content(content, path)
        if violations:
            raise ValueError("\n".join(violations))
        index = index_items(content)
        if operation == "list":
            for item in index.values():
                print(f"{item.address} [{item.state}] {item.text}")
            return
        selected = select_items(index, selectors)
        candidate = checked_content(content, selected)
        violations = _verify_content(candidate, path)
        if violations:
            raise ValueError("Candidate checklist invalid:\n" + "\n".join(violations))
        snapshot.replace(candidate.encode("utf-8"))
        for item in selected:
            result = "changed" if item.state == " " else "already-done"
            print(f"{item.address} {result}: {item.text}")
        print("Checking items does not authorize Done or replace checklist verification, "
              "trace history, Kanban bookkeeping, or the task-state sweep.")


USAGE = ("Usage: pivan-harness checklist verify|list <path>\n"
         "       pivan-harness checklist check <path> <phase>/<item> [<phase>/<item> ...]")


def main():
    if sys.argv[1:] in (["--help"], ["-h"]):
        print(USAGE + "\n\n"
              "<path> is the checklist.md file, not the task folder.\n"
              "verify: read-only schema check; list: show item addresses; "
              "check: complete selected pending items only.\n"
              "Address <phase>/<item>: phase is the heading label (\"### Phase V3.1\" -> V3.1), not its\n"
              "position; item counts every checkbox in that phase, nested ones included. Run list first.")
        return
    if len(sys.argv) >= 3 and sys.argv[1] in {"list", "check"}:
        if sys.argv[1] == "list" and len(sys.argv) != 3:
            print("Usage: pivan-harness checklist list <path>", file=sys.stderr)
            sys.exit(1)
        from git_mutation_lock import WriterBusy
        from task_resource_fence import AdmissionBusy
        path = resolve_arg(sys.argv[2])
        try:
            item_operation(sys.argv[1], path, sys.argv[3:])
        except (WriterBusy, AdmissionBusy) as exc:
            sys.exit(str(exc))
        except UnicodeDecodeError:
            print(f"Cannot decode checklist file as UTF-8: {path}. "
                  "Save the file as UTF-8 and retry.", file=sys.stderr)
            sys.exit(1)
        except (OSError, ValueError) as exc:
            print(f"Checklist {sys.argv[1]} failed for {path}: {exc}. "
                  "Check the path, permissions, and current list output.", file=sys.stderr)
            sys.exit(1)
        return
    if len(sys.argv) != 3 or sys.argv[1] != "verify":
        print(USAGE, file=sys.stderr)
        sys.exit(1)

    path = resolve_arg(sys.argv[2])
    try:
        if path.is_dir():
            print(f"Expected a checklist file, not a directory: {path}. "
                  f"Pass {path / 'checklist.md'} explicitly.", file=sys.stderr)
            sys.exit(1)
        if not path.is_file():
            print(f"Checklist file not found or not a regular file: {path}. "
                  "Pass an existing readable checklist.md file.", file=sys.stderr)
            sys.exit(1)
        content = path.read_text(encoding="utf-8")
        violations = _verify_content(content, path)
    except UnicodeDecodeError:
        print(f"Cannot decode checklist file as UTF-8: {path}. "
              "Save the file as UTF-8 and retry.", file=sys.stderr)
        sys.exit(1)
    except OSError as exc:
        print(f"Cannot read checklist file: {path}: {exc.strerror or type(exc).__name__}. "
              "Check the file path and read permissions.", file=sys.stderr)
        sys.exit(1)
    if violations:
        for v in violations:
            print(v, file=sys.stderr)
        sys.exit(1)

    print("✅ valid")
    checked, total = summarize_phase_leaves(content)
    percent = derived_progress_percent(content)
    print(f"Checklist completion: {checked}/{total} "
          f"(derived {percent}%; eligible phase-leaf checkboxes)")
    print("Progress is derived from status and phase leaves; it does not authorize Done.")


if __name__ == "__main__":
    main()
