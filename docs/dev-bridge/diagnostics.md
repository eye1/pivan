# Dev bridge — Memory and performance diagnostics

← [Dev bridge runbook](../dev-bridge.md)

Read this page when a task investigates memory growth or UI stalls, or needs a manual diagnostic instance on a real workspace. Start with [Memory investigation](../memory-investigation.md) to choose the observation; this page holds the bridge recipes it links to. Ordinary task smoke needs none of it.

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

## Native Web Inspector capture

Start with [Memory investigation](../memory-investigation.md) for dependency/fix
triage and shared-workspace prod/dev setup. [Web Inspector setup](../web-inspector-memory-capture.md)
owns opt-in, manual capture and cleanup; the [CLI reference](../web-inspector-cli.md)
owns automation/version/resource gates. Aggregate bridge exports do not replace
native heap retainers or Memory timelines. No inspection-enable command is added
to the production capture-only bridge.

## Production memory diagnostic export

Use the production-safe memory diagnostic export when a `pivan://localhost` app is already running and memory is high enough that restarting would lose evidence. The export is read-only and bounded: it combines About/build identity, WebView origin, verified physical-footprint buckets and process identities, WebKit helper and direct Pi child buckets, redacted per-process summaries, aggregate/per-session DOM/session/activity counters, and a redacted UI-profiler summary. It does not include raw prompts, transcripts, tool bodies, file contents, secrets, full command lines, or unbounded activity payloads.

From a production capture-only bridge or an isolated dev/prod-smoke bridge:

```bash
scripts/dev_bridge.sh health
scripts/dev_bridge.sh memory-diagnostic-export 15 > tmp/memory-diagnostic-export.json
```

Use the bridge command for automated profiling with About closed. About retains ordinary **Copy diagnostics** and explicit Web Inspector opt-in, but no clipboard memory export or memory-reclaim/restart action.

Interpretation guidance:

- Export schema is `pivan.memory-diagnostic.v2` (breaking migration from v1). Memory snapshots and maintained reports no longer serialize resident-size values or select a fallback metric. Require `attributionStatus: verified`, available primary status, and complete WebContent count before treating a total as valid. Unavailable values are null, not zero.
- Attribution reads the current app's launchd PID-domain WebKit XPC services, not process ages, names, PPIDs or shared coalitions. Public `proc_pid_rusage` supplies physical footprint and precise process-birth identity; cohort/service/birth checks detect exit or replacement during collection. Discovery output is bounded and drained while running; raw launchd environment output is never exported. Unsupported/changed command output fails closed.
- The toolbar retains its last complete footprint on failure, visibly marked stale with advancing age and measurement timestamp; without history it shows `?`. Stale/pending/cache replays do not generate growth warnings or fresh trend points. App identity changes clear history; native success/failure cache windows remain 30/5 seconds and polling remains one minute after settlement.
- Compare `webContent`, `webKitGpu`, `webKitNetworking`, direct Pi child, defunct Pi child, and `otherDirectChildren` buckets before attributing memory to a product leak.
- `memory.processes` contains PID, parent PID, nullable measured footprint/birth identity, elapsed seconds, state and executable basename; full commands and arguments stay excluded. Only verified measured WebContent footprints rank pressure diagnostic PIDs. Pi/direct-child buckets remain counts and redacted identities, not part of the primary total.
- DOM/lifecycle counters are proxies for mounted surfaces and activity-log volume; per-session lifecycle summaries include ordinal, connection/running/error flags, status, activity-entry counts, estimated JSON size, and type counts without session IDs or raw content. They do not expose WebKit IOSurface/backing-store allocation stacks.
- Additive `ownership` counters sample current Redux indexes and JS-owned services once on explicit bridge/script export. `editor` counts indexed tabs and their `contentChars`/`savedContentChars`; `agentDiff` and `indexedDiff` separately count records, `beforeAfterChars`, hunks and `hunkChars`. Sizes are **logical UTF-16 character slots**, not bytes or distinct strings: aliases across content/saved content, review tabs/registry and hunk/full-text buffers are counted separately. Do not sum them into heap or physical footprint.
- Scans use existing indexes without enumerating/copying full maps, cloning, encoding or serializing text: at most 512 tab indexes, 10,000 indexed diff records, 10,000 agent snapshots and 10,000 hunks per diff group. A group's `truncated: true` means its reported counts/sizes are lower bounds; unseen tabs also truncate agent-diff coverage. Unindexed/orphan map entries, other metadata, editor library/native caches and unreachable GC capacity are outside this projection. `ownership: null` means not sampled/unavailable, not empty or zero.
- `ownership.rpc` reports `sharedListeners` and `handlerRegistrations` in Pivan's shared event registry, `pendingResponseWaits` for its response-wait helper promises, and `pendingMutationSessions` for serialized mutation chains (sessions, not operation count). These are not all SDK/native IPC/callbacks and do not certify late native cleanup after a timeout. Reading them does not listen/unlisten, send, retry, stop, or clear anything; no session/request/event IDs or handler/content objects are exported.
- An explicitly open agent-diff review tab can intentionally retain snapshots after its source session registry is cleared. A nonzero review counter is not automatically a leak. These observations narrow ownership hypotheses; they are neither a heap census nor proof of a memory fix. No Inspector opt-in, live recording or forced GC is required by this export.
- Stable WebKit plateaus are not proof of a leak. File a follow-up leak-fix task only when repeated exports or profiler runs show bounded-repro growth and a contained source owner.

<a id="passive-session-shell-lifetime-observations-t1239"></a>

### Passive session-shell lifetime observations

The additive `sessionShellLifetime` field is a low-allocation alternative to a
full heap snapshot when checking whether old summary/callback objects can be
collected during ordinary work. It requires neither Inspector nor forced GC.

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

## UI-blocking profiler smoke

Use the production-safe UI-blocking profiler when typing or multi-session work feels stuttery and you need ranked event/action evidence without browser devtools or a source rebuild. It is off by default, keeps only bounded in-memory aggregate buckets, and uses the narrow production-safe `ui-profiler-*` bridge commands. For file-based opt-in diagnostics and backpressure guidance, see [state architecture](../state-architecture.md#action-log-and-perf-trace).

```bash
# Start a fresh bounded collection window through the local bridge.
PIVAN_CAPTURE_BRIDGE_PORT="$PORT" node scripts/ui-blocking-profiler.mjs enable

# Exercise several Pi sessions and representative typing, then fetch ranked tables.
PIVAN_CAPTURE_BRIDGE_PORT="$PORT" node scripts/ui-blocking-profiler.mjs summary --limit=15

# Turn collection off when finished.
PIVAN_CAPTURE_BRIDGE_PORT="$PORT" node scripts/ui-blocking-profiler.mjs disable --limit=15
```

The summary ranks buckets by total blocking time and by frequency across Redux actions, Pi RPC handlers, file-watcher routes/dispatches, existing perf-trace timing points, and main-thread stalls. Main-thread stalls are attributed to recent safe event/action context when available; otherwise they use an explicit `unattributed` bucket. Metadata is bounded and redacts prompt/content/text/body/secret-like fields.

Screenshot: not required for the profiler itself because the durable evidence is the fetched JSON/table output; capture a visual screenshot only when validating a UI surface around the workload.

## Memory-retention diagnostics smoke

Use `scripts/memory_retention_smoke.mjs` as an **exclusive full-control fixture workload**, not a read-only production profiler. It records projected memory/DOM counters while switching Session, Indicators, Debug and Diff. The current tab layout is checked against source in portable tests; the helper probes Tech Spec availability and verifies active-tab readback instead of silently sampling an obsolete positional map.

What it captures:

- `get-memory`: verified physical-footprint buckets and known child counts, with unavailable values preserved.
- `get-dom-stats`: projected surface/lifecycle counters and active-tab label, **not raw state/DOM, top classes, viewport text or file paths**.
- Report `pivan.memory-retention.v3`: source/build/app/sample identity, observations and partial failure evidence. Older v2 consumers must adapt; reports remain private.
- Optional diff requires known baseline tab IDs and no existing diff tabs. It verifies one newly created active diff, rechecks that ID before closing and checks the close acknowledgement; it never closes all diff tabs. Exclusive control is still required—readback is not an atomic UI lock.

Prepare/admit an owned instance using the [manual diagnostic recipe](#operator-driven-manual-diagnostic-instance).
Resolve its actual port and app `pid:birth` identity; choose a new private output:

```bash
npm run memory-retention:smoke -- \
  --port "$PORT" --expected-app-identity "$APP_IDENTITY" --authorize-workload \
  --out "$OUT/surfaces.json" --settle-ms 750
# Optional: --diff-path /absolute/qualified/small/source-file
```

Both workload templates require explicit authorization/identity/output and a qualified
port; there is no default port or report path. Requests have 25-second/2-MiB bounds
and a default 15-minute cooperative run deadline (`--max-duration-ms` overrides it).
Existing outputs are refused before contact. Handled failures keep `ok: false`;
abrupt termination can leave incomplete output. No timeout proves target-work
cancellation, and failures never trigger automatic close/retry/kill.

If `--diff-path` is omitted, the helper still samples Cockpit tab transitions but skips the editor diff open/close leg. Use a small, stable source file for `--diff-path`; the goal is to exercise the diff/editor surface, not to benchmark a huge diff.

The helper prints numeric observations and reserves a new report with mode `0600`.
Keep it in private local storage (task scratch for managed work); share reviewed
summaries only. Raw build/process identities are not anonymous. Portable helper and
[bridge-boundary tests](../../src/__tests__/profilingBridge.test.ts) are not live GUI proof.

Interpretation guidance:

- A stable WebContent/WebKit plateau is not automatically a product leak. Treat it as a candidate only when repeated samples show unbounded growth, a hidden mounted surface count stays unexpectedly high, or a specific transition creates memory that never plateaus/releases across a controlled repro.
- Primary `footprintTotalKb` includes only the backend and verified WebContent; GPU/Networking helpers and Pi children are separate diagnostics. Helper failure does not invalidate a complete primary sample.
- `directPiChildren` is expected while live Pi sessions or dev helpers are running. `defunctDirectPiChildren > 0` is cleanup/reaping evidence, not an explanation of footprint pressure.
- DOM counts are proxies for mounted/hidden policy; they do not expose WebKit layer/IOSurface ownership or allocation stacks.
- Dev builds include Vite/React/debug overhead and are not a substitute for production profiling.

Safety and profiling boundary:

- Do not relaunch, kill, or instrument a currently open production app without explicit task/operator approval.
- Native SDK reports, stack logging, Instruments and full-control production workloads need their own admitted method/target authority; do not change protections to force access.
- Use production profiles or approved launch-time profiling for conclusions about the production WebKit graphics/backing-store owner. Use this smoke to make future repros repeatable and to identify which surfaces/process buckets deserve deeper profiling.

For an already-running production app, use the [capture-only memory export](#production-memory-diagnostic-export), not a full-smoke launch, `get-memory` or a UI workload. Resolve the exact target/port and preserve its sessions. A separately authorized owned release fixture can use full control, but is not passive production observation.

## Session lifecycle memory leak profile

Use `scripts/session_lifecycle_memory_profile.mjs` when the question is whether repeated Pi session open → local prompt → close → settle cycles retain memory over time. This profiler complements `memory_retention_smoke.mjs`: instead of switching representative surfaces once, it repeats the session lifecycle and compares post-close settled samples across cycles.

Use the same [owned-fixture admission and bounds](#memory-retention-diagnostics-smoke).
The baseline must have known empty session/activity/diff/DOM ownership counters;
the driver binds input/close to the session ID returned by its own open command.
Do not interact with its UI or run another controller concurrently.

```bash
npm run session-lifecycle:profile -- \
  --port "$PORT" --expected-app-identity "$APP_IDENTITY" --authorize-workload \
  --cycles 3 --post-close-ms 30000,120000 --out "$OUT/lifecycle.json"
```

`--post-close-ms` lists **sequential extra waits** (30 seconds then another 120),
not absolute checkpoints; each sample records elapsed time since close. Prompt
settle timers do not certify provider completion or a GC barrier. A maximum of 100 cycles,
10 extra idle checkpoints per cycle and finite numeric options are enforced; `--help` does not contact a target.

For quick smoke of the profiler mechanics, use a shorter settle list such as `--cycles 1 --post-close-ms 1000`. Do not treat a short smoke as leak evidence; it only proves the bridge lifecycle and report writer work.

What it captures per sample:

- build/version identity from `get-about-info` (version, build mode, commit, dev instance, ports, pid);
- `get-memory` verified primary/backend/WebContent footprints, separate GPU/Networking helper footprints and direct/defunct/other child counts; report schema `pivan.session-lifecycle-memory.v3`, with app/sample identity and nullable unknown measurements/counters (v2 consumers must adapt);
- `get-dom-stats` surface proxies (element/hidden counts, cockpit tab, Pi session surfaces, editor/diff surface counts);
- projected lifecycle counts (Pi RPC, running/connected/registered sessions, questions, activity and diff records); no raw state/DOM or dynamic status/type payloads.

Safety and redaction:

- The default `/name` control needs no model workload. Custom prompts may invoke real providers/tools; the explicit workload grant must cover that. A leading slash is descriptive, not a safety certification.
- The JSON records prompt lengths and local slash-command status only. It does not write raw prompts, transcript text, tool-result content, or session IDs.
- The profiler uses bridge-visible process/DOM/session diagnostics only. It does not run root `footprint`, Instruments, MallocStackLogging, or relaunch/kill production apps.

Interpretation:

- `released` is a footprint classification: final settled value returned within the baseline window, not proof that every native object was released.
- `plateau` means settled samples stayed inside the documented threshold; a stable WebKit/WebContent plateau is not a leak by itself.
- `monotonic-growth` means every independently measured settled cycle grew beyond the per-cycle threshold and net growth exceeded the total threshold. Missing/unverified footprint, missing IDs or cached samples reused anywhere including baseline yield insufficient data. Unknown owner counters are not a zero-owner witness. Changed app identity/helper counts invalidate comparison; unchanged counts alone do not prove unchanged helper births. Retain build/cohort/settle and dominant-bucket evidence for further investigation.
- `inconclusive` means the run needs longer settle windows, more cycles, production-smoke confirmation, or deeper profiling before claiming a retained-memory leak.

These templates make controlled workload mechanics repeatable, not a proven WebKit graphics reproducer. Native ownership needs separately admitted evidence; neither mocks nor a low post-close footprint establish a cure.
