---
task: T1236
pr: pending
category: Added
release_note_required: true
---

- T1236 — Return to the last viewed open file with the new Editor main tab or ⌘7. Editor includes read-only documents and images, falls back to another viewed open file after closure, and guides you to Sidebar Files when none remain.
  - Risk/Migration: Recall lasts only for the current workspace/app session; closed files are not reopened. Existing editing, autosave and startup navigation are unchanged.
