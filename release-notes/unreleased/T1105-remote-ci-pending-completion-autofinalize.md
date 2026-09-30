---
task: T1105
pr: pending
category: Fixed
release_note_required: true
---

- T1105 — Pivan now keeps task-linked pending hosted CI as app-owned asynchronous work and can finalize an already close-eligible task after the registered remote check succeeds, without asking the operator to watch CI or rerun terminal verification.
  - Technical: Remote-CI observation projects provider-confirmed success into task PR metadata and invokes the canonical terminal verifier/finalizer only for close-eligible success cases.
  - Risk/Migration: Source delivery requires an updated app/runtime pair; failed, unavailable, unregistered, open-PR and human-gated CI paths remain blocking.
