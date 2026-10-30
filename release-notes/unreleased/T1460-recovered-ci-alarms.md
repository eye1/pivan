---
task: T1460
pr: pending
category: Fixed
release_note_required: true
---

- T1460 — Remote CI now distinguishes observed executable failures from historical cancellations awaiting reconciliation, with consistent tooltip, accessibility and copied context.
  - Technical: Exact same-repository pull-request attempt evidence can associate cancelled historical runs without weakening job, revision or workflow coverage proof. Unknown evidence keeps a visible unresolved alarm; a different green workflow does not clear it.
  - Risk/Migration: Source delivery requires compatible app/runtime adoption. Raw adverse history and existing counts remain intact; no live task rewrite or alarm reset.
