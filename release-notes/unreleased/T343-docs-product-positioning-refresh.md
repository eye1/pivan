---
task: T343
pr: 206
category: Changed
release_note_required: true
---
- T343 / PR #206 — Refreshed public/operator docs positioning to reflect the accepted product pitch ("Kanban + Cockpit for Agentic Coding").
  - README reframed: RepoHub is positioned as the operator layer for agentic coding, with a product-positioning section naming Kanban, guided task creation, autonomy/HITL gates, the live cockpit, worktree parallelism, and the local-first data-trust boundary (no database, no cloud, no telemetry).
  - Added `docs/product-overview.md` (product positioning, five-step product loop, features, operator UI flow for selecting a task and choosing autonomy/HITL, data-trust boundary), linked from the README Docs table.
  - `docs/repohub-gui-overview.md` now points to the product overview; kept agent-quickstart-scoped.
  - Risk/Migration: docs-only; no product code, behavior, install, or build changes.
