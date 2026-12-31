---
task: T2625
category: Changed
release_note_required: true
---

- T2625 — Session timing shows one **Model work** slice instead of Model wait and Model stream, which could not be told apart reliably. Tool execute, Operator wait and Total are unchanged.
  - Technical: Saved timing uses a new file format. Files from older versions are left untouched until converted once.
  - Risk/Migration: Older app versions cannot read timing saved by this version; they show that time as Unknown and leave the file alone.
