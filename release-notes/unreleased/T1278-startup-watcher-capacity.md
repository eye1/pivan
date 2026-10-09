---
task: T1278
pr: pending
category: Fixed
release_note_required: true
---

- T1278 — Prevent startup crashes when opening a large workspace from Finder with macOS's low inherited file-descriptor limit.
  - Technical: The macOS file watcher reserves capacity for its admitted paths before registration and growth, increasing only Pivan's own soft limit within unchanged hard/kernel ceilings while preserving child-process stdio capacity.
  - Risk/Migration: No system-wide limit or saved workspace/session changes. Capacity that exceeds existing ceilings still fails explicitly.
