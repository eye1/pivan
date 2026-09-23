---
task: T0997
pr: pending
category: Fixed
release_note_required: true
---

- T0997 — Stop queued workspace refreshes when their watcher is disposed, without letting an old cleanup stop its replacement.
  - Technical: Localize Workspace/Sources browsing and file-entry ownership; separate native watcher transport, pure routing and bounded scheduling from app-level refresh composition.
  - Risk/Migration: No migration or backend change. Sources remains on-demand; already-started native operations are not cancelled.
