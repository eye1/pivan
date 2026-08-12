---
task: T773
pr: pending
category: Changed
release_note_required: true
---
- T773 — Strengthened the scaffolded `bash-cli` skill so agents default to grouped, bounded `rg --heading` output for noisy long-path multi-file searches.
  - Technical: Adds scaffold regression coverage for the long-root trigger and grouped-output guidance.
  - Risk/Migration: Existing workspaces need scaffold/workspace alignment or a future scaffold refresh to receive the updated guidance.
