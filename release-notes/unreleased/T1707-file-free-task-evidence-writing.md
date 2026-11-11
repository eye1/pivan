---
task: T1707
pr: pending
category: Changed
release_note_required: true
---

- T1707 — Write rich task trace updates directly through safe UTF-8 stdin, without staging duplicate scratch narratives.
  - Existing bullet/file inputs remain supported; logs, attachments and necessary machine artifacts still belong in scratch.
  - Risk/Migration: use the new stdin mode only after a compatible runtime update; no historical files or installed runtime bytes are migrated.
