---
task: T599
pr: pending
category: Removed
release_note_required: true
---
- T599 — Removed the retained `/rh-research` command document from the workspace scaffold so new workspaces advertise only `/rh-hygiene` under `.agents/commands/`.
  - Technical: Updated harness validation fixtures to require only the remaining retained command document.
  - Risk/Migration: Existing historical task artifacts may still mention `/rh-research`, but new scaffolded workspaces no longer include or require it.
