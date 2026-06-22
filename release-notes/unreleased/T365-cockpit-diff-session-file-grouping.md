---
task: T365
pr: 229
category: Changed
release_note_required: true
---
- T365 / PR #229 — Cockpit Diff now groups Pi-captured edits by file across the whole active session, with per-file edit navigation and a safe All edits view only when the captured before/after chain can be aggregated truthfully.
  - Technical: Hunk-only Pi tool-result diffs remain individual-edit only; Pi write/new-file and Pi-captured deletion payloads are surfaced in the session-file edit sequence when before/after data is available.
  - Risk/Migration: none.
