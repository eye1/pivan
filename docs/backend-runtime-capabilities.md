# Rust backend runtime capability contracts

← [Dependency direction and architecture](backend-architecture.md#dependency-direction) · [Native startup seam](backend-architecture.md#native-pitask-start-seam)

Use the section for the affected runtime capability. Product policies remain with their linked owners; these contracts describe native and core responsibilities, observation, and effect ordering.

## Runtime readiness and operational adapters

`lib.rs` wires `prerequisite_ops::{NativePrerequisites, NativePiReadiness}` to
application `readiness` and native probes. Domain `readiness` owns serde
report/diagnostic values and pure compatibility evaluation. The application sees
only source/path report identity, not native `PiCommandSpec` internals.

- `PiReadinessProbes` supplies diagnostic observations, global selected-model
  settings, runtime resolution, version, catalog and non-refreshing auth checks.
  Application preserves the lazy order: diagnostics/settings, resolve, version,
  RPC, then auth only for an unambiguous selected model. Missing runtime, failed
  version and failed RPC return before later probes. Catalog entries never prove
  credentials; zero models, missing default and auth refusal are distinct reports.
  The probes do not refresh providers, expose credentials or install anything.
- `PrerequisiteProbes` checks SSH/auth before Git. Report order is Git/access/SSH/keychain/
  gh/runtime/system Pi/Python/Node/template/validation. Either SSH or gh auth
  can satisfy transport readiness. Probe-specific path/OS diagnostics and scaffold
  drift presentation stay outer; pure Git/SSH/keychain/Python/Node evaluation,
  final readiness and setup-log aggregation have one domain owner.
- `exec_env`, `managed_git_tools`, `managed_python`, `pi_runtime`,
  `runtime_cli_tools`, `harness_runtime` and `diagnostic_probe` own executable
  discovery, managed selection, process environments, package paths, filesystem
  identities/cache and authorized temporary wrappers. Embedded Python owns Git/gh
  minimums and validated compatible fallbacks. Invalid explicit managed Python
  fails with repair guidance instead of using PATH Python.
- `app_operations::Operation` is the typed, allowlisted native transport for
  v1 requests. JSON decoding/correlation, operation/effect validation, output bounds,
  deadlines, process groups and retention parent-stream ownership stay outer.
  Domain `readiness::validation::ValidationEvaluation` interprets only the observed
  exit code and diagnostic strings: completed transport with nonzero validation
  is failure, retaining the exact 4000-character error tail. Cancellation/timeout
  report uncertain effects; callers reconcile before retrying. Consumers such
  as Git summary regeneration use typed operations, not arbitrary commands.

## Persisted Pi history, settings, attachments and diffs

`lib.rs` commands and file-only RPC interception route through `pi_history` /
`pi_attachments` to application `pi_history` storage capabilities. Live and saved
history share domain `pi_history` Pi decoders and diagnostic redaction, and the
native prompt-image reader. File capabilities have no event emitter, live state,
process or sync authority.

- **`HistoryRead`** opens a read-only `HistoryCursor`. The application owns stop-message inclusion, tail bounding and hydration selection; the native cursor keeps physical line numbers and skips malformed/unsupported records. Tool hydration matches line number **or** message ID, then checks type, tool ID and block index (a stale line may win over a different ID). Operator hydration requires every supplied line/message fact to agree. User entries carry a reference and SHA-256 of the displayed text after attachment-context redaction. Reply companions: `operatorEntries` (compact user references before the tail, which the frontend prepends) and `savedSettings` (provider-qualified model and thinking along the last-entry parent chain, captured before startup can append fallbacks; settings-only history counts as absent). None rewrites bytes, reads current files/Git as history, or is a second store.
- **Activity projection:** domain `pi_history` projects parsed entries, tracks tool
  origins and resolves read paths against the first-line session CWD. Snapshot
  references omit physical line numbers. The native cursor owns reads and origin
  read-ahead, supplies the SHA-256 hash of displayed operator text, and resolves
  relative non-read tool paths against the selected workspace on demand.
- **`SessionCatalog`** keeps legacy list/name/history readers (at most 30 candidates
  before metadata reads) separate from the [durable Resume catalog](session-launch-workflows.md#durable-session-catalog).
  Domain `pi_history` projects labels, session identity and timestamps; native
  catalog code owns transcript and record I/O and scoped picker admission.
  Development logs one non-secret read-accounting line per request.
- **`pi_session_grouping`** owns optional display-only epic/type sidecars under Pi's agent directory, validated by workspace/path/header/device/inode and current epic membership and written atomically under a directory-inode lock with monotonic generations. Live context and correlated saved-path observations record associations under the [display identity rules](session-launch-workflows.md#durable-session-display-identity). The history reply adds an optional `savedEpicGrouping`; failures stay diagnostic. The four-value display category comes from a separate optional startup input. V2 reads and upgrades v1 epic-only facts; strict old writers refuse v2 rather than erasing it. No task, launch role, prompt, credentials or consent is stored. See [launch placement](session-launch-workflows.md#public-contracts-and-single-owners).
- **`SettingsStore`** resolves one global settings path per operation. App Settings exposes six typed boolean controls; the domain maps canonical nested Pi keys, rejects malformed content and preserves unknown keys and model/thinking defaults. Native holds Pi's `settings.json.lock` for the whole read/modify/write (never stealing a busy lock) and replaces atomically, preserving permissions. Only a genuinely missing file starts empty. Thinking commands go to live RPC, never to the settings file.
- **`AttachmentStorage`** exposes opaque decoded images and sizes. The application checks supported MIME before decode, then empty/50 MiB bounds. The native app-owned temp child is pinned and verified; untrusted sources open no-follow; writes and session cleanup are descriptor-relative and exclusive, removing partial writes; deletion revalidates the root and never removes foreign files. See the [screenshot path contract](session-launch-workflows.md#screenshot-intake). Ordinary prompt batches reuse the guided image-copy primitive and keep UI history human-only without rewriting transcripts.
- **Diffs:** native `pi_rpc_diff` normalizes edit argument aliases. Domain
  `pi_history::diff` decodes numbered Pi diff lines and projects replacements and
  hunks with Unicode byte caps; tool-result context is never shown as a full file.
  Command discovery is outer-only: shallow `.agents/commands/*.md`, first H1,
  native order, legacy `.claude` ignored.

## Live Pi lifecycle

`lib.rs` wires start/send/abort/close through the `pi_rpc_ops` adapters to
application `pi_live::{start, install, send, run}`. Domain `pi_live` owns normalized
events, command intent, the 256-byte tool-argument accumulation bound and final
argument precedence. Application contracts use no Tauri or native effect types.

- **Startup:** the native entrypoint resolves the selected workspace and checks
  worker authority before admission. Application holds opaque admission
  through runtime/guard/channel/shell-context preparation, launch and installation;
  it then transfers the lease and channels into the registered session. Preparation
  and launch errors propagate and drop the lease. Native launch checks
  task-start/successor authority at spawn, records the process group and kills/waits
  on recording failure. It does not cache authority or retry. Shell context and
  late source-context reload are native.
  [Worker checkout admission](#worker-source-checkout-admission) runs before preparation.
  Each spawned GUI Pi process receives the compiled questionnaire clarification
  asset alongside the skill-context append, not as a user prompt or terminal policy.
- **Installation:** application captures native pipes, registers, then starts
  stdout/stderr workers and the 500 ms initial-prompt sender, then attaches the
  lease and channels. Registration failure kills/waits only the newly owned child.
  Missing pipes fail before explicit kill/wait; failed startup does not roll back
  numeric cockpit registration. Production requests all three pipes.
- **Command acceptance:** native `pi_live/commands.rs` classifies wire intent and
  encodes wire aliases. Application cancels successor evidence best-effort before
  abort or identity change. Identity changes invalidate start then creation
  channels, propagating errors before write. Writes acknowledge transport, not
  completion. Pi and the frontend own active-prompt rejection and current-failure
  reconciliation. Native answer, abort and close paths have distinct errors.
- **Stream:** native `pi_live/wire.rs` decodes LF/CRLF JSONL, blank/skipped records,
  diagnostics and correlation. Application receives events/skip/EOF/read errors,
  publishes facts in order and owns running/error/idle statuses. Only
  `AgentSettled` publishes done then idle and settles channels normally;
  `AgentEnd`, assistant failure, retry, compaction and command responses do not.
  Explicit transport errors publish error then error status and cancel channels.
  Start-channel settlement failure does not suppress successor settlement;
  failures are diagnosed separately. Native projection does not deduplicate
  `agent_settled`; Pi/frontend reconcile normal one-run completion. EOF checks
  registration/exit, publishes any unexpected-exit failure then disconnected,
  removes the handle and kills/waits. Removed sessions suppress unexpected-EOF
  errors. A read error publishes error, removes and stops without disconnected.
- **Projection:** native `pi_live/events.rs` owns Tauri names, payload omission,
  response mapping, sanitized diagnostics and real file preimage/diff effects.
  The stream adapter owns per-worker accumulators/pending edits; domain handles
  byte thresholds and authoritative final arguments. Delivery is best-effort and
  grants no authority or cleanup control.
  The adapter has no navigation, launch or channel-settlement capability.
- **Launch extensions:** see the [subscription adapter](claude-code-subscription.md#enable-and-apply)
  and [catalog producer](session-launch-workflows.md#durable-session-catalog) for
  their startup and lifetime boundaries.
- **Connection recovery:** the domain owns classification and admission/backoff; the
  native registry owns the open-session [wake/path/host lookup effects](integration-event-sources.md#wake-and-connectivity-recovery).
  Correlated reads keep frontend attachment priority. Same-session prompting
  requires process/lease, history/model and fresh task authority checks.
- **Kanban automatic continuation:** domain `pi_live::auto_continue` owns settings
  validation, turn and idle eligibility, caps and escalation. Native owns settings
  file I/O, task authority checks, Pi requests and continuation input, Kanban and
  trace recording, and progress emission.
- **Resources:** idle retains admission. Close removes the handle, invalidates channels,
  signals the child and removes numeric cockpit registration. Drop cleans shell context,
  the managed-Python shim and session copies, not retained task destinations. Ordinary
  image batches survive composer cleanup, later turns and uncertain writes. Identity
  commands drop image sources before transport. [Chat drop copies](session-interaction.md#drop-files-into-chat)
  follow confirmed changes. Process-group receipts outlive handles.
  `session_id_ops.rs` owns atomic allocation and map locking.
- **Tool guard:** `tool_boundary_guard.rs` enables the session's atomic config
  before spawn and binds it to the exact handle before workers or initial prompt.
  Reads/writes (including baseline/shadow/strict mode) target only that live
  string RPC ID; failure preserves confirmed state. Drop removes only that
  session's temporary directory. The guard has no app-wide preference or restart
  authority. `tool_boundary_context.rs` writes
  the exact-byte startup effect manifest. The extension passes the guard to the
  Bash delegate after spawn hooks and before local exec. See the [guard contract](tool-boundary-guard.md)
  for syntax, dynamic bindings, packaging and check/use limits. This is not OS confinement.

Tests cover preparation failure releasing admission, registration-failure
cleanup and normal one-settlement streams separately from the edge cases above.

## Worker source checkout admission

[Primary checkout admission](../src-tauri/src/pi_rpc_ops/primary_checkout.rs)
checks an unambiguous managed source primary for Kanban Start/Resume, successor
and repair workers. An off-base or detached HEAD or in-progress Git operation
returns the existing pre-spawn rejection with Terminal recovery steps. Ordinary
and creator sessions skip it, as do missing or unreadable checkout observations.
It neither invokes Git nor changes the checkout; worktree setup still owns dirt
classification. Start records a failed attempt; Resume records the refusal in
the trace without replacing the previous run or transcript.

## Provider authentication

The six `pi_auth_ops` commands call application
`pi_auth::{list, login, logout, start_login, respond_prompt, cancel}`. Domain owns
shared serde results and lexical requested-operation IDs. Native `NativeAuth`
implements batch transport and live launch; `PiAuthOperationRegistry` implements
the focused registry. `NativeAuthStream` feeds decoded records to application `run`;
`TauriAuthEvents` delivers the transient `pi-auth-event` envelope.

- **Authority:** `Login` borrows provider/method/secret only through transport and
  deliberately has no Debug/Serialize. There is no credential repository, filesystem,
  environment, generic process or chat/task-authority capability in the core. Pi's
  adapter-owned `pi_auth_ops/helper.js` owns non-refreshing runtime construction,
  provider/method selection, prompt matching, 90-second timeout and credential writes.
  Logout removes Pi-owned saved credentials; refresh failure is tolerated. Ambient
  environment/models configuration and unrelated provider entries remain untouched.
- **Outcomes:** adapter decoding preserves malformed/unknown line skipping and the
  last batch result. List still reads providers irrespective of helper `ok`, failing
  on malformed providers. Provider failure in login/logout returns `ok=false`,
  retained events and empty provider fields; malformed provider lists on success
  default to empty. Transport errors are not authentication results.
- **Correlation:** operation IDs are ASCII-filtered and capped at 80 characters;
  only empty IDs consult the native clock/counter. The helper ignores wrong/stale
  prompt IDs; Rust passes them through. Reusing an ID replaces the registry entry.
- **Lifetime:** native launch captures pipes, writes initial input, registers and
  spawns stderr/stdout workers in that order. Application streams events/results,
  then waits and removes the operation on EOF or read error; absence of a result
  emits failure. Cancellation removes before best-effort cancel write/kill and
  emits cancelled even for absent IDs. A worker can emit a later failure. Partial
  startup and same-ID replacement are not atomic cleanup boundaries.
- **Security/output:** actionable URLs are raw for transient UI handoff; completion
  summaries omit URLs and secrets. The helper owns sanitization and prompt kinds.
  Bounded live stderr and the first-line batch fallback are not guaranteed secret-free.
  Event-delivery failure does not suppress cleanup; Pi owns provider policy.

## Task publication, start and continuation authority

`lib.rs` / `task_start_ops.rs` wire native channels and ledger
transactions → application `task_authority::{publication, ready, start, successor}`.
Domain `task_authority` owns the strict serde wire evidence values; native channels
own their private binding and outcome records.

- **Publication:** application validates schema, registered origin/workspace,
  sequence/time bounds, historical association, canonical path and Git publication
  in that lazy order, with two distinct clock observations. `PublicationRead`
  exposes observations only. Native code owns receipt reads, kernel origin
  ownership, retention, acknowledgment and projection cache. Historical projection
  does not rewrite the receipt or its original Git object path.
- **Readiness:** only the live consent-gated creation channel calls `ready::verify`.
  It revalidates immutable publication, helper directory-binding digest and chain
  snapshot before approval. Readiness checks target/file safety, not packet quality
  or generated progress: optional plan/trace/spec/INDEX are not consumed or hashed. Safe
  checklist/optional supported Kanban, active creator/lifecycle/lock exclusions
  are mechanical inputs. Launch consumers share this verifier; editorial lint is
  separate.
  `PlannerEvidence` exposes that fixed sequence, not generic file writes. Native
  [launch consent](guided-publication-events.md#opt-in-verified-implementation-handoff)
  lives in an app-owned store outside the creator's channel. The channel mutex spans
  verification and outcome persistence. Finishing planner v1 is not confirmation
  that a session started.
- **Start/Resume:** `Channel` bounds native chat references and owns attempts.
  The Pi registry lends coordinator scope without giving this adapter grant control.
  Application validates provenance and fresh directory identity, applies the
  action and sequences launch and finish. `StartAttempt` is neither Clone nor
  serializable. The channel mutex spans revalidation, dispatcher identity, Start
  readiness or exact Resume run/transcript, commitment, fsynced outcome and spawn.
  Persistence failure retains the in-memory commitment; spawn failure retains
  uncertain state and durable launching evidence. Only confirmed target session
  linkage finishes as started.
- **Successors:** read-only `ChainRead` traversal has no approval, claim or launch
  capability. Application owns pending/claim/verify/begin/finish and final launch
  transitions over borrowed ledger evidence. `SuccessorEvidence` is implemented
  inside the native flock transaction: declaration/revision, released
  predecessor, exact completion records, fresh target ownership/readiness and final
  dispatcher identity are rechecked before durable commitment and spawn. Its nested
  launch result intentionally permits the transaction to persist uncertain state
  after spawn failure. A failed precondition aborts without changing the ledger.
  Native chain approval/registration binds canonical directories and finalizer-tail
  records under the same ledger lock; editable declarations alone grant nothing.
  V1 edges use declaration-independent checks without backfilling consent. Chain
  discovery is read-only; pending reconciliation records rejection/registration
  transitions in the outcome ledger.
- **Outer mechanisms:** `kanban_start.rs` owns exclusive create/fsync/token release;
  `task_resource_fence.rs` owns inode-bound descriptors, flock admission, generation
  and process-group receipts. Neither warrants a duplicate inner lease. Live-session
  access/Tauri dispatch is native; the core cannot navigate. [Resume context and input](kanban-workflows.md#resume-context-and-input) owns session preferences, not task-start permission.

## CI monitoring, local history and retention

`lib.rs` wires `ci_monitor_ops`, `remote_ci_ops`, `local_ci_history` and
`task_retention_ops` adapters to separate application capabilities and shared
serde/domain classification. Local history uses JSONL schema v1.

- **Local Check:** `LocalCheck` supplies timestamp, directory observation and the
  explicitly mutating `CheckAndRepair` operation; `Monitor` adds PR reads. Queries
  run PR-before-Check. Local Check takes its timestamp before directory admission;
  a failed PR query takes a fallback timestamp when reporting the error. Missing
  workspace is unavailable; failed helper validation is failed. No PR checks is
  unknown, never passed. Native code selects `gh`, builds arguments and formats
  errors; the direct `gh` wait has no timeout.
- **Remote:** `RemoteEffects` exposes only `observe`; `observe_only` validates
  versioned protected-branch facts and has no executor port, so no snapshot can start
  workers, repairs or merges or change lifecycle. Deprecated task-count envelope slots
  stay zero. Python's branch-health store/provider/latest reducer owns monitoring
  behavior: see [monitoring ownership](monitoring-workflows.md). Checked merge,
  `task-ci-wait`, saved setup and explicit hosted coverage keep their own fresh proof gates.
- **Publication:** local `SnapshotDelivery` and remote `ObservationDelivery` each check
  cancellation once before emitting (history failures stay diagnostic-only; suppressed
  remote contention is logged). This is not an atomic publish/stop guarantee:
  cancellation after the check can still race delivery. Neither port can authorize a
  merge or start.
- **History:** application `record` holds the caller's native recovery lock across event
  creation and `HistoryAppend`. Sequence is consumed before append; failed storage
  neither arms nor clears the per-workspace, per-session latch; one successful recovery
  clears it and restart never infers recovery from disk. Identity, app session PID/time,
  locking, append/flush and 30-day pruning are native. Malformed records are classified,
  never rewritten or deleted.
- **Retention:** the `Maintenance` use case receives clock, cancellation, stop, wait and
  sweep collaborators. Clock rollback waits a full interval; each wait is capped at
  60 seconds. Core accepts `SystemTime`/`Duration` values but performs no clock reads.
  `task_cleanup_preferences` owns validated atomic settings. `RetentionSweep` owns
  parent-stream cancellation; Python owns eligibility and deletion. [Task scratch retention](task-scratch.md#automatic-terminal-task-retention) owns cadence, deadlines, proof and effects.

## Native diagnostics and platform services

`lib.rs` wires `transport::get_memory_snapshot` to `memory_ops`. Domain
`native_diagnostics` owns process/usage values, Pi/defunct classification and
stable-cohort validation, without native handles, clocks, cache state or FFI.
About has no cleanup or restart entrypoint. Ordinary session shutdown and
workspace coordination have independent owners.

- **Sampling:** domain `stable_values` requires unchanged cohort/service and start
  identities, rejects failed/missing/duplicate measurements and retains the first
  values. Native `memory_footprint` owns launchctl wire decoding, bounded pipe drain,
  kill/wait, public macOS rusage ABI and unsupported-platform errors. `memory_ops`
  owns collection serialization, real clocks, 30/5-second cache TTLs and timestamped
  wire snapshot assembly. The independent Pi/tools observation uses domain
  `pi_tree` and `PiTreeComparison`
  for ancestry and identity checks. The native adapter owns table reads, rusage
  calls and wire assembly; the secondary result never enters primary caches/history
  or invalidates primary success.
  See [scope, budgets and UI semantics](preferences-diagnostics.md#separate-pitools-footprint).
- **Chart retention:** `memory_history.rs` is the bounded native-process-memory
  helper for completed verified primary samples and authoritative
  main-document reload facts. It retains numeric totals and same-sample Backend and
  Frontend components, times and safe identities, not process payloads. Component
  sums must match the safe total; there is no collector, disk IO or user-content ownership.
  Snapshot responses carry a revision-bound chart cut; full
  native restart clears it. See [caps and projection rules](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history).
- **Platform availability:** independent thin macOS system-wake and NWPathMonitor
  callbacks forward only closed hints to the live Pi owner. Lifecycle journaling
  remains observation-only and neither gates nor executes continuation.
- **Authority limit:** sampling is read-only. Cached footprint and domain process
  facts grant no termination, restart or session-close authority. The separate
  [frontend recovery checkpoint owner](frontend-reset-recovery.md) preserves genuine
  document-loss recovery; it has no memory-threshold admission or attempt latch.

Outer-only platform owners:

| Module                       | Why it stays outer / lifetime and authority                                                                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev_process_ops.rs`         | Environment/root/runtime admission and v1 cleanup responses: disabled/missing-root/runtime skips, partial errors and RSS fields. The external harness owns stale-group eligibility and execution.                            |
| `screenshot_ops.rs`          | Dev main-WebView snapshots and PNG signature checks/atomic publication. DOM data URLs create parents before validation and accept signature-only bytes. Refusal preserves existing output; capture grants no path authority. |
| `state_log.rs`               | Real dates, environment routing, 10 MiB rotation, ten-file pruning, append/flush lock and release/force exposure. Rotation precedes the write lock; failures can leave partial effects.                                      |
| `webview_origin.rs`          | Tauri asset resolution and HTTP/CSP/header encoding. The origin is fixed; missing assets return 404 and invalid headers are omitted.                                                                                         |
| `dev_bridge.rs`              | Loopback HTTP, bounded correlation, Tauri events and debug/full/capture-only exposure.                                                                                                                                       |
| `dock_icon.m`, `../build.rs` | AppKit icon lifetime, native compilation and build resources. `lib.rs` composes and registers them.                                                                                                                          |

`dev_bridge` is an outer transport capability called only by composition. The
production capture-only bridge delegates the two admitted commands (DOM capture
and read-only memory export) through the same bounded frontend request/result
correlation as in development. It does not expose generic native invocation.
