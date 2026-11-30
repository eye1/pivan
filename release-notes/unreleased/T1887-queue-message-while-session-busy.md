---
task: T1887
pr: pending
category: Added
release_note_required: true
---

- T1887 — You can now queue one message while an AI session is working. Enter queues it as a follow-up, Option+Enter as steering, and a row above the composer shows it with an Edit button. The first Esc takes it back into the composer; the next Esc aborts the run.
  - Technical: `prompt` now carries an optional `streamingBehavior` and the GUI uses Pi's `clear_queue`; the message is recorded in the transcript only when Pi delivers it.
  - Risk/Migration: none. Idle sends, attachments and slash commands while busy behave as before.
