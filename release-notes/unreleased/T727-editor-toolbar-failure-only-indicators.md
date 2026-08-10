---
task: T727
pr: pending
category: Changed
release_note_required: true
---

- T727 — Hid the Editor toolbar local/workspace CI and Remote CI badges for healthy, pending, merge-pending, and unknown states so only failures, unavailable states, or explicit CI monitor errors occupy toolbar space.
  - Technical: Preserves visible failure diagnostics, local Check repair, harness/control CI navigation, Remote CI counts/tooltips, and the existing Git problem-only indicator behavior.
  - Risk/Migration: no migration required.
