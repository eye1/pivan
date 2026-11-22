---
task: T1843
pr: pending
category: Fixed
release_note_required: true
---

- T1843 — Session support files now use the same app-owned home as workspace settings, including recovery from an installer-inherited `/var/root` home for a non-root account. Workspace selection and automatic-sync preferences use private, flushed, unique temporary files so failed saves preserve the previous state.
  - Technical: Shared native support owns app paths and durable whole-file replacement; backend checks prevent duplicate app-support path definitions and outward native-support dependencies.
  - Risk/Migration: No migration; existing state remains readable. This does not change Pi's own agent directory or the child process HOME.
