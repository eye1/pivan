---
task: T820
pr: pending
category: Changed
release_note_required: true
---
- T820 — Clarified the Epic assistant prompt so workspace-only tracked edits require an owning task without implying an app/source PR, while app/source changes still preserve the normal PR flow.
  - Technical: Updates the fallback prompt, scaffold template, and prompt regression tests for the workspace-only versus source-repo boundary.
  - Risk/Migration: Existing scaffolded workspaces may need scaffold refresh or app update to receive the new prompt baseline.
