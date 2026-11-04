---
task: T1571
pr: 846
category: Fixed
release_note_required: true
---

- T1571 / PR #846 — Preserve portable task-publication directory-replacement and recovery notifications when read-access noise or event bursts fill the notification queue.
  - Technical: Filter access before queue admission and retain errors/rescans in a separate fault latch. Deterministic regressions cover the lost-hint interleaving without increasing the existing replacement deadline.
  - Risk/Migration: The production macOS directory-vnode adapter is unchanged. Source delivery does not install or restart Pivan.
