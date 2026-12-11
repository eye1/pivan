---
task: T2053
category: Added
release_note_required: true
---

- T2053 — Epic assistants keep an epic trace of operational work, decisions and status checkpoints that no task records, shown in the cockpit Trace tab.
  - Technical: `pivan-harness trace append` creates `epics/<epic>/trace.md` on first use; `notes.md` holds ideas only.
