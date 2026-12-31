---
task: T2622
category: Removed
release_note_required: true
---

- T2622 — Remote CI no longer offers Repair on a failed run; Duty handles failed runs, and repairs one it had declined when you ask it.
  - Technical: the dialog, create-and-start and one-time Start path are removed from the app and helper; `duty repair` also takes a declined, still-current run. Create's "Looked after by" no longer lists an open Duty tab.
  - Risk/Migration: a failure from before Duty's cut-off, or in a repository only finished epics list, needs an ordinary task.
