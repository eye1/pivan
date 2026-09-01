---
task: T847
pr: pending
category: Added
release_note_required: true
---
- T847 — Added production-safe chronological UI-blocking profiler diagnostics so freeze captures include bounded recent event timing and redacted context alongside aggregate buckets.
  - Technical: `ui-profiler-summary` and memory diagnostic exports now include capped `recentEvents` with sanitized file-watcher/native-sync metadata.
  - Risk/Migration: none.
