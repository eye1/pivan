---
task: T556
pr: pending
category: Changed
release_note_required: true
---
- T556 — Startup setup can now clone an operator-supplied SSH or HTTPS Git repository into an editable destination, connect only compatible Pivan workspaces, and present Workspace, Prerequisites, and Pi readiness in one ordered flow.
  - Technical: clone review validates host-agnostic remote forms, uses exact process arguments, and retains incompatible cloned content with marker-level feedback instead of selecting it.
  - Risk/Migration: existing selected-workspace and local scaffold flows remain available; incompatible clones require operator review or a different destination before retrying.
