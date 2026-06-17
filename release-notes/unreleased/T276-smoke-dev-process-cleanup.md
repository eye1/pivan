---
task: T276
pr: pending
category: Added
release_note_required: true
---
- T276 — Added a RepoHub GUI dev-process audit and cleanup helper so stale smoke/dev process groups can be inventoried and safely stopped without broad `pkill` patterns.
  - Technical: groups npm/Vite/esbuild/Tauri dev processes by process group, preserves production, IDE language-server, current-task, locked, and non-closed task groups, and requires explicit `cleanup --execute` before sending TERM to stale PIDs.
  - Risk/Migration: cleanup remains conservative and refuses ambiguous groups; operators should review inventory output before executing cleanup.
