---
task: T794
pr: pending
category: Changed
release_note_required: true
---
- T794 — Updated Pivan's bundled Pi RPC runtime to 0.84.2 so packaged GUI AI sessions use the current embedded Pi CLI.
  - Technical: Keeps the external Node.js minimum at 22.19.0 and preserves the existing bundled/system Pi runtime selection behavior.
  - Risk/Migration: Operators receive the bundled runtime update after a future Pivan app build/release; no manual migration is required.
