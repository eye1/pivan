---
task: T828
pr: pending
category: Fixed
release_note_required: true
---
- T828 — Fixed the Pi tool-boundary guard so scoped `rg`/`grep` searches are not blocked just because the search pattern mentions path-like text while the actual search roots stay inside selected workspace, repository, or task-worktree paths.
  - Technical: grep-like option operands such as `--max-columns` and `--max-count` are no longer mistaken for the search pattern, while real broad filesystem targets remain blocked.
  - Risk/Migration: none.
