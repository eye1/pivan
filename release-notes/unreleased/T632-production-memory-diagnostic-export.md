---
task: T632
pr: pending
category: Added
release_note_required: true
---
- T632 — Added a production-safe memory diagnostic export that operators can copy from About Diagnostics or fetch from the capture-only bridge when a high-memory `pivan://localhost` run needs bounded evidence without restarting.
  - Technical: the export includes build/origin identity, memory RSS and physical-footprint buckets, WebKit helper and Pi child buckets, DOM/session/activity counters, and redacted UI-profiler summary data.
  - Risk/Migration: none; production capture-only bridge remains limited to read-only diagnostics and self-snapshot capture.
