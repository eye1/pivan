---
task: T1098
pr: pending
category: Changed
release_note_required: true
---

- T1098 — Local-check and same-worker recovery rejection popups now explain why Pivan refused the request, what validation state remains unchanged, and the safe next action instead of showing only native guardrail jargon.
  - Technical: Frontend task-start reconciliation maps changed-check definitions, consumed/busy recovery requests, and unknown local-check refusals to operator-facing guidance while preserving the raw native detail.
  - Risk/Migration: Source change affects future builds only; existing installed app sessions keep their current popup text until updated.
