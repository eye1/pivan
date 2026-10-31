---
task: T1479
pr: pending
category: Fixed
release_note_required: true
---

- T1479 — Managed Git inspections avoid optional index refreshes by default, retain available Pi call attribution, and recover observed process outcomes after brief diagnostic-store failures.
  - Technical: Explicit CLI/Pi optional-lock settings retain Git semantics; required writes and lock contention remain unchanged. Bounded terminal recovery reconciles one operation without replaying Git. Native background operations do not inherit Pi/task identity.
  - Risk/Migration: Source delivery requires compatible app/runtime adoption. Permanent storage failure or supervisor death can still leave incomplete records; historical lock attribution remains unresolved. No stale-lock removal or historical outcome repair is introduced.
