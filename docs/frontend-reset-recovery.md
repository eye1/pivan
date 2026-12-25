# Frontend-only reset recovery

A replacement frontend document can reattach surviving sessions in the current
workspace and recover a small amount of prior navigation. This is **not Resume**:
no replacement worker, initial prompt, answer, abort, close, configuration write,
worker admission or ownership/channel rebinding is part of attachment.

No checkpoint is written to disk or localStorage. A full native-app restart
starts without any recovered navigation or live session; reopening the sessions
that were open is a separate, explicit-Resume-based feature with its own setting
([Reopen open AI sessions on launch](session-launch-workflows.md#reopening-open-sessions-on-launch)).
Existing preferences and explicit Start/Resume behavior are unchanged.
The independent [memory chart](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history)
retains bounded numeric samples/reload markers in native process memory across
replaced documents; memory observations are diagnostic only and cannot request replacement.
No manual product reload control is added. Drafts, questionnaire answers, physical file
tabs and editor contents are not restored. Recovery does not prevent WebKit
memory growth or OS termination. Memory alone never resets the UI; unsaved input is
not restored after a genuine document loss.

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
catalog membership and current live identities. Brief reopens for its recovered,
selected epic assistant when the native attachment reports a linked brief. The
checkpoint keeps panel intent, not the file path. A disappeared session cannot give
another session its Brief panel. Editor uses its empty marker, not a reopened file.

Relevant changes are coalesced in a 250 ms leading window, so continuous activity
does not defer capture forever. Bootstrap reads and completes attachment before
allowing new saves. A rejected save warns once per workspace load; later changes
still save complete snapshots. Results from an obsolete workspace or document lease
cannot affect the new one. A reset inside the save window can lose the last metadata change. Monaco cursor/scroll changes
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

## Diagnostic-only memory observations

Memory sampling, including hidden-indicator collection and repeated high readings,
never requests document replacement, admission or session/process control. The former
threshold coordinator, native attempt latch, reset-only safety/flush plumbing and
development injector have been removed, not disabled behind a setting. Numeric
history, actual reload markers and passive About reload counts remain diagnostic facts.

Genuine WebContent termination still uses Tauri's existing reload fallback and this
independent checkpoint/attachment path. Normal session close and proven derived-cache
and callback lifetime corrections remain intact. Removing containment is not a measured
leak cure or a guarantee of physical reclamation. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery).

## Attachment boundary

The attachment also reads the handle-owned confirmed tool-boundary guard value. It does not publish an enabled default: an existing off worker stays off,
whereas an actual native Start/Resume creates a new enabled config. This value is
transient session state, never checkpoint/localStorage data.

Inventory enumerates actual live handles, not transcript filenames or stale numeric
registrations. It retains the existing RPC and cockpit identities and supplies the
current epic grouping for epic assistants from native facts, including validated
saved grouping for resumed sessions. All current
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
boundary. No reset-gap duration is charged to any phase. Explicit Resume/reconnect separately restores validated
numeric phase coverage on explicit Resume/reconnect across native restart through
`session-timing/v1/`; it does not broaden this checkpoint's navigation lifetime.
An additive numeric observed/durable-restored marker distinguishes unavailable coverage
and avoids applying saved timing twice after this same-native attachment. Durable
snapshots never preserve pending Idle or open clock boundaries. Identity replacement
starts a fresh live epoch and only that exact saved identity may restore prior totals.
See [timing coverage and Unknown](response-measurements.md#current-connection-exclusive-timing-totals).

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

Before releasing attachment, inspection-only native snapshots identify pre-existing
publication and ready receipts. Publication inspection explicitly skips the ordinary
snapshot's pending Git reconciliation and notification attachment; it cannot acknowledge. This document excludes those IDs from subsequent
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
original history before file flush and private-response suppression. Both suites
check the same wire tokens for sidebar views, Files subtabs and Cockpit panels.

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
[smoke evidence contract](dev-bridge/screenshots.md#smoke-evidence-contract).
