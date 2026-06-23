---
task: T393
pr: pending
category: Fixed
release_note_required: true
---
- T393 — Updated harness workspace detection so the current restructured layout with `AGENTS.md` and `scripts/agent/` is accepted without requiring legacy root `CLAUDE.md` or `.claude/commands/` markers.
  - Technical: aligns production/dev launch helpers, worktree/process utilities, and workspace setup validation with current and legacy marker sets.
  - Risk/Migration: legacy `CLAUDE.md` / `.claude/commands/` workspaces remain accepted for compatibility.
