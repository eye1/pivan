---
task: T0173
pr: pending
category: Fixed
release_note_required: true
---

- T0173 — Local validation recovery now uses isolated focused commands and bounded, evidence-backed retry guidance rather than unnecessary approval stops.
  - Technical: `scripts/local-full-ci.sh --focused -- command [args...]` shares canonical session isolation and managed Python preparation. Portable final pytest emits slow-test stack diagnostics after 120 seconds without cancelling tests or changing their result.
  - Risk/Migration: No install or configuration migration. Focused checks never replace final validation; repeated, ambiguous and safety-sensitive failures remain blockers.
