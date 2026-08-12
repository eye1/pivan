---
task: T765
pr: pending
category: Changed
release_note_required: true
---
- T765 — Split published release-note history into one file per shipped version while keeping `RELEASE_NOTES.md` as the small current-cycle index opened from the About dialog.
  - Technical: updates release-cut/status/body tooling and release-note docs so future cuts write `release-notes/releases/<version>.md` and refresh the index instead of re-growing the top-level file.
  - Risk/Migration: existing shipped release sections are preserved in the new per-version archive layout; no operator action is required beyond normal update flow.
