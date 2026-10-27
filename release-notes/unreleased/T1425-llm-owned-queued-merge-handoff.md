---
task: T1425
pr: pending
category: Changed
release_note_required: true
---

- T1425 — Task delivery sessions can explicitly hand one checked merge delayed only by pending required checks to Pivan, without a second operator approval. Task Details keeps PR/check/merge facts and no longer shows merge-delegation controls.
  - Technical: Native live task/run/session binding, exact target and generation checks, durable acknowledgment and current safety controls protect the handoff; ordinary foreground delivery and genuine chat/CLI revocation remain available.
  - Risk/Migration: Version-2 handoffs require matching app, runtime, readers and bundled guidance. Old participants refuse unsupported controls; no existing task is automatically adopted. Drain/revoke queued effects before rollback. Source delivery does not install or restart the operator app.
