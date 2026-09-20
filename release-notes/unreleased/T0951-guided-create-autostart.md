---
task: T0951
pr: pending
category: Added
release_note_required: true
---

- T0951 — Guided Create can opt into starting verified tickets in separate background implementation sessions, using saved Kanban approval gates and app-default AI settings without changing your current view.
  - Technical: Consent is remembered per workspace for this app run; each ticket uses a verified native handoff and a shared manual/automatic startup claim. Incomplete, foreign, replayed and uncertain requests never silently start another worker.
  - Risk/Migration: Upgrade the app and packaged harness together. Older combinations preserve ticket creation and require manual Kanban Start. An interrupted startup requires inspecting its recorded session and using Resume rather than blindly starting again.
