---
task: T1971
category: Fixed
release_note_required: true
---

- T1971 — File paths in Bash tool calls are now clickable almost every time, including inside heredocs, `$(…)`, groups, `||` lists and `if`/`for` bodies, and in printed output after `=` or before `:text`. Any file in the task scratch folder links, not just logs.
  - Risk/Migration: links are now derived from the command text rather than proven, so a guessed path can occasionally point at a file that does not exist; the tooltip shows the resolved path and opening it shows the normal "not found" state.
