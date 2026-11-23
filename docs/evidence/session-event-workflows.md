# Evidence — Session event workflows

← [Session event workflows](../session-event-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Behavioral evidence and change-impact probe

A connected stream → final message → done/duplicate idle → switch/dispose story with
real hook/router/Pi RPC/harness/selection/tabs reducers protects complete text/thinking,
session isolation, nonterminal agent-end, one settlement and unchanged navigation. Two
real Git-reducer tests protect the operator-approved rule that a late native completion
never overwrites newer diagnostics.

| Boundary             | Real                                                                                                    | Replaced / evidence limit                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Connected hook/state | React lifecycle, production workflow/router/response, fact adapter, affected reducers                   | Event source, refresh and foreign task/Git capabilities; not native delivery or disk proof   |
| Direct application   | Workflow/router/response/domain collaborators                                                           | Deterministic external clock/event source and output/effect records; no React or Redux setup |
| Adapter contracts    | Production event sharing/filtering and RPC service wrappers, protected response/fact adapter assertions | Tauri invoke/listen and native responses; no provider execution                              |
| Dependency probes    | Real ESLint config and TypeScript import resolution, full ownership and stale-edge inventory            | Synthetic rejected and valid-control source snippets                                         |

Direct fixtures cover frame fallback/order, tool-preview coalescing, duplicate diff
routing, quiet-state races/active/failure paths, compaction settlement, receipt
backpressure/unsupported/failure exhaustion, late Git/receipt/listener completion,
registration failure and timer cleanup. Existing hook/service suites complement them.
Test factories adapt old protected assertions through real production adapters; they
do not mock internal policy to preserve green tests.

To change the quiet-settlement decision, begin at the public application contract and
`workflow.ts` with its real router/response collaborators; use an explicit clock/event
source and observe facts without React, store construction or native Git internals.
Adapters change only with the outbound contract; the connected hook story guards wiring.

Final isolated dev-app smoke supplies actual transport/rendering evidence separately;
deterministic frontend tests do not claim real provider behavior or durable native
transactions. See [dev bridge](../dev-bridge.md) for isolation/capture requirements.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/session-event-workflows.md — Session event workflows (baseline L3)

``````````text
T0991 owns frontend event ingestion and reconciliation, not session launch, native
admission, task creation, Git operations or UI navigation authority.
``````````

### 2. docs/session-event-workflows.md — Public API and state ownership (baseline L86)

``````````text
There is no receipt/readiness interval or Scheduler producer (removed by T1571). A private native
channel-directory owner emits `pi-rpc:publication-available` hints (session identity and
availability only), never receipts or Start permission. The listener is installed before
the initial drain; native installs its watcher before authoritative reconciliation. One
drain runs at a time, with one dirty latch for intervening hints. Accepted facts explicitly
persist acknowledgment via `pi_rpc_task_created_acknowledge`, without admitting another
pending Git effect or waiting for a future notification. Existing pending/ready owners
retain all admission, consent and at-most-once claim controls.
``````````

### 3. docs/session-event-workflows.md — Public API and state ownership (baseline L110)

``````````text
Scheduler now presents **Quiet-turn status checks** only. Per-session current/prior failures,
unknowns and disclosure/focus behavior remain observation-only. Publication/handoff failures
stay in originating Session diagnostics, not a fabricated recurring job. Older apps keep
their old polling behavior; publication-v1 helper records and standalone CLI are unchanged.
Source delivery requires a matching app bundle for the new native/frontend commands; it is
not installation or backfilled consent.
``````````

### 4. docs/session-event-workflows.md — Enforced dependencies and migration handoff (baseline L134)

``````````text
`tooling/frontend-ownership.json` declares owners, outside-feature assignments and
exact permissions. Session-event files derive ownership from their declared feature
folder and remain in complete browser coverage/graph checks. Domain/application use only
own inward modules and checked pure leaves. Existing reused DTOs/diagnostic/name helpers
are explicitly pure-shared in place; the diff wire contract moved to
`types/piRpcDiff.ts` so `types/piRpc.ts` does not import mixed `types.ts`.
`shared/piThinkingLevel.ts` is the leaf normalization contract. The root diff type
re-export preserves existing callers; no obsolete event-router compatibility facade
remains. Existing A14 event-only and transport restrictions cover every new event
adapter and application owner; pure-shared files also reject ambient effects. The
response hotspot exemption was removed, not copied or enlarged.
``````````

### 5. docs/session-event-workflows.md — Enforced dependencies and migration handoff (baseline L148)

``````````text
| Adapter               | Existing owner retained                                                 | Migration responsibility                                                 |
| --------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Facts                 | Pi RPC/harness/session/diff reducers                                    | T0993 session presentation, T0996 cockpit; final store composition T1003 |
| Effects               | task receipts/readiness, guided evidence, planning/scheduler cost       | T0992 launch, T0995 Kanban, T0996 cockpit; final wiring T1003            |
| Effects               | Git flush/start/status, network diagnostics                             | T0999 Git, T1001 monitoring; final wiring T1003                          |
| Subscriptions/context | typed transport, profiling, Redux and browser clock                     | T1003 platform/app composition                                           |
| Presentation          | existing local data callbacks and command-response focus acknowledgment | T0993 interaction                                                        |
``````````

### 6. docs/session-event-workflows.md — Enforced dependencies and migration handoff (baseline L156)

``````````text
The ledger names T1003 for final removal of these composition edges; the table names
which public feature APIs its wiring must eventually use. New migrated inward code
cannot use that ledger to import legacy modules. No successor must recreate deleted
`hooks/piRpcEventRouter`, `hooks/piRpcResponseHandlers`, `hooks/piRpcEventRouting` or
`lib/piRpcToolMetadata`; policy now belongs to this feature.
``````````
