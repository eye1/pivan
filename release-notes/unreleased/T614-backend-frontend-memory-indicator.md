---
task: T614
pr: pending
category: Changed
release_note_required: true
---
- T614 — Changed the toolbar memory indicator's primary number to show backend plus frontend physical footprint, excluding WebKit helper processes and spawned Pi sessions from the main leak-relevance signal.
  - Technical: trend history, tooltip text, and accessible labels now use the same backend+frontend footprint metric while keeping RSS/helper/Pi details as concise fallback diagnostics.
  - Risk/Migration: none.
