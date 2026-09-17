---
task: T0939
pr: pending
category: Added
release_note_required: true
---

- T0939 — App Settings now offers a remembered, default-on tool-boundary guard switch. Changes apply to the next tool call across existing and future GUI AI sessions, including Kanban, without restarting them.
  - Risk/Migration: Turning it off suppresses only this guard’s blocks and warnings and may trigger macOS privacy prompts; other policies and permissions remain unchanged. Missing or invalid runtime configuration keeps protection on.
