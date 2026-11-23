# Evidence — Session interaction (T0993)

← [Session interaction (T0993)](../session-interaction.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Change-impact probe

Before: explain a questionnaire interaction change through `lib/questionnaire`,
`QuestionnaireToolWidget`, `ActivityFeed` instance identity, provider draft callbacks and
surface-owned `PiHarnessPanel` answer send. Tests need mounted store/UI to inspect the
outbound sequence, though pure formatting tests exist. Input/auth/hydration each mix
transport sequencing with React ownership.

After: start at `features/session-interaction/domain/questionnaire.ts` for protocol,
validation and exact serialization, `ui/QuestionnaireToolWidget.tsx` for local answers,
and `application/inputCommands.ts` for facts-before-transport semantics. Transcript
planning and prompt history are domain view models; the existing UI keeps instance
identity and calls the launch-provider draft contract without another state owner.
A policy-only change needs no store, auth, event-router or native implementation read.
Direct command cases use explicit capabilities; the unchanged connected story still
proves production wiring. Hydration recovery is independently testable with real
shared transcript policy and deferred transport; Redux remains the stale/release
settlement authority. This reduces the reasoning boundary, not runtime cost.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/session-interaction.md — Characterization and protected boundaries (baseline L5)

``````````text
Baseline `4983d288`: seven specified seed suites pass (158 tests). Auth/picker/session
coverage adds 103 existing passes; two new delayed-listener cases expose login starting
after Cancel/unmount. Operator approved the bounded frontend lifetime correction;
its 14 controller cases now pass. No native credential writes or cancellation guarantees
are inferred from service doubles.
``````````

### 2. docs/session-interaction.md — Remote CI notification readiness (T1041) (baseline L49)

``````````text
Retired by T1625. `/ci-notifications-ready` and stale readiness/control routes
refuse new effects; protected-branch observations do not resume historical sessions
or send task-history prompts. The candidate/executor/storage worker is removed,
while existing ledgers, claims, receipts and uncertain effects remain untouched,
without replay or a rollback claim. Retained historical-session safety adapters do
not revive delivery. See [monitoring compatibility](monitoring-workflows.md#remote-failure-notifications-t1041).
``````````

### 3. docs/session-interaction.md — Model choices and authentication presentation (T1727) (baseline L110)

``````````text
The shared model picker groups the known `claude-code` and `openai-codex` routes
as Subscription, presented first whenever nonempty (T1739). Incoming order within
each group and first-seen order among other groups are preserved, including late
arrivals and Refresh. Other OAuth routes remain separate without a billing claim;
explicit API-key metadata and missing/ambient auth retain their own groups.
Claude Code picker rows use the plain `Claude Code` label; Settings warnings are
unchanged. Provider/model IDs remain visible and filterable. Older/live Codex rows
without auth metadata still belong to Subscription, but their authentication stays
unknown; they never borrow a future-process snapshot's authentication facts.
Group headings are not options; keyboard highlight and focus follow provider/model
identity across insertion, regrouping and removal. No model is automatically
preferred or selected, and the source catalog is not mutated.
``````````

### 4. docs/session-interaction.md — Model choices and authentication presentation (T1727) (baseline L131)

``````````text
One workspace/integration-revision context is retained for the frontend app session
(T1733), without elapsed-time expiry or persistence across frontend reset/app restart.
Successful per-source results, including empty catalogs, survive dialog close/reopen
and are shared across fieldsets/Settings. They remain presentation-only historical
choices, never proof of current access. No startup-wide discovery or polling is added.
``````````

### 5. docs/session-interaction.md — Per-session tool-boundary guard (T1486) (baseline L198)

``````````text
The visibly labeled **Tool-boundary guard** checkbox at the far right of the outer
Cockpit header controls only the originating live string RPC identity, including
taskless sessions. Its native label also activates the enabled checkbox exactly once.
Complete help and Copy open on 1000 ms widget hover or immediate focus (T1552),
without a separate info button, native-title duplication, focus theft or checkbox
writes. The disabled label remains a keyboard help target; the enabled checkbox is
the label's only sequential keyboard stop. Copy/Close/Escape do not toggle it.
The checkbox's full accessible description retains next-call effects, macOS privacy
prompts and unchanged other permissions. Unknown/disconnected targets are disabled. The session Redux owner
projects confirmed native state, pending desired value and retryable error; a
connection generation and originating cockpit mapping reject late results after
close, reconnect or remapping. Selection/task changes never write configuration.
``````````

### 6. docs/session-interaction.md — Per-session tool-boundary guard (T1486) (baseline L217)

``````````text
Internal, explicit per-live-session baseline/shadow/strict modes (T1518) do not
change this checkbox or the baseline default. The native-owned config and generated
startup contract bind the existing Bash delegate before execution; unknown/error
strict decisions do not downgrade to baseline. [Support, replay, limits and rollback](tool-boundary-guard.md)
own the finite parser envelope and nonvisual validation recipe.
``````````

### 7. docs/session-interaction.md — Delivered APIs and migration ledger (baseline L286)

``````````text
Remaining outer composition edges name T1003: shared store/root DTO/typed RPC and
UI utilities; T0996 owns cockpit inspection/selected-resume projection and T0998 owns
file navigation. Tool-boundary guard service/thunk remains its existing frontend
adapter, not a native authority migration. The event hook remains the predecessor's
published React lifecycle seam; moving Redux state does not relocate event ingestion.
Feature-private/inward rejection and valid controls supplement all prior A13–A15,
transport, helper React/JSX and existing exact complexity limits.
``````````
