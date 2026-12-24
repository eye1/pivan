---
task: T2476
category: Added
release_note_required: true
---

- T2476 — Turn on **Duty** for an epic and Pivan picks up finished tasks and friction that no coordinator watches.
  - Technical: repeated task saves open just one Duty session per epic. It has limited permissions and closes itself when nothing is left.
  - Risk/Migration: off by default. Needs matching app and runtime versions.
