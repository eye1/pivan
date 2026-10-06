---
task: T1192
pr: pending
category: Fixed
release_note_required: true
---

- T1192 — Locally complete, safely merged tasks can finish while registered hosted CI failures remain visible asynchronous obligations, rather than requiring a CI-only operator handoff.
  - Technical: Retain failed enrollment and raw history, verify successful replacement coverage, and reconcile eligible CI-only lifecycle failures only through the authorized canonical finalizer.
  - Risk/Migration: Requires a compatible Pivan update; explicit hosted gates, local failures, protections and independent safety gates remain blocking. No automatic repair, task reopening or new execution consent.
