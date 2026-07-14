---
task: T560
pr: pending
category: Changed
release_note_required: true
---
- T560 — Pivan now creates task worktrees for GUI, workspace, and arbitrary cataloged repositories under one app-owned Application Support root, with Spotlight markers created before worktree content and migration-safe audit evidence for legacy roots.
  - Technical: adds the installed `pivan-harness task-worktree` command, collision-safe repository/branch path resolution, explicit root overrides, generic GUI discovery coverage, and read-only legacy migration planning that rejects unregistered parent-Git false positives.
  - Risk/Migration: active, dirty, unpushed, process-owned, locked, or unregistered legacy entries remain blocked for explicit resolution; cleanup never treats age or parent Git discovery as deletion proof.
