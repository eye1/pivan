---
task: T1406
pr: pending
category: Added
release_note_required: true
---

- T1406 — Managed CLI and Pi Git executions retain private, bounded operation records for diagnosing interrupted and overlapping activity without changing Git locking or granting recovery authority.
  - Technical: Atomic per-operation snapshots include sanitized operation, checkout/index and process identity, available task context and observed exit; single-ID lookup and doctor diagnostics expose unavailable evidence honestly.
  - Risk/Migration: Requires compatible app/harness delivery. External or bypassing Git is not covered; native direct-Git and helper-lock attribution remain separate work. Records never prove who created an index lock or authorize its removal.
