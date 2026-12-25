---
task: T2511
category: Fixed
release_note_required: true
---

- T2511 — A resumed session is an epic assistant only if that conversation was saved as one; its name or a pin can no longer make it one or take it away.
  - Technical: Native resolves the live session type at launch and on conversation changes, and name recognition is removed.
  - Risk/Migration: A very old epic assistant with no saved type resumes as an ordinary session; start a new one.
