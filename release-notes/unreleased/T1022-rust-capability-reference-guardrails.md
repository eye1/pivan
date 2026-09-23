---
task: T1022
pr: pending
category: Internal
release_note_required: true
---

- T1022 — Rust architecture checks now catch undeclared capability dependencies beyond `*_ops` names, including aliases and re-export routes.
  - Technical: Actual module declarations resolve to checked ownership and exact justified file edges; existing core/Cargo and native ops protections remain in place.
  - Risk/Migration: No runtime behavior changes. New Rust relationships or unsupported source forms require explicit inventory and checker review.
