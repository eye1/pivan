from pathlib import Path
import sys

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
if str(AGENT) not in sys.path:
    sys.path.insert(0, str(AGENT))

from task_index_checklist import read_checklist_state
from task_index_rules import (
    TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, format_task_index_row, insert_task_row, make_progress_bar,
)


def checklist_index_row(task):
    _, status, pct = read_checklist_state(task / "checklist.md")
    task_id = task.name.split("-", 1)[0]
    return format_task_index_row(task.name, task_id, make_progress_bar(pct), status)


def finalize(task):
    task.mkdir(parents=True, exist_ok=True)
    task_id = task.name.split("-", 1)[0]
    (task / "checklist.md").write_text(f"""# Task {task_id} — Ready fixture
← [epic](../INDEX.md)
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 Not started
**Epic:** {task.parent.name}
**Progress:** □□□□□□□□□□ 0%
**Task creation state:** finalized
**Technical specification:** not applicable — isolated docs fixture

## 👉 What's left
- [ ] Verify the isolated fixture.

## Goal
Exercise verified background handoff without a provider or operator workspace mutation.
""")
    (task / "plan.md").write_text("← [checklist](checklist.md)\n\n# Plan\n\nProduce isolated evidence; no source or production changes.\n")
    (task / "trace.md").write_text("← [checklist](checklist.md)\n\n# Trace\n\nCreation complete; all creator writes end before handoff.\n")
    row = checklist_index_row(task)
    index = task.parent / "INDEX.md"
    lines = index.read_text().splitlines() if index.exists() else [
        "# Index", "", TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR,
    ]
    lines, inserted = insert_task_row(lines, task_id, row)
    if inserted:
        index.write_text("\n".join(lines) + "\n")
    return task
