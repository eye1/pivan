---
task: T471
pr: pending
category: Changed
release_note_required: true
---
- T471 — Added memory-retention diagnostics that separate RepoHub backend, WebContent, WebKit GPU/Networking, direct Pi children, defunct direct Pi children, and overall process-tree RSS.
  - Technical: Adds a reusable dev-bridge memory retention smoke that records memory buckets plus mounted/hidden DOM surface proxies across Cockpit Session, General, AI Trace, Diff, and editor diff transitions.
  - Docs: Documents the reusable memory-retention smoke workflow, interpretation guidance, and profiling safety boundaries in `docs/dev-bridge.md`.
  - Risk/Migration: none.
