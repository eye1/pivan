---
task: T0254
category: Changed
release_note_required: true
---

- T0254 — The built-in `bash-cli` guidance now warns that Bash skips `set -e` inside `if` conditions and `&&`/`||` lists, and shows how to run several checks so the first failure stops the batch and its exit status is reported.
  - Technical: Adds one paragraph and a three-line example to `src-tauri/harness-skills/.agents/skills/bash-cli/SKILL.md`; the example is correct with and without an outer `set -e`.
  - Risk/Migration: none.
