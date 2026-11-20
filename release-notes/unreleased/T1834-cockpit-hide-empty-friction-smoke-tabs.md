---
task: T1834
pr: pending
category: Changed
release_note_required: true
---

- T1834 — The Cockpit tab rail now shows Friction only when the task has friction entries and Smoke only when it has screenshots, instead of opening empty panes.
  - Technical: Rail and active-tab fallback share one availability input. A selected tab that becomes hidden shows Session without changing the saved selection, and a tab still loading never ejects the one you are viewing.
  - Risk/Migration: none; other tabs, badges and order are unchanged.
