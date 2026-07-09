---
task: T534
pr: pending
category: Changed
release_note_required: true
---
- T534 — Moved mandatory task skill prereads out of the generic workspace scaffold guidance and into the guided task-creation and Kanban task-run prompts that need them.
  - Technical: The shipped `AGENTS.md` scaffold now delegates required skill/helper reads to prompt-specific workflows and invoked subflows while prompt tests pin the creation/execution preread contracts.
  - Risk/Migration: Existing live workspaces are unchanged; newly scaffolded workspaces rely on GUI workflow prompts for task-specific read tracking.
