---
task: T1884
pr: pending
category: Changed
release_note_required: true
---

- T1884 — Pivan now bundles Pi 1.7.0 (from 1.5.2) for GUI AI sessions, picking up upstream RPC session-replacement, large-output and retry fixes. Saved sessions, models and Pivan's explicit cache-warming consent are unchanged.
  - Technical: exact pinned Pi package family 1.7.0 in the bundled lock (provider SDK transitive updates); preparation and runtime diagnostics expect 1.7.0; Node >=22.19.0 and the Claude Code and parser pins are unchanged. Pi's new `Warning:` stderr lines are covered by a non-terminal regression.
  - Risk/Migration: none for saved sessions or settings; provider default-model changes apply only where Pi's own defaults are used.
