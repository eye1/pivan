---
task: T213
pr: pending
category: Fixed
release_note_required: true
---
- T213 — Fixed raw GitHub PR URLs in Pi RPC assistant output so completion summaries such as `PR merged: https://github.com/.../pull/64` render as clickable safe-link controls.
  - Technical: extends the Pi activity markdown renderer to autolink raw `http(s)` URLs while preserving Markdown links, code-block safety, and the existing safe opener path.
  - Risk/Migration: none.
