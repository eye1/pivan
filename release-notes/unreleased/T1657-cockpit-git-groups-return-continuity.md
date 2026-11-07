---
task: T1657
pr: pending
category: Changed
release_note_required: true
---

- T1657 — Cockpit Git shows Uncommitted and Committed files together per repository, with a compact refresh button. Returning to a recent task restores its selected comparison and review position while Git revalidates.
  - Technical: Retains four in-app reviews with scope-aware selection, detached viewport snapshots and stale-response protection. Workspace or checkout-association replacement invalidates incompatible reviews.
  - Risk/Migration: No persistent state or Git write authority; source delivery does not update the installed app.
