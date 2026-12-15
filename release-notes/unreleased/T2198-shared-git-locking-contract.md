---
task: T2198
category: Internal
release_note_required: true
---

- T2198 — Task creation, workspace sync, workspace publish, finalize and worktree removal now share one Git locking rule; what you see when one of them is busy is unchanged.
  - Technical: one lock contract per runtime owns the shared Git-mutation lock and Pivan-taken index locks; the per-origin `publication.lock` is retired and an unsafe lock file now refuses in native sync too.
  - Risk/Migration: the lock file name and semantics are unchanged, so older apps and helpers still exclude each other; a leftover `publication.lock` is ignored.
