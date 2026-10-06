---
task: T1201
pr: pending
category: Changed
release_note_required: true
---

- T1201 — Pivan now supplies `/rh-hygiene` in working sessions without a workspace command copy, including after resume.
  - Technical: One explicit native Pi prompt ships in the immutable app-owned resource package; same-name prompt collisions select the bundled command with native provenance diagnostics, and GUI autocomplete preserves its native approval description over retained legacy documentation.
  - Risk/Migration: Audit remains the default and `apply` is not cleanup consent. Legacy/custom commands are never automatically removed. Keep old copies until compatible installed behavior is verified; restore them before using an older runtime. No release/install/restart or cleanup is performed by this change.
