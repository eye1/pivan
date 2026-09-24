---
task: T0176
pr: pending
category: Fixed
release_note_required: true
---

- T0176 — Task creation now recognizes an already-published commit after a failed push instead of allocating a duplicate ticket or deleting the original task files.
  - Technical: Fresh remote verification retains the original task and receipt identity, including on the final attempt; uncertain or concurrently changed state is preserved for inspection.
  - Risk/Migration: Requires a later compatible installer/reinstall. No receipt protocol change or automatic repair of previously duplicated tasks.
