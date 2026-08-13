---
task: T780
pr: pending
category: Changed
release_note_required: true
---
- T780 — Memory toolbar indicators now show `?` when the backend plus frontend physical footprint is unavailable instead of displaying an RSS diagnostic as the trusted memory value.
  - Technical: RSS/process diagnostics remain available in tooltip and accessibility text, and RSS samples continue to be excluded from footprint trend history.
  - Risk/Migration: none.
