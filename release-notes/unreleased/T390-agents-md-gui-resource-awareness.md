---
task: T390
pr: pending
category: Changed
release_note_required: true
---
- T390 — Updated RepoHub GUI resource awareness for the AGENTS.md harness layout.
  - Technical: Workspace validation, Kanban/guided-task prompts, read tracking, and retained command-doc autocomplete now use `AGENTS.md`, `.agents/skills/**`, and `.agents/commands/**` as canonical resources while treating legacy Claude paths as historical compatibility reads.
  - Risk/Migration: Workspaces should use the AGENTS.md/.agents layout from the T124 harness migration; Claude-only workspace markers are no longer accepted as current RepoHub configuration.
