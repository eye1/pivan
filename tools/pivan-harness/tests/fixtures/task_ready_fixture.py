import importlib.util
from pathlib import Path
import sys

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


def load_sync():
    if str(AGENT) not in sys.path:
        sys.path.insert(0, str(AGENT))
    spec = importlib.util.spec_from_file_location("ready_fixture_sync", AGENT / "rh-sync-progress.py")
    sync = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sync)
    return sync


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
    sync = load_sync()
    row = sync.format_task_index_row(task, task_id, sync.make_progress_bar(0), "🟡 Not started")
    index = task.parent / "INDEX.md"
    lines = index.read_text().splitlines() if index.exists() else [
        "# Index", "", sync.TASK_TABLE_HEADER, sync.TASK_TABLE_SEPARATOR,
    ]
    lines, inserted = sync.insert_task_row(lines, task_id, row)
    if inserted:
        index.write_text("\n".join(lines) + "\n")
    return task
