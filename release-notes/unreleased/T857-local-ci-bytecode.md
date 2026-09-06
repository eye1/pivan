---
task: T857
pr: pending
category: Fixed
release_note_required: true
---

- T857 — Keep local CI profiles stable when Python import caches are present, without manual cache cleanup or caller environment overrides.
  - Technical: Fast/final validation and standalone applicability suppress bytecode writes; existing untracked bytecode is ignored without hiding tracked changes or other files in cache directories.
  - Risk/Migration: Update the source checkout to receive this repo-local tooling fix; no app reinstall required.
