---
task: T1486
pr: pending
category: Changed
release_note_required: true
---

- T1486 — Control the tool-boundary guard with a checkbox at the far right of each live Cockpit header, including taskless sessions, instead of an app-wide Settings switch.
  - Each session starts or resumes with the guard enabled. Changes affect only that session’s next tool calls and are not saved; returning to an already-live session retains its choice. Frontend-only reattachment preserves the surviving runtime value.
  - Risk/Migration: old saved global choices are ignored. Disabling may trigger macOS privacy prompts; other policies and permissions remain unchanged. Frontend/native changes must ship together; no storage migration is needed.
