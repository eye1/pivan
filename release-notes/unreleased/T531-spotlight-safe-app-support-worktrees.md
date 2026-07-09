---
task: T531
pr: pending
category: Changed
release_note_required: true
---
- T531 — New Pivan task worktrees now default to the app-owned Application Support root with `.metadata_never_index` markers, while legacy workspace worktrees remain discoverable.
  - Technical: Updates the task worktree helper, GUI git discovery, dev-process/worktree audits, Kanban prompt guidance, App Settings, and operator docs for the Spotlight-safe root.
  - Risk/Migration: Existing `repos/_worktrees` worktrees are not moved or deleted automatically; operators can add the displayed Application Support worktree root to macOS Spotlight Privacy for stronger indexing exclusion.
