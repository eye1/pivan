"""Standard-library-only task artifacts shared by Python, Rust and app smoke tests."""
import importlib.util
from pathlib import Path
import sys

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"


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
    if str(AGENT) not in sys.path:
        sys.path.insert(0, str(AGENT))
    spec = importlib.util.spec_from_file_location("ready_fixture_sync", AGENT / "rh-sync-progress.py")
    sync = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sync)
    row = sync.format_task_index_row(task, task_id, sync.make_progress_bar(0), "🟡 Not started")
    index = task.parent / "INDEX.md"
    existing = index.read_text() if index.exists() else "# Index\n"
    if row not in existing:
        index.write_text(existing + "\n" + row + "\n")
    return task
