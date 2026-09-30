---
task: T1108
pr: pending
category: Changed
release_note_required: true
---

- T1108 — Compatible schema-v3 tasks can record checklist progress, phase and blocked work independently of worker connection or check outcomes; Kanban and Cockpit show declaration freshness and worker facts separately.
  - Technical: Adds a concise snapshot/checkpoint API with optimistic concurrency and exact interrupted-pair reconciliation. Resume and worker settlement preserve declared phase; existing validation, approval and delivery gates remain enforced.
  - Risk/Migration: Source support only. Production task creation remains on the existing profile pending coordinated later adoption; no live task migration, installed-channel upgrade or new launch/close permission.
