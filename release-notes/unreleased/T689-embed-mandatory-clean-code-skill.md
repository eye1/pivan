---
task: T689
pr: pending
category: Added
release_note_required: true
---

- T689 — Added a balanced clean-code Agent Skill to new Pivan workspaces and made its read explicit before coding/refactoring or new-epic design.
  - Technical: The scaffold-owned skill emphasizes separation of concerns, changeability, behavior evidence, security, observability, reversibility, and production ownership while keeping docs-only, mechanical, and ordinary existing-epic task creation paths conditional and exempt.
  - Risk/Migration: Existing workspaces need the reviewed workspace alignment; normal operators receive the embedded baseline through a future released reinstall.
