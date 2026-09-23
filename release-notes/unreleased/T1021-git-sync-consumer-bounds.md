---
task: T1021
pr: pending
category: Internal
release_note_required: true
---

- T1021 — Documented and narrowed Git-sync helper dependencies for maintainers without changing sync behavior.
  - Technical: Fifteen consumers reuse existing Git, summary and workspace-path roles instead of requiring the full bundle; compiler-checked contracts and connected Git tests preserve the boundary.
  - Risk/Migration: none; native commands, retries, admission lifetimes and partial-effect semantics are unchanged.
