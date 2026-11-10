---
task: T1694
pr: pending
category: Fixed
release_note_required: true
---

- T1694 — Keep Workspace files fresh with Refresh beside Search and automatic updates for expanded physical tmp folders. Reopening a folder also reloads its contents.
  - Technical: Directory changes are coalesced; watching stays shallow and never follows scratch aliases or recursively subscribes generated trees. Sources remains on demand.
  - Risk/Migration: No data migration or settings change.
