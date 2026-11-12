---
task: T1717
pr: pending
category: Changed
release_note_required: true
---

- T1717 — Retained task attachments and outputs, including small text and submitted images, now use primary-workspace Artifacts rather than task content. Ordinary close no longer requires attachment commits; existing content stays readable under Legacy content.
  - Risk/Migration: Artifacts are local-only and are not protected by Git sync. Independent backup is optional. No existing content is moved or deleted; old installed participants need separately authorized compatible adoption.
