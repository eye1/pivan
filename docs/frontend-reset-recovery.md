# Frontend-only reset recovery (T1393)

A replacement frontend document can reattach surviving sessions in the current
workspace and recover a small amount of prior navigation. This is **not Resume**:
no replacement worker, initial prompt, answer, abort, close, configuration write,
worker admission or ownership/channel rebinding is part of attachment.

A full native-app restart still starts blank. No checkpoint is written to disk or
localStorage. Existing preferences and explicit Start/Resume behavior are unchanged.
The independent [memory chart](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347)
retains bounded numeric samples/reload markers in native process memory across
replaced documents; restored history is never replayed into proactive reset policy.
No manual product reload control is added. Drafts, questionnaire answers, physical file
tabs and editor contents are not restored. Recovery does not prevent WebKit
memory growth or OS termination; proactive resets separately refuse unsaved input.

## Owners and lifetimes

- `pivan-domain/src/frontend_recovery.rs`: strict schema-v1 checkpoint, document and
  workspace leases, monotonic revisions, bounds and stale-write policy.
- `src-tauri/src/frontend_recovery.rs`: native-process-lifetime checkpoint adapter.
  Page-load start and authoritative workspace changes invalidate old leases.
- `src-tauri/src/pi_live/recovery.rs`: observations attached to existing live
  handles, launch-workspace identity, current interaction and correlated read cuts.
- `src-tauri/src/pi_history.rs`: ordinary original-history projection/hydration,
  reused for transient recovery snapshots; no replay through live effect routing.
- `src/services/frontendRecovery.ts`, `piRpcEvents.ts`: typed native ports,
  read-only receipt baselines and bounded event buffering.
- `src/app/frontendRecovery.ts`: app-lifetime bootstrap composition. Existing
  slices own rendered facts and explicit prior intent. `recoveryIdentity.ts`
  retains IDs and receipt exclusions only, never callbacks or workspace catalogs.

The checkpoint holds selected epic/task, selected surviving RPC ID, the
Kanban/Editor/Cockpit surface, sidebar/Files-subtab/cockpit-panel enums and at most
20 recent paths/positions. Additive schema-v1 fields default to absent/empty for
older checkpoints; unknown enums/fields and unsupported versions fail closed.
It also holds at most 64 numeric timing baselines, keyed by RPC ID, saved path and
native measurement generation, within a 256 KiB whole-checkpoint limit. Paths grant no
file access: explicit opening still uses ordinary validation. Restore validates
catalog membership and current live identities. A disappeared selection falls
back safely. Editor uses its empty marker, not a reopened file.

Relevant changes are coalesced in a 250 ms leading window, so continuous activity
does not defer capture forever. Bootstrap reads before allowing new saves. A reset
inside that window can lose the last metadata change. Monaco cursor/scroll changes
are separately coalesced for 250 ms before checkpoint capture (up to 500 ms total
under normal timer delivery), without reading or serializing draft text. Preview
scroll/release uses the existing editor snapshot event with a three-number recent
projection. Explicit reopening preserves that position as an initial fallback;
current tab views and later user movements win. No unload handler is needed;
streamed transcript bodies are not a checkpoint input. Timing captures follow semantic
phase changes through the same coalescer, not token receipts or presentation ticks.
While a known phase or pending Idle observation remains open, an independent one-second
local capture cadence also uses that coalescer (up to 1.25 seconds of uncaptured tail
under normal timer delivery). This performs no provider polling, disk IO or fact dispatch.
An open known non-Idle phase is projected only to its capture boundary. Coverage after
the last capture and before attachment is unmeasured; delayed/suspended timers can
lose additional coverage. Matching pending Idle stores observed portions only and is never
credited until an explicit matching completion after recovery. New post-mount user selection/tab/
surface intent wins over delayed restore. Workspace changes discard the old
checkpoint and recovered UI projections, never terminate the native processes.

## Proactive memory containment (T1428)

The app-owned `app/memoryReset.ts` coordinator consumes completed observations from
the existing minute collector, including while the indicator is hidden. It uses
only verified, complete WebContent physical footprint (KiB × 1024), not backend,
GPU/network helpers, rounded display or last-good history. Freshness is at most
30 seconds with distinct increasing sample timestamps/IDs and current scope.
Strictly above 2,000,000,000 bytes, all observed sessions must be effectively idle;
question-only waits count as idle. Executing tools, compaction, streaming and
unknown/connecting/restoring state remain busy. Strictly above 3,000,000,000 bytes,
busy state no longer prevents replacement, but every unsaved/readiness guard remains.

The provider observes text/questionnaire draft presence across hidden sessions,
without retaining content in another owner. Attachment preparation and input/answer
or save IO hold content-free mutation guards. Dirty tabs (including read-only recovery
buffers), unregistered provider safety, open forms/dialogs/contenteditable and current
unsent input values conservatively refuse reset. No draft is saved, submitted or cleared.

Native lease-bound admission retains attempts across document/workspace changes,
including failed checkpoint/reload attempts. A further attempt needs a distinct low
(at or below 2 GB) observation in a later recovered document and a ten-minute monotonic
cooldown; persistent high footprint cannot reload-loop. Admission performs no reload,
process control or session command. Admission and checkpoint acknowledgements each have
a five-second deadline; late completion cannot trigger replacement. The coordinator
acknowledges a current checkpoint, then synchronously rechecks scope, safety and effective busy state before replacing
the main document. Operator gestures or owner changes across awaits cancel the effect.
Incomplete bootstrap/attachment fails closed. Existing crash recovery remains independent.

Containment is not a leak fix or a guarantee of renderer/cohort reclamation. There
is no close-time action, forced GC, worker/native restart, new draft persistence or
installation authority. Development-only `memory-reset-smoke` observations exercise
the real path without exhausting memory; their synthetic totals are not actual measurements.

## Attachment boundary

Inventory enumerates actual live handles, not transcript filenames or stale numeric
registrations. It retains the existing RPC and cockpit identities. All current
frontend listeners are installed before attachment; events are buffered up to
2,048 records / 2 MiB of UTF-8 payload.

The native adapter reads correlated `get_state`, optional `get_session_stats`, then
`get_entries`. Matching stats hydrate Cost/cache after path restoration completes,
before releasing newer buffered events. Missing or foreign stats remain unavailable
and diagnosed; valid zero remains zero. Ordinary matching refreshes continue.
The existing native measurement owner supplies a read-only numeric projection at the
original-entry cut, serialized in measurement → recovery lock order without IO or
accumulator/sequence mutation. It neither recounts attempts nor reloads saved metadata.
Native measurement generations fence timing baselines across same-path identity changes.
Current confirmed phases resume at attachment time, never at the saved wall-clock
boundary. No reset-gap duration is charged to any phase; ordinary reconnect, identity
replacement and full native restart still discard frontend timing.

Pinned Pi's `get_entries` command snapshots original SessionManager entries synchronously, including
unflushed first messages and forked/switched histories. `get_messages` is compacted
model context and is not used. The original-entry reply defines the event-sequence
cut. It is consumed privately, projected through the existing bounded history
reader and discarded, not retained as another transcript cache. Hydration uses
original message IDs rather than guessed physical JSONL line offsets.

Current running/compaction/tool/question facts at that cut win over an earlier
runtime read if settlement happened between the reads. The current question uses
the same normalization and answer ID as ordinary live delivery. Historical
hydration never invokes tools, settlement, Git sync or publication/start effects.
Only buffered events strictly newer than the cut enter normal live routing.

A lease check brackets both reads and projection; an identity-command epoch rejects
session-change races. A new attachment supersedes an obsolete pending read, and
late private responses never broadcast history to frontend event listeners.
Each native read has a five-second deadline; frontend attachment cancels after
15 seconds. One failure does not discard other recovered sessions.

Native observation retains only current facts: up to 64 tool identities, one
partial assistant message up to 1 MiB, and one question up to 32 KiB. A transient
original-entry reply is capped at 32 MiB. Invalid/unavailable/oversized state,
listener failure or buffer overflow produces a diagnostic, never an automatic
restart or inferred successful Idle. Closed or foreign sessions are not attached.

## Existing handoff authority

Before releasing attachment, read-only native snapshots identify pre-existing
publication and ready receipts. This document excludes those IDs from subsequent
assignment/naming/cost/start effects, including panel remounts. It neither
acknowledges them nor claims a worker. Unavailable inspection stays fail-closed;
a diagnostic asks the operator to inspect the existing task before explicit
start. Future new receipts still use the existing native consent and exclusive
claim path. Recovery grants no new approval or successor authority.

Unnamed recovered sessions retain a presentation fallback without automatically
persisting a new name. Explicit later naming remains an ordinary user operation.

## Verification

Typed regression suites cover a fresh real provider/store/event workflow against
surviving service identities, repeated documents, cold start, newer user intent,
listener/timeout/close/workspace failures, bounded event cuts and excluded receipt
effects. Native tests cover checkpoint validation, current state/identity changes,
original history before file flush and private-response suppression.

Use the separately configured provider-free raw-RPC fixture route described in
[the integration guide](integration-event-sources.md#error-visibility-and-run-settlement)
and [disposable smoke guidance](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures).
`pi_error_rpc_driver.py` accepts `recovery-running` and `recovery-question`,
substituting only Pi/provider execution. It records process/session identities and
raw requests. The running scenario waits for a task-owned `release-recovery-<pid>`
marker; the question waits for its real UI answer. Both have a bounded deadline.

For an exact owned Vite instance, touching its unchanged `index.html` requests a
full frontend document replacement without restarting native code. Confirm the
native lifecycle journal's document generation changed with the same backend
PID/birth, then wait for bridge readiness. A bridge request issued to the departing
document can time out. Verify surviving worker identities, no recovery mutation
commands, continued live output/question interaction, repeated reset and a separate
full-native-restart blank control. Ordinary bootstrap may perform its existing
short-lived read-only model-discovery probe; that is not a replacement execution
worker. Inspect actual screenshots and retain textual evidence under the normal
[smoke evidence contract](dev-bridge.md#smoke-evidence-contract).
