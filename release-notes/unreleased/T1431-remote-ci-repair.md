---
task: T1431
pr: pending
category: Fixed
release_note_required: true
---

- T1431 — Preserve local tracking refs during origin branch retention on Git 2.56.
  - Technical: Use an unmapped command-only transport remote rather than a literal URL that newer Git can associate with existing tracking refs. Refuse occupied transport namespaces without changing repository configuration.
  - Risk/Migration: Existing deletion proofs and exact-SHA leases remain unchanged. Source delivery does not update installed runtimes.
