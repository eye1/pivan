---
task: T342
pr: 207
category: Changed
release_note_required: true
---
- T342 — Guided task creation now instructs the agent to run a bounded duplicate/overlap lookup against the target epic's `INDEX.md` instead of loading the full epic index into context, reducing redundant context reads during task-creation sessions while preserving duplicate/overlap detection.
  - Technical: Replaced the mandatory full `INDEX.md` preread and the "Read for task lookup" hint in `buildGuidedCreateTaskPrompt` with bounded grep/scan instructions; `epic.md` remains a required preread.
  - Risk/Migration: none.
