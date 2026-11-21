---
task: T1840
pr: pending
category: Changed
release_note_required: true
---

- T1840 — Rust backend changes need far fewer inventory edits. `src-tauri/backend-ownership.json` now records ownership per top-level module and dependencies per capability pair, so a new file inside an existing module, an inward reference or another reference between capabilities that already depend on each other passes the backend guardrail unchanged. A new dependency between two capabilities still needs a reviewed entry with a reason.
  - Technical: inventory schema 2 (106 module units, 59 reasoned capability pairs, down from 246 paths and 348 file edges). Outer → domain/application and `application:X → domain:X` references are implicit, and core → outer references are always rejected. `task_start_ops`, `task_resource_fence` and `dev_bridge` are now their own capabilities, so the protected Pi-start, admission-fence and dev-bridge seams stay rejected. `nativeOpsEdges`, the reference resolver and the other guardrails are unchanged; no Rust source or app behaviour changes.
  - Risk/Migration: open branches that edit the schema-1 inventory will conflict and must re-express their change as units or pairs. See `docs/backend-architecture.md` → Capability ownership inventory.
