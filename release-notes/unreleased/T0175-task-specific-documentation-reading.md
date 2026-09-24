---
task: T0175
pr: pending
category: Changed
release_note_required: true
---

- T0175 — Agent documentation now routes from a compact core to task-specific sections and verified code/test owners, avoiding unrelated CI and release-runbook reads for ordinary changes.
  - Technical: Future task prompts name section-level prerequisites; shared boundary descriptions have canonical owners.
  - Risk/Migration: Safety gates, baseline skills and explicit existing task reads remain binding. Source merge does not update installed prompts; selected-workspace policy and mutable seeds align separately.
