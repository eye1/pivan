---
task: T2641
category: Fixed
release_note_required: true
---

- T2641 — The tool boundary guard now refuses protected folders in many more spellings of a path, including another letter case. The file tools follow the same letter-case rule.
  - Technical: Bash words are resolved in one place before they are checked.
  - Risk/Migration: a command that reaches a protected folder and passed before is now refused.
