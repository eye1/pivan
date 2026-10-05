---
task: T1157
pr: pending
category: Removed
release_note_required: true
---

- T1157 — Retire the duplicated checklist What's left panel and authoring requirement; Phases remain the execution/progress source.
  - Technical: Historical summaries are hidden in checklist preview and Cockpit, tolerated by source verification, and omitted from new task stubs. Raw Markdown and diffs preserve their original text; independent readiness and safety gates remain.
  - Risk/Migration: Source-only delivery. Adoption requires a separately authorized compatible app/harness installation and workspace-guidance alignment; no historical checklist cleanup is needed.
