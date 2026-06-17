---
task: T290
pr: 156
category: Changed
release_note_required: true
---

- T290 / PR #156 — Split the required RepoHub GUI agent overview into a compact quickstart plus deeper codebase and task-workflow references so coding sessions can load the hot-path guidance without losing guardrails.
  - Technical: keeps `docs/repohub-gui-overview.md` as the required preread/router and moves detailed ownership/workflow guidance into `docs/agent-codebase-guide.md` and `docs/agent-task-workflow.md`.
  - Risk/Migration: existing overview links remain valid.
