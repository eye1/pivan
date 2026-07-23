---
task: T702
pr: pending
category: Added
release_note_required: true
---
- T702 — Added a Cockpit General widget that ranks completed tool calls by elapsed duration and regrouped General so tool-call widgets sit together apart from file/read widgets.
  - Technical: preserves bounded completed-call duration metadata through activity compaction and excludes historical calls without reliable timing.
  - Risk/Migration: existing sessions without duration metadata simply omit those historical calls from the new duration widget.
