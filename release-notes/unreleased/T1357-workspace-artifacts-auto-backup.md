---
task: T1357
pr: pending
category: Added
release_note_required: true
---

- T1357 — Opt into selected-workspace artifact Drive backups in Settings, with event-driven work, hourly fallback, manual retry and native Scheduler visibility.
  - Technical: Non-hidden regular artifacts files of any type use verified one-way rclone copy/update; all starts share a two-minute minimum and one in-flight job. Existing immutable catalog CLI behavior is unchanged.
  - Risk/Migration: Defaults Off for every workspace. Enabling intentionally replaces different remote content, never deletes remote-only files, and requires a separately configured private Drive remote. Disable stops future automatic work, not admitted uploads or previous replacements. Source delivery does not install or release the app.
