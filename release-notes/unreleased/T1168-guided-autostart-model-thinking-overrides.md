---
task: T1168
pr: pending
category: Added
release_note_required: true
---

- T1168 — Choose a separate implementation model and thinking level beside Autostart implementation in Create task, independently of planning-session choices.
  - Choices are session-only; unset values use implementation-time App Settings defaults, and unavailable choices retain warning/fallback behavior. Existing handoff safety gates and background navigation are unchanged.
