---
task: T1471
pr: pending
category: Changed
release_note_required: true
---

- T1471 — Restore one production Pivan runtime per machine user without stopping existing sessions; development instances remain isolated.
  - Removed: overlap-only workspace-effect locks, inherited-descriptor command supervision and cross-instance Git, backup, process-cleanup and retention cadence. Independent Git/index, publication, Start/session and resource safety remains.
  - Technical: kernel process-lifetime admission rejects a second runtime, releases on exit/crash and supports bounded genuine-parent restart; no stale-PID cleanup or production environment bypass.
  - Risk/Migration: an already-running overlap-enabled older version cannot be retroactively excluded. Matching app/helper installation is separate; no installed-app action or legacy coordination-file deletion is performed.
