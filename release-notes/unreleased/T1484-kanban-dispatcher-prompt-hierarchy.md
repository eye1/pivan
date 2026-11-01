---
task: T1484
pr: pending
category: Changed
release_note_required: true
---

- T1484 — Kanban task instructions now separate current controls and immediate work from conditional recovery, delivery and completion guidance, without changing execution authority.
  - Technical: Both dispatcher render paths share stage guidance and a strict composer with real-asset parity checks; applicable-spec and current closure-based retention instructions agree.
  - Risk/Migration: No runtime policy, historical task or installed-app migration.
