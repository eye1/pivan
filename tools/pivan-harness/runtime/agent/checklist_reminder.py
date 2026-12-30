#!/usr/bin/env python3
from __future__ import annotations

import re
import sys
import time
from pathlib import Path

from checklist_items import index_items
from checklist_progress import summarize_phase_leaves, task_status

DELIVERY = "delivery"
CLOSE = "close"
EVENTS = (None, DELIVERY, CLOSE)
ITEM_TEXT_LIMIT = 72


def _age(seconds: float) -> str:
    minutes = int(max(seconds, 0) // 60)
    if minutes < 1:
        return "just now"
    if minutes < 60:
        return f"{minutes}m ago"
    if minutes < 48 * 60:
        return f"{minutes // 60}h {minutes % 60}m ago"
    return f"{minutes // (24 * 60)}d ago"


def _item_text(line: str) -> str:
    text = " ".join(re.sub(r"^\s*[-*+]\s+\[[ xX-]\]\s*", "", line).split())
    return text if len(text) <= ITEM_TEXT_LIMIT else text[:ITEM_TEXT_LIMIT - 1].rstrip() + "…"


def reminder_lines(content: str, *, event: str | None, checklist: str,
                   seconds_since_change: float, only_pending: bool = False) -> list[str]:
    if event not in EVENTS:
        raise ValueError(f"unknown checklist reminder event: {event!r}")
    status = re.split(r"\s+[—–-]\s+", task_status(content) or "", maxsplit=1)[0]
    if status != "🟡 In progress":
        return []
    checked, total = summarize_phase_leaves(content)
    if not total or (only_pending and checked == total):
        return []
    try:
        pending = next((item for item in index_items(content).values() if item.state == " "), None)
    except ValueError:
        return []
    if checked == total:
        position = "all items ticked"
    elif pending is None:
        position = "next unchecked item has no phase selector"
    else:
        position = f'next {pending.address} "{_item_text(pending.text)}"'
    lines = [f"CHECKLIST: {checked}/{total} ticked; {position}; "
             f"checklist.md last changed {_age(seconds_since_change)}."]
    fix = f"pivan-harness checklist check {checklist} <phase>/<item>"
    if event == DELIVERY and checked == 0:
        lines.append("WARN: work has reached Validation/Delivery but no checklist item is ticked. "
                     f"Tick each finished item now: {fix}")
    elif event == CLOSE and checked < total:
        lines.append(f"WARN: {total - checked} checklist item(s) remain unchecked at completion. "
                     f"Tick the ones that are actually finished now ({fix}); leave unfinished "
                     "work unchecked and explain it. Never tick an item just to pass.")
    return lines


def collect(task_dir: Path, event: str | None = None, *, now: float | None = None,
            only_pending: bool = False) -> list[str]:
    try:
        task_dir = Path(task_dir)
        checklist = task_dir / "checklist.md"
        if not checklist.is_file() or not (task_dir / "kanban.json").is_file():
            return []
        try:
            content = checklist.read_bytes().decode("utf-8")
        except UnicodeDecodeError:
            return []
        age = (time.time() if now is None else now) - checklist.stat().st_mtime
        return reminder_lines(content, event=event, checklist=str(checklist), seconds_since_change=age,
                              only_pending=only_pending)
    except Exception as error:
        print(f"  note: checklist reminder unavailable: {error}", file=sys.stderr)
        return []


def quiet_lines(task_dir: Path, workspace: Path, since_ms: int, file_changed: bool) -> list[str]:
    from checklist_worktree_changes import changed_since
    from task_scratch import task_workspace

    task_workspace(task_dir, workspace)
    if (task_dir / "kanban.json").is_symlink():
        return []
    lines = collect(task_dir, only_pending=True)
    if not lines or not (file_changed or changed_since(task_dir, workspace, since_ms)):
        return []
    return [lines[0] + " Note from Pivan, not tool output: tick anything already finished "
            "(pivan-harness checklist check <checklist> <phase>/<item>); if nothing is, carry on."]


def emit(task_dir: Path, event: str | None = None) -> None:
    for line in collect(task_dir, event):
        print(line)


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) == 5 and args[1] == "--quiet" and args[4] in ("file", "worktree"):
        try:
            for line in quiet_lines(Path(args[0]), Path(args[2]), int(args[3]), args[4] == "file"):
                print(line)
        except Exception as error:
            print(f"  note: quiet checklist reminder unavailable: {error}", file=sys.stderr)
        return 0
    event = None
    if len(args) == 3 and args[1] == "--event" and args[2] in (DELIVERY, CLOSE):
        event = args[2]
    elif len(args) != 1:
        print("  note: checklist reminder skipped: usage <task-dir> [--event delivery|close]", file=sys.stderr)
        return 0
    emit(Path(args[0]), event)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
