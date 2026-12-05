---
task: T1967
category: Changed
release_note_required: true
---

- T1967 — While an AI session is working, the message bar now shows visible **Queue** and **Steer** buttons, and the placeholder reminds you that Enter queues and Option+Enter steers. A message with pasted images can now be queued or used to steer too: the images are delivered with it, the queued row shows the image count, and Edit or Esc puts the text and images back in the composer.
  - Technical: queued entries own their attachments until delivery, restore or session reset; the `prompt` wire shape is unchanged.
  - Risk/Migration: none.
