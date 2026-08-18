---
task: T808
pr: pending
category: Fixed
release_note_required: true
---
- T808 — Fixed scaffold Kanban validation examples so workspace drift diagnostics no longer depend on obsolete or selected-workspace-specific task paths.
  - Risk/Migration: existing workspaces may need to align scaffold-owned docs/schema files with the updated scaffold to clear byte-level drift warnings.
