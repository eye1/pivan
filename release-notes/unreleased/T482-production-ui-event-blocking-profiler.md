---
task: T482
pr: pending
category: Added
release_note_required: true
---

- T482 — Added a production-safe UI-blocking profiler that can be enabled through the local bridge to rank RepoHub GUI responsiveness bottlenecks by total blocking time and frequency during multi-session typing workloads.
  - Technical: Aggregates bounded in-memory buckets for DOM input-event context, Redux actions, Pi RPC handlers, file-watcher routes, existing perf-trace timings, and main-thread stalls with safe attribution and redacted metadata.
  - Risk/Migration: Diagnostics remain off by default; use `node scripts/ui-blocking-profiler.mjs enable|summary|disable` when collecting evidence.
