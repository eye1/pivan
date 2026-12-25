---
task: T2511
category: Changed
release_note_required: true
---

- T2511 — Coordinator mode is gone: every epic assistant can now start, resume, review, message and close the sessions of tasks it created or watches, with nothing to turn on. Stop only ends the current response.
  - Technical: The permission follows the saved session type, and the mode's button, notices, command and event are removed. A resumed session is an epic assistant only if that conversation was saved as one; its name or a pin can no longer make it one.
  - Risk/Migration: A very old epic assistant with no saved type resumes as an ordinary session; start a new one.
