---
task: T509
pr: pending
category: Changed
release_note_required: true
---
- T509 — Pi readiness "Open docs" buttons now link to the canonical pi.dev docs instead of the raw GitHub repo README.
  - Technical: updated the shared `PI_DOCS_URL` constant in `prerequisite_ops.rs` from `https://github.com/earendil-works/pi-coding-agent` to `https://pi.dev/docs/latest`.
  - Risk/Migration: none.
