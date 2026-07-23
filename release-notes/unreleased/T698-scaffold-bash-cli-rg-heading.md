---
task: T698
pr: pending
category: Changed
release_note_required: true
---
- T698 — Updated the bundled workspace Bash CLI guidance so large multi-file ripgrep searches can use `rg --heading` to group results by file while keeping exact-root and output-budget safety rules.
  - Risk/Migration: Existing installed builds and workspaces receive the scaffold wording only after the updated app/scaffold baseline is installed or aligned.
