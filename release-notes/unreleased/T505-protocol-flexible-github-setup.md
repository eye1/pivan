---
task: T505
pr: pending
category: Changed
release_note_required: true
---
- T505 — Startup/setup readiness now accepts either GitHub SSH or HTTPS/GitHub CLI-backed Git access, while keeping SSH as the default clone path and offering HTTPS as a visible clone alternative.
  - Technical: Adds a combined GitHub access prerequisite, preserves transport-specific diagnostics, and wires clone protocol selection through command preview and confirmed clone execution.
  - Risk/Migration: RepoHub still stores no GitHub credentials; operators must configure SSH, Git credential helpers, or `gh auth login` outside the app.
