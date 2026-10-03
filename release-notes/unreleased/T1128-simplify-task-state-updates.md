---
task: T1128
pr: pending
category: Changed
release_note_required: true
---

- T1128 — Routine task-state updates now take one intent-based helper call, without agent-managed checkpoint tokens or replacement files.
  - Technical: Exact checkbox completion, next-action and explicit phase updates share existing writer/policy safeguards; only safe exact-bound interrupted saves recover internally, and real conflicts remain explicit. Smoke failures retain timed command/state/DOM diagnostics; the dev bridge keeps a continuous listener across state changes so commands are not lost during re-subscription. Kanban prepares its app-owned session directory before exact transcript admission, allowing first Start with a fresh home while preserving ownership checks.
  - Risk/Migration: Requires compatible schema3/journal2 runtime and guidance; existing broad checkpoints remain supported. No live task migration or installed-app rollout is implied.
