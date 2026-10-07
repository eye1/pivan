---
task: T1238
pr: pending
category: Fixed
release_note_required: true
---

- T1238 — Repaired incremental remote CI no longer leaves obsolete task alerts or re-enrolls already-satisfied obligations during finalization.
  - Technical: Failed jobs require actual replacement passes; omitted unaffected jobs use verified complete input evidence. Compatible registration preserves legacy IDs and raw failure/skip history.
  - Risk/Migration: Requires a matching released/installed harness. Unknown workflow versions or incomplete proof remain unresolved; source delivery does not mutate historical tasks or restart the installed app.
