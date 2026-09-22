---
task: T0980
pr: pending
category: Internal
release_note_required: true
---

- T0980 — Document and independently test source-checkout safety and workspace watcher routing while preserving on-demand Sources refresh.
  - Technical: Source admission/use cases and pure watch classification now live in framework-independent Rust capabilities; native filesystem, notify lifetime and Tauri delivery remain adapters.
  - Risk/Migration: No command, event, persisted-state or refresh-policy changes; no migration required.
