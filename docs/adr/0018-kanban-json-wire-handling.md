# 0018. Kanban JSON keeps unknown fields opaque and nulls explicit

Related guide: [Kanban workflows](../kanban-workflows.md).

## Context

`kanban.json` is written by several versions of the app and harness, and a reader must not misread a field it does not know or accept a missing control as an answer.

## Decision

- Known v1 fields are typed; every other field stays opaque at its original wire path and is never a policy input. A projection copies own JSON properties only (inherited keys never supply a known control), spreads the original properties first, then overwrites only validated, normalized known fields, so writers round-trip unknown data.
- A required nullable key is distinct from an optional, omitted key. Serde's `Option` default would otherwise silently accept a missing known control.
- Task completion evidence comes only from affirmative finalizer-result bullets in canonical dated trace entries. Several distinct closes without a dated reopen are ambiguous. Minute-precision legacy times stay unzoned and are not promoted to an exact instant.
- Terminal-board age is generic compatibility, deliberately not successful-completion evidence, and never authorizes resource deletion.

## Consequences

- A new control must be a typed field with an explicit null decision.

## Code location

- `src-tauri/crates/pivan-domain/src/task/metadata.rs` — `KanbanExtensions`, `required_nullable`, `latest_trace_heading_completed_at`
- `src/features/kanban/model/kanbanJson.ts`
- `tools/pivan-harness/runtime/agent/kanban_schema.py` — `validate`
