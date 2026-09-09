---
task: T0900
pr: pending
category: Changed
release_note_required: true
---

- T0900 — Updated the bundled Pi coding runtime to 0.85.1 for GUI AI sessions.
  - Technical: Keeps the exact locked dependency, bundled CLI entrypoint, and external Node.js 22.19.0 minimum; system Pi remains an explicit override.
  - Risk/Migration: A future Pivan app update delivers the new runtime; no global Pi or Node update is performed.
