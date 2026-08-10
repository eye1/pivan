---
task: T728
pr: pending
category: Fixed
release_note_required: true
---
- T728 — Upgraded the bundled Pi RPC runtime to 0.84.1 and aligned Pivan's streaming lifecycle with Pi settlement events so retries, tool failures, tool-output progress, and final Idle state remain truthful.
  - Technical: `agent_settled` now owns normal run settlement; `agent_end`, message completion, compaction, retry, and queue progress stay non-terminal while bounded live tool-output updates replace cumulative previews.
  - Risk/Migration: GUI AI sessions require external Node.js 22.19.0 or newer; normal operators receive the bundled runtime update through a later released installer/reinstall.
