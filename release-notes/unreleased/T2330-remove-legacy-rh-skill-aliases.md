---
task: T2330
category: Removed
release_note_required: true
---

- T2330 — Removed legacy `rh-*` built-in skill alias routing from the session prompt addendum, workspace scaffold `AGENTS.md`, and plugin target validation while keeping historical skill-generation retention intact.
  - Risk/Migration: Workspace `.agents/skills/plugins.json` entries targeting `rh-epic`, `rh-gh-git`, `rh-resolve-conflicts`, or `rh-task` now fail `validate-harness` and must target `epic`, `gh-git`, `resolve-conflicts`, or `task`.
