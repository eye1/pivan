---
task: T1070
pr: pending
category: Changed
release_note_required: true
---

- T1070 — Contributor documentation now distinguishes selected-workspace development policy from repository runbooks, keeping setup, validation, smoke and PR instructions usable without a particular workspace checkout.
  - Technical: Stable workflow headings and shipped harness contracts remain in the source repository; E0005 approvals are maintained through its workspace epic policy route.
  - Risk/Migration: No runtime or safety-policy changes; existing task reading routes remain supported.
