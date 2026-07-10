---
task: T544
pr: 416
category: Fixed
release_note_required: true
---
- T544 / PR #416 — Local validation now runs reliably from task worktrees under the app-owned Application Support path, including version consistency and Rust repository-discovery tests.
  - Technical: version checks decode Node file URLs canonically, and repository-discovery fixtures isolate `HOME` without changing production feature-worktree discovery.
  - Risk/Migration: none.
