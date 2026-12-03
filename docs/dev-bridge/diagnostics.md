# Dev bridge — Memory diagnostics

← [Dev bridge runbook](../dev-bridge.md)

Use this page for bounded memory observations or an explicitly authorized manual diagnostic instance. For UI stalls see [opt-in perf tracing](../state-architecture.md#action-log-and-perf-trace).

## Operator-driven manual diagnostic instance

For an explicitly authorized diagnostic development instance, set
`VITE_PIVAN_MANUAL_DIAGNOSTIC=1` **before launch**. App composition then leaves
local Check/repair, remote CI observation, task-retention cleanup and queued
Start/successor reconciliation inactive. Their subscriptions, timers and native
starts are not created. Also set the existing
`VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1` to suppress automatic stale-process
cleanup; for defense in depth the native adapter accepts
`PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1`. The disposable fixture launcher forwards
the two Vite diagnostic flags without forwarding provider credentials or accepting
a live workspace.
Normal development defaults and all production builds remain unchanged.

Manual sessions, tool execution, workspace watching and ordinary UI actions remain
available with their existing safety/ownership gates. This is not a sandbox,
read-only workspace, cancellation mechanism or authorization bypass. It does not
cancel work already admitted by another instance. Keep native Git auto-sync off
separately (`VITE_PIVAN_DEV_NATIVE_GIT_SYNC=0` and the new profile's workspace
preference off). Do not change shared task Stop/Pause, queued grants or production
settings to configure the diagnostic instance.

For operator use on an explicitly authorized real workspace, use the ordinary
`launch-dev.sh` path with a distinct instance and Vite/HMR/bridge ports, fresh
HOME/XDG directories and separate session history. Set `PIVAN_WORKSPACE_ROOT`
explicitly; it does not replace an existing profile's persisted selection. In the
new profile, select/confirm the same workspace used by production and turn off its
automatic Git sync before collecting a workload. Verify the selected root and app
identity in diagnostics; port/app labels alone do not prove profile isolation.
Do not bypass the disposable launcher's scratch-only boundary. Sharing an existing
Pi login needs operator authority; do not duplicate or log credential values.

After [checkout preparation](../development-testing.md#prepare-a-checkout), set the
inputs below to qualified paths, a unique instance label and unused ports.
`PROFILE` must be a fresh private directory; `CARGO_HOME` and `RUSTUP_HOME` must
point to the existing toolchain, not the new HOME. `PRIMARY_REPO` is the canonical
source Git root. This launches only the owned dev instance, not production:

```bash
: "${WORKSPACE:?}" "${PROFILE:?}" "${PRIMARY_REPO:?}" "${INSTANCE:?}"
: "${VITE_PORT:?}" "${HMR_PORT:?}" "${BRIDGE_PORT:?}" "${CARGO_HOME:?}" "${RUSTUP_HOME:?}"
HOME="$PROFILE" \
XDG_CONFIG_HOME="$PROFILE/.config" XDG_DATA_HOME="$PROFILE/.local/share" XDG_CACHE_HOME="$PROFILE/.cache" \
CARGO_HOME="$CARGO_HOME" RUSTUP_HOME="$RUSTUP_HOME" \
PIVAN_PRIMARY_REPO_PATH="$PRIMARY_REPO" PIVAN_WORKSPACE_ROOT="$WORKSPACE" \
PIVAN_DEV_INSTANCE_ID="$INSTANCE" PIVAN_DEV_PORT="$VITE_PORT" \
PIVAN_DEV_HMR_PORT="$HMR_PORT" PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" \
PIVAN_STATE_LOG_DIR="$PROFILE/state-log" \
VITE_PIVAN_MANUAL_DIAGNOSTIC=1 VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1 \
PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1 VITE_PIVAN_DEV_NATIVE_GIT_SYNC=0 \
./launch-dev.sh --foreground
```

In another shell, use the same bridge port with
`PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh wait-health 60000`.
Confirm the selected workspace/profile and auto-sync preference before collecting. Shared
workspace files and task state remain shared, including edits from either app;
never work on the same task concurrently. Leave a handed-off instance under the
operator's control rather than stopping it on a test timer. Development footprint
is not a production-memory measurement.

## Production memory diagnostic export

Use the production-safe memory diagnostic export when a `pivan://localhost` app is already running and memory is high enough that restarting would lose evidence. The export is read-only and bounded: it combines About/build identity, WebView origin, verified physical-footprint buckets and process identities, WebKit helper and direct Pi child buckets, redacted per-process summaries, aggregate and per-session DOM, session and activity counters, and bounded ownership observations. It does not include raw prompts, transcripts, tool bodies, file contents, secrets, full command lines, or unbounded activity payloads.

From a production capture-only bridge or an isolated dev/prod-smoke bridge:

```bash
scripts/dev_bridge.sh health
scripts/dev_bridge.sh memory-diagnostic-export > tmp/memory-diagnostic-export.json
```

The bridge can export while About is closed. About offers ordinary **Copy diagnostics**, not a clipboard memory export or a memory-reclaim action.

Interpretation guidance:

- Export schema is `pivan.memory-diagnostic.v2` (breaking migration from v1). Memory snapshots and maintained reports no longer serialize resident-size values or select a fallback metric. Require `attributionStatus: verified`, available primary status, and complete WebContent count before treating a total as valid. Unavailable values are null, not zero.
- Attribution reads the current app's launchd PID-domain WebKit XPC services, not process ages, names, PPIDs or shared coalitions. Public `proc_pid_rusage` supplies physical footprint and precise process-birth identity; cohort/service/birth checks detect exit or replacement during collection. Discovery output is bounded and drained while running; raw launchd environment output is never exported. Unsupported/changed command output fails closed.
- The toolbar retains its last complete footprint on failure, visibly marked stale with advancing age and measurement timestamp; without history it shows `?`. Stale/pending/cache replays do not generate growth warnings or fresh trend points. App identity changes clear history; native success/failure cache windows remain 30/5 seconds and polling remains one minute after settlement.
- Compare `webContent`, `webKitGpu`, `webKitNetworking`, direct Pi child, defunct Pi child, and `otherDirectChildren` buckets before attributing memory to a product leak.
- `memory.processes` contains PID, parent PID, nullable measured footprint/birth identity, elapsed seconds, state and executable basename; full commands and arguments stay excluded. Only verified measured WebContent footprints rank pressure diagnostic PIDs. Pi/direct-child buckets remain counts and redacted identities, not part of the primary total.
- DOM/lifecycle counters are proxies for mounted surfaces and activity-log volume; per-session lifecycle summaries include ordinal, connection/running/error flags, status, activity-entry counts, estimated JSON size, and type counts without session IDs or raw content. They do not expose WebKit IOSurface/backing-store allocation stacks.
- Additive `ownership` counters sample current Redux indexes and JS-owned services once on explicit bridge/script export. `editor` counts indexed tabs and their `contentChars`/`savedContentChars`. Sizes are **logical UTF-16 character slots**, not bytes or distinct strings: aliases across content and saved content are counted separately. Do not sum them into heap or physical footprint.
- Scans use existing indexes without enumerating/copying full maps, cloning, encoding or serializing text: at most 512 tab indexes. `truncated: true` means the reported counts/sizes are lower bounds. Unindexed/orphan map entries, other metadata, editor library/native caches and unreachable GC capacity are outside this projection. `ownership: null` means not sampled/unavailable, not empty or zero.
- `ownership.rpc` reports `sharedListeners` and `handlerRegistrations` in Pivan's shared event registry, `pendingResponseWaits` for its response-wait helper promises, and `pendingMutationSessions` for serialized mutation chains (sessions, not operation count). These are not all SDK/native IPC/callbacks and do not certify late native cleanup after a timeout. Reading them does not listen/unlisten, send, retry, stop, or clear anything; no session/request/event IDs or handler/content objects are exported.
- These observations narrow ownership hypotheses; they are neither a heap census nor proof of a memory fix. No live recording or forced GC is required by this export.
- Stable WebKit plateaus are not proof of a leak. File a follow-up leak-fix task only when repeated exports show growth in a bounded reproduction and a contained source owner.

<a id="passive-session-shell-lifetime-observations-t1239"></a>

### Passive session-shell lifetime observations

The additive `sessionShellLifetime` field is a low-allocation alternative to a
full heap snapshot when checking whether old summary/callback objects can be
collected during ordinary work. It does not require forced GC.

- The provider observes committed `workspaceSummary`, `renamePiSession` and
  `openPiSession` references, each from a separate effect scope. It does not wrap
  actions or change their identity, selection, launch or close behavior.
- Each role keeps at most **64 weak cells**. There is no strong historical target
  cache, reverse identity index, timer, finalizer, automatic export or payload scan.
  Registration reads only the previous cell to deduplicate consecutive identical
  nonnull observations; a target revisited later may count again. The window is
  bounded **observations**, not a globally unique object/version census.
- The existing explicit export reads at most **192 cells**, returning only
  `trackingStartedAtMs`, `supported`, `capacityPerRole` and per-role numbers:
  `observations`, `tracked`, `collected`, `notCollected`, `evicted`.
  `tracked = collected + notCollected`; `observations = tracked + evicted`.
  Evicted observations are unknown, never counted as collected. Unsupported
  WeakRef gives `supported: false, counts: null`; absent/invalid input is null,
  not a zero-collection result. No object/function IDs, names or payloads escape.
- `collected` means a tracked weak cell cleared. `notCollected` is **inconclusive**:
  GC timing/generations are nondeterministic, and current/alternate React renders
  legitimately retain some references. Neither number identifies an owner/path,
  measures memory, proves all old versions released, or certifies overnight safety.
- The local observation epoch resets on module/document load (including dev HMR).
  Compare build/cohort and `trackingStartedAtMs`; never assume cross-epoch
  continuity or interpret a reset/eviction as reclamation. Counts within the
  rolling window need not be monotonic. This cannot inspect a previous crashed heap.
- `WeakRef.deref()` keeps the result alive through the current JS job. Do **not**
  continuously poll, force GC or allocate pressure just to get a collection result.
  Use occasional explicit exports around ordinary work and subsequent idle time;
  keep a no-collection result inconclusive. A new installed build is required to
  observe its objects; this route never installs/restarts the operator app.
