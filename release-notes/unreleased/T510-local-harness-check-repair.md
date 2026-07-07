---
task: T510
pr: pending
category: Added
release_note_required: true
---
- T510 — Added a toolbar repair flow for failed or unavailable local harness Check states so operators can start a guided Pi repair session with bounded diagnostics from the Check indicator.
  - Technical: the repair prompt includes local Check state, failing/pending checks, bounded error output, scheduler context, and RepoHub safety gates; it authorizes bounded operational generated-state repair without creating a separate task while preserving task requirements for source/config/policy changes. File-watcher local-check requests now wait for a short quiet window and ignore deleted-file events to reduce non-atomic edit churn.
  - Risk/Migration: none.
