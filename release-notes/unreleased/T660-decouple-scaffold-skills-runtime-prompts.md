---
task: T660
pr: pending
category: Changed
release_note_required: true
---
- T660 — Decoupled scaffold-owned workspace files from workspace-mutable prompt and plugin seeds so local skills and prompt edits can survive scaffold checks.
  - Technical: Adds an explicit scaffold ownership manifest, additive skill plugin registry validation, and selected-workspace prompt template loading for GUI-owned Pi prompts.
  - Risk/Migration: Existing workspaces must receive the new `.agents/prompts/` seeds and `.agents/skills/plugins.json` alignment before using a released runtime that fails closed on missing prompt files.
