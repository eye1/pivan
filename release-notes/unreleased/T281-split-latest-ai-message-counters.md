---
task: T281
pr: pending
category: Changed
release_note_required: true
---
- T281 — Split the Cockpit General tab's Latest AI message counter into separate `Assistant N` and `Thinking N` tags so operators can distinguish captured assistant output from thinking context at a glance.
  - Technical: derives both counts from the existing AI session message context without changing latest-message preview selection or AI-message picker behavior.
  - Risk/Migration: none.
