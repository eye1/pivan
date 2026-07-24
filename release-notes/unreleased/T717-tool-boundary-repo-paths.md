---
task: T717
pr: pending
category: Fixed
release_note_required: true
---
- T717 — Reduced Pivan tool-boundary false positives so bounded `rg`/`grep` commands against exact repository paths can search for repository-root examples without being blocked.
  - Technical: Standard Pivan repositories-root default expressions are allowed only when they target a concrete repository child; parent roots and broad macOS privacy roots still fail closed.
  - Risk/Migration: none.
