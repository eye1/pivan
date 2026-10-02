# Explicit task phase and checkpoint state

Fresh compatible creation/Start uses the coordinated **schema3/journal2** contract.
Phase, script evidence and durable close compose without a recovery ritual.
Historical profiles remain readable; source delivery does not migrate live tasks,
upgrade installed channels, approve successors or restart the app.

## Independent owners

- Python records the canonical checklist and declared work phase together using
  the existing task-directory writer lease and interrupted-pair journal.
- `currentLane` is the single saved phase: `Coding`, `QA`, `Review/PR` or `Integrate`.
  `substate` records work condition: `Working`, `Blocked` or `Needs operator`.
  Intake/Ready and terminal display remain lifecycle projections.
- `phaseDeclaredAt` is required in v3 (timezone timestamp, or explicit null before
  the first declaration). It is declaration freshness, not a worker heartbeat.
- Scripts own evidence recording, optional child check execution and local applicability
  under the [evidence contract](task-recovery.md#durable-script-owned-evidence--explicit-schema-v3-journal2).
  Native owns actual worker identity, connection, Start/Resume/Stop and consent. Scheduler outcome is not phase authority. A failed check, unavailable
  CI, disconnected worker or review wait cannot infer another phase.
- Canonical checklist Done/Cancelled remains terminal display authority. Declaring
  QA proves no pass; declaring Review/PR proves no PR; declaring Working clears no
  underlying check, human or delivery gate.

Kanban and Cockpit share phase, work-condition, declaration-time, app connection
and recorded-outcome fields. “Not connected in this app” is not proof of process
termination elsewhere. The recorded scheduler outcome can differ from current app
connection. No percentage, prose keyword or assistant narration advances a card.

## Public API

Use a compatible bundled helper and canonical absolute task directory. This
namespace reads Kanban-backed records; it never manufactures missing metadata.

Routine updates use one mutation call; no caller-managed snapshot token or scratch
candidate is needed:

```bash
pivan-harness task-state update "$PIVAN_TASK_PATH" --complete "Capture final smoke" \
  --section "Phase 3 — Qualification"
pivan-harness task-state update "$PIVAN_TASK_PATH" --next-action "Inspect smoke"
pivan-harness task-state update "$PIVAN_TASK_PATH" --phase qa --condition blocked \
  --reason "Observed failed check; repair remains authorized" --evidence "Retained failed check log"
```

`--complete` is repeatable and monotonic: exact visible canonical checkbox text,
optionally qualified by an exact existing heading (`--section`). Missing/duplicate
labels return bounded candidates; no fuzzy matching or ID migration. Cancelled
items and grouping items with unfinished descendants refuse. The existing schema
validator enforces phase summary/body consistency; generated progress still belongs
to `sync-progress`. All requested completions are atomic as an intent, and an
already-completed item is byte-preserving/idempotent. Fenced examples are ignored.

At least one completion, next-action or phase intent is required. Omitted fields
remain unchanged; item-only updates preserve metadata bytes and next-action-only
updates preserve phase freshness/history. Bookkeeping needs no new evidence prose.
Explicit phase declarations retain required `--evidence`, non-working `--reason`
and optional `--condition` (default working; condition alone refuses). Combine
intents when appropriate. Optional `--expect-next-action <observed-text>` and
`--expect-phase <phase>` compare only affected fields and return current-value
conflicts. Without these flags, a field assignment explicitly targets current state
under the lease; completion is idempotent and cannot reopen/cancel an item. Rename,
duplicate or cancellation conflicts always refuse. Read/checkpoint token conflicts
remain the safeguard for arbitrary stale document edits.

Intents require active schema3/journal2 and the current task/session writer binding.
Stop/Pause never permits item completion, even with an observational non-working
phase declaration. No intent changes task status, worker, checks, gates or consent.
Return JSON distinguishes `applied`, `already-satisfied`, `rejected` and separate
`recovery`; successful recovery with a refused new intent is not a successful edit.
No-op item retries leave bytes/freshness/history untouched. Phase reaffirmation is
an explicit declaration and retains its existing semantics.

Guarded arbitrary-document edits remain supported:

```bash
pivan-harness task-state read "$PIVAN_TASK_PATH" --json
pivan-harness task-state checkpoint "$PIVAN_TASK_PATH" \
  --expected "$snapshot_token" --content-file "$candidate" \
  --phase qa --condition blocked --reason "Observed failed check; repair remains authorized" \
  --next-action "Repair the reported assertion" --evidence "Retained failed check log"
```

Read returns `checklist`, validated `metadata` and an opaque `token`. Keep the
candidate in task scratch. Every checkpoint requires an explicit phase (`implementation`
/ `coding`, `qa`, `review-pr`, `integrate`), next action and explanation/evidence.
The condition defaults to `working`; blocked/operator-waiting declarations require
`--reason`. Backward moves are ordinary declarations. Same-phase reaffirmation
refreshes time without appending a fictional transition or resetting first Start.

A token binds task directory device/inode, checklist, phase/condition, policy,
local journal and worker ownership. It is **concurrency proof, not permission**.
Simultaneous checklist/phase/policy/local-evidence/owner changes conflict: reread
and rebuild, do not replay old metadata. Concurrent PR/remote-CI, cost and
heartbeat/outcome observations survive a v3 checkpoint when ownership and stop
controls are unchanged. Legacy v1/v2 tokens remain conservative whole-record
checks. Existing digest-based `checklist update` and transition wrappers delegate
to the same policy core; they are not independent state engines.

Malformed/unsupported metadata, redirected state, replaced task identity, missing
phase and cancelled/terminal writes refuse. Stop/Pause permits only a bounded
observational blocked/operator-waiting declaration, never productive continuation.
An ordinary declaration changes no scheduler identity/outcome, local observations,
selected gates, PR facts or successor authorization. Operational refusals identify
task, operation and cause; no rejection grants restart authority.

## Interrupted pairs

The lease coordinates supported writers; two atomic file replacements are **not**
a filesystem transaction. An interruption retains original/candidate snapshots in
`checkpoint-incomplete.json` under task scratch. Snapshot reads and subsequent
guarded broad writes refuse while that fence exists. Read-only inspection never
reconciles or changes state. The intent mutation entry point alone can internally
roll forward the same exact valid original/candidate pair under the same lease,
adding schema3/journal2, current-writer/run binding, unchanged authority/evidence,
terminal and Stop/Pause eligibility checks. It never merges snapshots or overwrites
newer observations. Stop/Pause cannot recover productive retained changes. Explicit
reconcile remains a reviewed compatibility path; automatic refusal is not permission
to skip review. Broad checkpoints and other evidence/delivery writers still refuse
an incomplete pair rather than gaining implicit recovery authority.

```bash
pivan-harness task-state reconcile "$PIVAN_TASK_PATH"
```

Inspect the record and both live files first. Reconcile rolls forward only the
exact retained original/candidate pair bound to the same task inode. Any newer
conflicting fact (even otherwise independent CI/cost) refuses rather than being
rolled back. It verifies the resulting pair, archives the journal and removes the
fence. It cannot cancel/reopen/finalize a task, recover a worker or invent evidence.
Legacy incomplete records without inode provenance need reviewed recovery; do not
fabricate bindings. Direct external edits/old writers are outside this guarantee.

## Compatibility and removal boundaries

Fresh compatible tasks use schema3 with version2 `localValidation` (journal2).
Historical schema1/2 and journal1 remain readable, including retained exceptions,
but cannot execute old phase/check/recovery/delivery workflows. Changing a version
number does not grant current evidence or approval. Existing inputs are never silently
upgraded; actually in-flight installed workers retain their installed-profile gates.

The old `PHASE_DEFAULTS`/tuple worker mutation and prose-based
`effectiveSchedulerRequest` engines are removed. Phase recording never supplies
worker settlement or native first-start timing. Actual first Start initializes the
phase once; Resume/settlement preserve declaration/condition/freshness, policy/gates,
evidence and checkpoint explanations rather than replaying stale projections.
Script evidence owns checks, shared delivery assessment owns publication/merge/close,
and original native provenance separately owns operator continuation and successors.

Legacy outcome-wrapper names (CI failed, validation failed, blocked and operator
wait) are explanation requests in v3, not new phase/condition/worker declarations.
Only the explicit declaration core records condition/freshness. Inert legacy
deadline input remains omitted from the active serialized model, never a worker
fact or execution-time permission.

Strict old writers reject v3 rather than dropping freshness/evidence. Python,
TypeScript and Rust codecs preserve explicit null freshness, journal and gates.
No bulk migration, silent downgrade, extra phase field or new process permission
is introduced. See [local evidence](task-recovery.md),
[Kanban workflows](kanban-workflows.md) and the packaged
[structural contract](../tools/pivan-harness/references/kanban-json-schema.md).

## Real-path regression smoke

`python3 scripts/smoke_task_phase_separation.py --scratch <task-scratch> --instance <fresh-name>
--port <vite-port> --bridge-port <bridge-port>` owns a fresh disposable task with
absent metadata and a real dev app. Only raw Pi transport is replaced. Actual app
Start creates the v3/journal2 default; guarded activation followed by one-call
public intent item/next-action/phase updates (no routine snapshot/candidate), script-owned
failed/successful checks, file watcher and Kanban/Cockpit
projection exercise QA/Working → QA/Blocked → Coding repair → QA/reaffirmation →
transport exit with saved QA. The controller checks exactly one worker, captures
screenshots, requires source-harness selection plus native-app PID-correlated CLI
dispatch, and stops only the owned launcher group. Fixture stage deadlines and
assertions are unchanged; QA readiness waits for the target lane, not Working alone
(which also describes the preceding Implementation stage). Failures retain timed
command/stdout/stderr logs, fixture stage and saved task state, bounded status-grid
text, app/DOM diagnostics and a best-effort failure screenshot before owned cleanup.
Diagnostic probe failures never replace the original failure or count as smoke success.
