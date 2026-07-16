---
task: T592
pr: pending
category: Changed
release_note_required: true
---
- T592 — Workspace scaffold documentation files are now checked as required template content, so missing or changed scaffold docs appear in workspace drift diagnostics.
  - Technical: Extends backend template-drift ownership to `docs/` scaffold files and covers fresh scaffold copy plus missing/changed docs in Rust tests.
  - Risk/Migration: Existing workspaces with locally customized scaffold docs may now see drift diagnostics for those files.
