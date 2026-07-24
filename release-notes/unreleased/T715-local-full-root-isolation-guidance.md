---
task: T715
pr: pending
category: Changed
release_note_required: true
---

- T715 — Documented the local-full root-isolation contract so GUI Pi sessions keep using the canonical `npm run ci:local-full` command instead of caller-side environment-unset workarounds.
  - Technical: Current main already unsets Pivan root variables inside the local-full test and coverage stages; the new guidance routes any recurrence to source freshness or owner-specific hardening.
  - Risk/Migration: none.
