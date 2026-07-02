---
task: T479
pr: pending
category: Changed
release_note_required: true
---
- T479 — Startup readiness now warns when a selected workspace's template-owned harness files differ from the app-maintained scaffold, while ignoring developer-added workspace extras as informational detail.
  - Technical: refreshed the scaffold's reusable harness files and added a repeatable scaffold drift check for future sync audits.
  - Risk/Migration: none; the mismatch check is read-only and non-blocking.
