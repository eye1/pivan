# Session event workflows

T0991 owns frontend event ingestion and reconciliation, not session launch, native
admission, task creation, Git operations or UI navigation authority.

## Public API and state ownership

- `src/features/session-events/application/index.ts` exposes
  `createSessionEventWorkflow`, `createSessionEventMemory` and narrow clock, event
  source, facts, presentation and foreign-effect contracts. It imports no React,
  Redux, Tauri, browser globals or mixed root DTOs, including through type imports.
- `src/features/session-events/index.ts` is the outer composition API. Its event
  adapters map facts to existing Redux actions, presentation outcomes to existing
  local callbacks, and outbound requests to existing typed services/thunks.
- `src/hooks/usePiRpcEvents.ts` retains mount/cleanup, current readiness callback and
  the existing deterministic command-source merge. It does not own reconciliation.
- Application `workflow.ts` owns one subscription lifetime: buffering, quiet-state
  reconciliation, receipt backpressure, Git retry scheduling and disposal. `router.ts`
  owns event policy/turn state, and `response.ts` owns response projection. Neither
  takes an entire store, React ref/setter collection or DOM handle.
- Tool metadata and seen diff identities remain panel-lifetime memory across effect
  reconnections, matching the previous hook refs. Turn/compaction/liveness/buffers,
  receipt counters, listeners and retry handles are new for each subscription lifetime.
  Pending prompt previews are consumed through a capability; Redux is still the sole
  owner of rendered session/activity state.

Ordinary launch response readiness follows response-listener registration, before
other listeners and initial refresh. [Frontend-reset attachment](frontend-reset-recovery.md)
uses a separate full-listener barrier and native original-history cut: history is
hydrated without live effects, current routing safety facts are seeded, and only
newer buffered events are released. Receipt reconciliation waits for attachment
and retains pre-reset publication/ready exclusions across panel remounts.

Text/thinking and cumulative tool arguments retain frame batching (with a 16ms
fallback); boundary events flush accepted streams first. Streaming measurements
remain latest-only with original receipt calibration. The session timing owner
observes accepted phases at reducer application time, consistently with stream/tool
actions, rather than replaying buffered receipt timestamps as backwards-clock
evidence. The actual wall-clock reversal guard remains intact. Agent-end remains
nonterminal. Done/idle settlement stays deduplicated; quiet reconciliation retains its
20-second silence threshold and 15-second check interval. Each quiet `get_state`
probe uses an opaque request ID and a 15-second response deadline. Send rejection,
failed/invalid reply or deadline expiry releases the attempt; retries are spaced
at least 15 seconds apart. Three uncertain attempts produce one visible session
diagnostic (Stop/Escape, then a new message) and become dormant until real activity
or a new run. A successful complete active snapshot re-arms quiet checks without
settling. Ordinary metadata/status refreshes and response measurements do not
reset quiet time or acquire settlement authority. Routine checking notices remain
filtered from the Session feed.

Only a matching successful unexpired snapshot with explicit boolean
`isStreaming: false`, boolean `isCompacting: false`, and nonnegative integer
`pendingMessageCount: 0` can reconcile through normal done routing. New activity
invalidates outstanding correlation even at the same clock timestamp. Outstanding
questions, executing tools and local compaction exclude settlement; tool results
alone are nonterminal. Terminal events and disposal clear probe timers and safety
state; late replies/send failures never affect newer work. There is no automatic
abort, reconnect, prompt replay or model request. Git flush retry stays 150ms.

Manual composer compaction uses one panel-lifetime request ID/completed-bit tracker
for IO correlation, not rendered session state. A matching response and its end
event publish one concise outcome; uncorrelated replies cannot clear a newer episode.
Current native `recoverySequence` fences reject stale/duplicate compaction receipts;
legacy unsequenced events require a current matching start/end. Automatic exhausted
overflow recovery may report a sequenced failure without a new start. Missing result
metadata is visible as unavailable, never fabricated success. Start/progress chatter
stays filtered, while compacted/cancelled/failed outcomes remain in the transcript.

Accepted successful compaction also invalidates the session's context percentage in
Redux. The shared bar shows `?` beside the unchanged model capacity, without a numeric
ARIA value or proportional fill, until a fresh valid sample (including zero) arrives.
Ordinary missing/failed/null reads still retain the last known value; null alone is
not invalidation. App-issued state/stats reads carry monotonic IO request IDs. The
accepted compaction's read boundary and latest reply fence pre-compaction, duplicate
and reordered measurements across effect reconnections; they confer no run-settlement
authority. The composition read batch remains a separate owner.

Manual end (including failure/cancel) promptly requests the same bounded correlated
inactivity check instead of waiting for the quiet interval. Tools, questions, retry,
new activity and complete active snapshots still exclude settlement. Compaction
cancellation is not a run-terminal fact; automatic retry remains Running. Normal
settlement, statistics and turn-done Git effects remain deduplicated. Disconnect,
disposal and authoritative settlement discard request correlation. This is frontend
reconciliation, not an extra compact request, provider retry or installed-app proof.

There is no receipt/readiness interval or Scheduler producer (removed by T1571). A private native
channel-directory owner emits `pi-rpc:publication-available` hints (session identity and
availability only), never receipts or Start permission. The listener is installed before
the initial drain; native installs its watcher before authoritative reconciliation. One
drain runs at a time, with one dirty latch for intervening hints. Accepted facts explicitly
persist acknowledgment via `pi_rpc_task_created_acknowledge`, without admitting another
pending Git effect or waiting for a future notification. Existing pending/ready owners
retain all admission, consent and at-most-once claim controls.

A recovery episode permits at most 30 drains, with one-second retries only while reads
fail or known work remains (validation, task visibility or pending publication). Exhaustion
is an originating-session warning. New relevant native hints or explicit reattachment can
re-arm; Pi activity/statistics/quiet checks cannot. Settled idle subscriptions do no receipt
IO. Silent loss with no outstanding work is discovered on explicit reconnect/reattachment,
not instantaneously. Notification failure requests a bounded authoritative rescan; failed
setup is unavailable, never unsupported success or a permanent fallback poll. macOS watches
one directory vnode, no ancestor/recursive watch; portable notification is nonrecursive.
Directory identity, lifetime teardown and a 512-entry change-only inventory bound resources;
ack/config/temporary writes cannot feed an acknowledgment loop. The portable adapter drops
read-access noise before its single dirty-wake slot; errors/rescan flags live in a separate
monotonic latch so saturation cannot swallow them or the only directory-move hint. Both
portable callback ordering and the unchanged two-second replacement assertion are tested;
macOS tests compile this exact inbox through a dev-only dependency, not a runtime watcher.

Scheduler now presents **Quiet-turn status checks** only. Per-session current/prior failures,
unknowns and disclosure/focus behavior remain observation-only. Publication/handoff failures
stay in originating Session diagnostics, not a fabricated recurring job. Older apps keep
their old polling behavior; publication-v1 helper records and standalone CLI are unchanged.
Source delivery requires a matching app bundle for the new native/frontend commands; it is
not installation or backfilled consent.

The shared transport releases session handlers and its failed setup promise when a
native listener registration rejects, preserving the original error. A later explicit
subscription can attempt fresh setup; there is no automatic retry loop or uncertain
native unlisten. An old SDK-held callback cannot publish through abandoned handlers.
This removes a conditional JavaScript retention root, not proof of a production leak
or complete SDK/native cleanup after failed registration.

Disposal flushes already accepted streams before closing the lifetime, clears timers
and listeners, and releases late registrations without publishing. The operator-approved
stale-completion correction rejects late start-Git-sync success/failure rather than
clearing or overwriting a newer workspace diagnostic. A disposed receipt request also
cannot start a new readiness reconciliation. This is frontend follow-up suppression,
not cancellation or rollback of native/thunk work already admitted; those owners retain
their identity/stale-read/admission checks.

## Enforced dependencies and migration handoff

The exact inventory is `tooling/frontend-ownership.json`. Domain/application use only
own inward modules and checked pure leaves. Existing reused DTOs/diagnostic/name helpers
are explicitly pure-shared in place; the diff wire contract moved to
`types/piRpcDiff.ts` so `types/piRpc.ts` does not import mixed `types.ts`.
`shared/piThinkingLevel.ts` is the leaf normalization contract. The root diff type
re-export preserves existing callers; no obsolete event-router compatibility facade
remains. Existing A14 event-only and transport restrictions cover every new event
adapter and application owner; pure-shared files also reject ambient effects. The
response hotspot exemption was removed, not copied or enlarged.

Exact outer compatibility edges remain, not inward exemptions:

| Adapter               | Existing owner retained                                                 | Migration responsibility                                                 |
| --------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Facts                 | Pi RPC/harness/session/diff reducers                                    | T0993 session presentation, T0996 cockpit; final store composition T1003 |
| Effects               | task receipts/readiness, guided evidence, planning/scheduler cost       | T0992 launch, T0995 Kanban, T0996 cockpit; final wiring T1003            |
| Effects               | Git flush/start/status, network diagnostics                             | T0999 Git, T1001 monitoring; final wiring T1003                          |
| Subscriptions/context | typed transport, profiling, Redux and browser clock                     | T1003 platform/app composition                                           |
| Presentation          | existing local data callbacks and command-response focus acknowledgment | T0993 interaction                                                        |

The ledger names T1003 for final removal of these composition edges; the table names
which public feature APIs its wiring must eventually use. New migrated inward code
cannot use that ledger to import legacy modules. No successor must recreate deleted
`hooks/piRpcEventRouter`, `hooks/piRpcResponseHandlers`, `hooks/piRpcEventRouting` or
`lib/piRpcToolMetadata`; policy now belongs to this feature.

## Behavioral evidence and change-impact probe

Baseline at `883984c9`: five specified suites, 169 passing tests. Before extraction,
a connected stream → final message → done/duplicate idle → switch/dispose story was
added with real hook/router/Pi RPC/harness/selection/tabs reducers. It protects complete
text/thinking, session isolation, nonterminal agent-end, one settlement and unchanged
navigation. Two new real Git-reducer tests exposed late native completion overwriting
newer diagnostics; the operator authorized their fix. The resulting 172-test baseline
passed before extraction. No original assertion was weakened.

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

Representative probe (not a new behavior): change the quiet-settlement decision.
Before, understanding/testing it required React lifecycle refs, router Redux/thunk
imports, response processing and whole-hook setup. After, begin at the public
application contract and `workflow.ts` with its real router/response collaborators;
use an explicit clock/event source and observe facts without React, store construction
or native Git internals. No adapter edit is needed unless the outbound contract changes.
The connected hook story remains necessary for wiring/state confidence. This is a
smaller reasoning boundary, not a file-count or performance claim.

Final isolated dev-app smoke supplies actual transport/rendering evidence separately;
deterministic frontend tests do not claim real provider behavior or durable native
transactions. See [dev bridge](dev-bridge.md) for isolation/capture requirements.
