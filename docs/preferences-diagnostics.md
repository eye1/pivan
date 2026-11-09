# Preferences and diagnostics (T1002, T1285)

## Ownership and contracts

`features/preferences/ui/` owns Settings, About, memory and scaffold-divergence
presentation. `features/preferences/domain/` owns About text and feature-specific
sparkline projections. Reused JSON codecs, memory display/trend, action-log bounds
and v2 export projection live in `shared/diagnostics/`, without browser, Redux,
Tauri or clock dependencies. `shared/diagnostics.ts` owns native wire DTOs.

About retains ordinary **Copy diagnostics**, dismissal, build/workspace/tool
information, template drift and explicit Web Inspector controls. It has no memory
reclaim/restart or clipboard memory-export action, dedicated collector, lifecycle
subscriptions or pressure policy. `application/diagnosticExport.ts` only copies the
ordinary diagnostic summary and reports unavailable/failed clipboard writes.
Opening or closing About does not collect a memory export or stop sessions.
Build shows the passive native `uiReloadCount` snapshot beside Commit, including
zero. It is sampled on mount through the existing About request, with no polling
or reload control; request failures never fabricate zero. See
[reload semantics](session-lifecycle-diagnostics.md#passive-about-ui-reload-count).

The independent dev bridge loads About/memory inputs in parallel and samples DOM,
profiler, origin and current-store ownership before calling the shared v2 projection.
The existing `pivan.memory-diagnostic.v2` schema, bounds and privacy contract remain;
legacy `about-dialog` provenance is compatible data, not a supported UI action.
Ownership counters synchronously read current store indexes at sampling time, without
full-buffer subscriptions/caches. The pure `shared/diagnostics/memoryOwnership.ts`
projection is fixed-key and length-only, with bounded index/hunk scans and explicit
lower-bound truncation. Older callers have null ownership, not zero. Logical UTF-16
slots can overlap/alias; intentionally open review snapshots may outlive sessions.
Neither is a physical-memory or leak claim. See [memory export interpretation](dev-bridge.md#production-memory-diagnostic-export).

### Passive session-shell observations (T1239)

`lib/sessionShellLifetime.ts` is a platform-owned, document-local weak observer,
not Redux or UI state. The session-launch hook registers committed summaries and
the two isolated callbacks without sharing provider lexical scopes. Only the
existing explicit export samples its fixed windows; the shared v2 projection
copies numeric fields and fixed roles. No extra About UI, Inspector, timer,
finalizer, strong target history, snapshot, GC or native command is introduced.
See [bounds and interpretation](dev-bridge.md#passive-session-shell-lifetime-observations-t1239):
noncollection is inconclusive, evictions/resets are not reclamation, and counts
are not bytes, reference paths or a leak/prevention verdict.

## Deliberate toolbar details (T1530)

T1552 restores full widget-owned details on 1000 ms hover or immediate keyboard
focus, without moving focus or adding info icons. Native titles are suppressed.
Memory is the deliberate modal exception (T1556): click/Enter/Space on its native
button opens centered **Memory details**, never hover or focus alone. It uses the
app backdrop, themed header/close and bounded scrolling, remaining open through
pointer departure and live data updates. Header close, Escape or backdrop click
dismiss it; Copy values stays inside. Focus enters the modal, Tab/Shift+Tab stay
inside, and dismissal restores the connected opener without reopening. Hiding the
indicator disposes the modal. No modal action adds a sample request or collector.
Harness divergence and artifact backup
retain full help/error content and exact appropriate Copy payload. Pointer/focus
travel preserves access to Copy and the explicit Reconnect Drive footer, with a
1200 ms departure grace. Close/Escape restore opener focus without reopening;
outside pointer preserves its target action. Repair, reconnect and other primary
actions keep their existing confirmation and identity checks; merely reading
or copying details initiates none of them.

## Memory indicator visibility and current-run history (T1347)

App Settings → Display → **Show memory indicator** controls only toolbar/modal
presentation. It defaults shown; the single `uiPrefs.memoryIndicatorVisible` boolean
is lazily restored for each store using `pivan.memory-indicator-visible`. Only a
saved boolean `false` hides it; absent, malformed or unreadable storage defaults
shown. Storage write failure leaves the session-local choice effective.

EditorArea keeps MemoryIndicator mounted even when hidden and across body navigation.
Its existing immediate/completion-delayed minute sampling and one-second age/pruning
clock continue; toggling visibility never restarts requests, clears history or adds
polls. Hiding disposes the modal and its focus target; re-showing starts closed.
Completed samples are diagnostic facts only, independent of visibility. Neither
sampling nor presentation/history authorizes a reset or substitutes stale last-good values.

History is memory-only for the current app run: up to a rolling six hours, inclusive
at the cutoff, capped at 361 minute-cadence points. Slow collection, failures and
sleep can produce fewer points; no catch-up values are fabricated. Expiry continues
while hidden, failed or pending. Cache/collection-time provenance, birth-identity
reset, last-good values, stale graph suppression and recovery remain unchanged.
The numeric history now belongs to native process memory, not the React document:
main-document resets recover it through the existing serialized memory snapshot,
then ordinary polling continues. A full native restart starts empty. No samples or
markers are written to disk/localStorage; only visibility persists. An additive
bounded cut carries birth identity and revision, with malformed/foreign/older cuts
rejected. Retained points seed only chart geometry, never last-good display or
effect requests; there is no second collector or hydration timer.
The chart uses actual available timestamps (6h/3h/now for a full window), preserving
short-run scales and MB/GB values. Dashed vertical **UI reload** lines mark actual
main-document starts after initial startup, with accessible names/times, on the same
scale. Markers are retained for the inclusive six-hour window, capped at the newest 2,048
reload sequences; overflow/expiry never reduces About's cumulative count. An event
can extend a short-run axis earlier but never fabricates measurements: empty or stale
sample geometry remains suppressed. Native read/write and frontend age ticks prune
both sets even when presentation is hidden or collection is failed/pending.

Deterministic native/trend/chart/hydration tests prove six-hour boundaries, +1ms expiry and cap. Connected
indicator/Settings/EditorArea tests prove hidden startup, pending success/failure,
repeated toggles, no sample storage, modal disposal, copy/Escape and navigation.
Short isolated live smoke verifies presentation, not a real-time six-hour soak.

### Separate Pi/tools footprint (T1525)

Memory details adds a smaller **Pi + tools** physical-footprint aggregate, explicitly
**not included in total**. Its measurement age is tracked independently but not displayed;
the upper age describes the primary footprint. Copy values and accessible
text match it; the toolbar and chart remain backend + verified WebContent only.
It covers this native app's live direct Pi roots and currently attached descendants,
not other apps, unrelated children, detached tools or historical spawn ownership.
The sum is per-process footprint, not unique system-wide memory. A verified empty
tree shows zero; incomplete, denied, changed, over-budget or older/malformed payloads
show unavailable, never a partial sum. A failed request clears the secondary value;
a pending/aged retained observation exposes its pending/stale status.
Primary cache replay/failure does not suppress a fresh independent secondary result.

The existing serialized request/cadence owns collection: one reused table plus one
additional bounded two-second table cut, capped at 8,192 rows and 128 live members,
with at most 257 additional direct native rusage calls. Parent edges, cohort and
birth identities (including the app) must remain stable. No new poller, profiler,
privilege, disk state, process-management or export-schema change is introduced.
Native/domain fixtures cover scope, churn and cost; connected MemoryIndicator tests
protect copy/ARIA, independent freshness, hidden/unmount behavior and primary exclusion.

## Scheduler execution visibility (T1247)

The toolbar Scheduler dialog is observation-only. Eleven fixed logical definitions include
inactive/never-run native and frontend jobs. It reads `get_scheduler_observations` plus
process-memory frontend facts every two seconds **only while open**, using a completion-delayed
read loop. Reads, opening, Close and Escape have no scheduler, preference, sync, cleanup,
merge or worker capability. It never mounts Git's effectful background projection.

Remote CI's current native cadence is **Immediate; 180s minimum between starts**.
This means 57s of work leaves 123s until the next start, not another 180s after
completion; longer requested intervals remain longer, lower values clamp to 180s.
Overruns get one post-completion/control opportunity without overlap/catch-up.
Opening/refreshing this dialog never requests a poll or metadata refresh.

Rows use a fixed interest order: workspace state validation → automatic workspace Git →
Remote CI → artifact Drive backup → task worktree/scratch cleanup → stale dev-process cleanup →
read-only storage estimates → native lifecycle heartbeat → memory sampling → **Task launch queue**.
Conditional quiet-turn checks appear inside **Quiet-turn status checks**, with no Network
recovery job (T1573). Current activity, latest result and timestamps never move or hide rows:
even a Running conditional job stays in the bottom group across refresh/reopen. These groups
describe presentation, not changed eligibility, cadence or execution priority.

**Task launch queue** (`task-reconcile`) processes already-authorized task-start and
successor requests through normal launch gates. Its immediate/2s, one-in-flight loop is
unchanged. Active reconciliation owners are not active tasks; Current queue check and
Latest queue check describe loop attempts, not individual launches. Success means only
that the check completed, not that a task launched, is ready, or the queue is empty.
Queue depth and individual launch status are unavailable in these observations. Failure
can include an uncertain launch, but request-specific reasons are unavailable here:
inspect retained request/session evidence rather than blindly retrying. Latest outcome,
start, duration and owner stay visible while running/inactive; retained non-success
results from other owners remain visible even behind a newer peer success. Missing
outcomes display unavailable. This is not a failure archive: normal per-instance latest
replacement still applies, and earlier successful check times are not retained after a
later failure. No completion observed is unknown history, not an empty or healthy queue.
Scheduler does not create requests or invoke reconciliation.

Quiet-turn status checks explain why an apparently running but silent Pi turn needs a
correlated state read. They are not general session monitoring, task progress or health.
Executing checks and retained latest results are independent. Loading and an empty observation collection do not
claim zero failures or health. Recorded failures and unavailable results show check type and
session attribution even while check descriptions are collapsed.
An inactive failure or a running check's prior failure cannot be hidden by a newer peer success.
Check descriptions/cadence appear once per type. Routine inactive entries without exceptions
are not presented, but remain in bounded observation storage; eligible cancelled/never-completed
owners remain secondary check details. Per-entry diagnostic disclosures retain full RPC IDs, eligibility,
current start and latest outcome/start/duration. Cancellation reasons are explicitly not recorded;
no completed check recorded is not proof that monitoring never executed. Detailed reasons and
response deadlines are unavailable, so no elapsed-time overdue verdict is derived. Success means
only check completion, not task progress, responsiveness or overall health.

Read-only memoized harness labels match exact RPC identity, rejecting stale/duplicate cockpit
mappings. Existing task context/labels identify concurrent sessions with a session suffix;
retired/unmatched identities show “Session context unavailable” and a compact distinguishing ID.
Full IDs stay in diagnostics; fixture attribution remains visible. No disk/native label lookup,
registry label history, navigation effect or execution control is added. A newer completion for
the same instance replaces its old result under unchanged bounded registry semantics. Native
collection errors remain separate and do not erase frontend evidence. Refresh preserves
surviving disclosures; Close/reopen resets local mechanics only. Modal Tab/Shift+Tab includes
visible disclosure controls, excludes hidden content and restores the opener on close. All
these gestures remain observation-only.

T1571 removes publication/readiness polling and its observation producer. Publication and
handoff pending/unknown/rejected/exhausted diagnostics remain in the originating Session;
private native availability hints and finite outstanding-work recovery replace the timer.
Quiet checks keep their independent timing/correlation/exhaustion policy. Existing bounded
observation storage is not bulk-cleared; current and prior quiet failures remain visible
across peer successes, modal refresh and reopen. Full app restart still starts fresh memory.
The dialog's separate open-only 2s snapshot read is unchanged.

The **Workspace state validation** row (`local-check`) validates local harness/task state
and repairs generated summaries. It does not delete task worktrees or run hosted GitHub CI.
The separate **Task worktree, scratch and origin cleanup** row (`retention`) automatically
removes eligible terminal-task resources using installation-wide cleanup periods saved in
App Settings, measured from current canonical `Closed at`. Defaults are six hours for
source worktrees and positively registered disposable scratch, seven days for evidence/default/
unclassified scratch and independently eligible origin-only feature branches, under the existing
[safety and independent eligibility rules](task-scratch.md#automatic-terminal-task-retention).
Local branch refs and whole workspace folders are preserved. A successful cleanup execution
may have nothing eligible to remove; **Success is not proof of a particular deletion**.
These labels describe existing owners, not new controls or changed retention policy.

The dialog starts with the job inventory, without an introductory paragraph or workspace
Scope line; observation reads still filter by the selected workspace. **Stale dev-process
cleanup** stops eligible leftover task-testing servers/app processes (for example, an
orphaned Vite dev server) to free memory/resources. Existing safe-only task/ownership checks
skip active, protected or ambiguous groups; this stops processes, not files or worktrees.
**Success means no errors were reported, and may mean no process was stopped.**
**Native lifecycle heartbeat** periodically writes a bounded diagnostic log entry to help
troubleshoot native-app lifecycle gaps. Success means the entry was written, not UI
responsiveness or task health; it does not restart or recover sessions or jobs. These
explanations change presentation only, not either job's execution or safety rules.

**Storage usage estimates** (`storage-usage`, T1512/T1566) is a distinct native
measured-content-read-only job with owned derived-cache writes: initial observation, then five minutes after completion, with one cancellable
bounded cycle across workspace generations. Raw budget-limited traversal outcome remains
**incomplete**, not failure or a complete total. For best-effort v1 attempts with valid
refresh facts and ordinary complete/no-work/coverage/budget causes, storage-only presentation
says **Success** or **Success with warnings** for successful executions, and **Completed with warnings** for incomplete executions: execution is separate from coverage.
Pending roots, retained root errors, shared uncertainty and persistence degradation remain
visible outside the initially collapsed **Storage diagnostics**. The exact raw outcome,
stage/work/cursor/shared counts and opaque root causes live inside that keyboard-operable
disclosure, which survives polling; modal focus/Close/Escape remain unchanged.
Raw success requires all six categories to finish estimated coverage; ordinary descendant
churn does not invalidate it or require two equal sweeps. IO/admission/resource/depth/numeric
failures remain Failure, unavailable remains Unavailable, and cancellation is neutral.
Legacy or contradictory facts keep conservative raw wording. Compatible complete cached
roots can be reused without traversal; Success is not proof of remeasurement or unchanged contents.
Captured `storageUsage` detail belongs to the exact attempt/generation: collection
stage, primary stopping cause, cycle/walk work counts, shared identities and unresolved
ownership count. Optional `sampling: best-effort-v1` distinguishes current interval
semantics; optional `churnObserved` reports positively observed metadata/shared changes
or vanished descendants, never proof that all mutation was detected. Scheduler calls
current completion estimated coverage and explains mixed-time/link-transition limits,
not a verified equality or lower bound. Missing historical sampling keeps legacy
verification/invalidation interpretation and never fabricates churn. It is never inferred from elapsed seconds or a later
Files snapshot. Missing legacy detail stays explicitly unavailable; malformed detail
is rejected by the typed transport. These storage-only facts do not reclassify
heartbeat, validation, cleanup or any other job. Versioned `refresh` facts distinguish
bootstrap/maintenance and exact-attempt refreshed/reused/removed/pending/deferred
counts, opaque bounded root diagnostics, oldest observation and cache state.
Only valid v1 best-effort bootstrap facts admit up to 10M steps; maintenance caps at
500k and legacy detail retains its prior 2M bound. Cache write/lease degradation is
separate from traversal failure: valid memory/previous disk samples remain usable,
and the owner retries persistence without demanding a rescan. Root IDs expose no
paths, task text, credentials or control authority. Optional `cacheError` distinguishes
binding/lease, serialization, payload/allocation bounds, eviction and filesystem write/sync/
rename/directory-sync stages. Optional root `stage` and `resourceLimit` identify start/walk/
commit/catalog and the bounded resource surface. Absent historical fields mean detail is
unavailable, not no failure. These process-local diagnostics remain independent of
T1595's count-bounded binary v2 persistence: supported high-cardinality samples now
persist/reload without discarding shared/directory facts; incompatible old caches
cold-rebuild. Over-envelope data still reports payload-bound, not scan failure.
A payload-bound or persistent resource-bound fixture can fail repeatedly until pressure
changes; no universal convergence is promised. Root failures retain policy-age retry,
while safe peers continue. Inspect cause/stage before changing scope; do not inflate caps
or erase a valid prior slot. Files and Scheduler reads cannot request scans. See
[Files storage estimates](workspace-browsing.md#files-storage-estimates-t1512).

`shared/schedulerObservations.ts` owns the framework-free observation contract, bounded
fact registry and pure inventory projection; `lib/schedulerObservations.ts` is the guarded
frontend process-memory adapter. Native `scheduler_observations.rs` owns independent native
facts; the Tauri command copies them without IO. This is diagnostic fact storage, not Redux
UI intent, job authority, another scheduler or a persisted history. Each logical job/scope
has one current attempt and latest completion; there are at most 32 retired scopes plus
active instances (native has one live lifetime per job). Session IDs attribute grouped
rows; prompts, tool inputs and raw helper/provider output are never retained. Workspace
retirement and generation/attempt identity reject old A→B→A, replaced and disposed results;
ordering does not depend on wall-clock monotonicity. Fresh process memory has no old results.

Starts are recorded after owner eligibility/backpressure checks. Automatic Git additionally
records only after mutex, preference, generation and resource admission, once for the whole
cleanup/pull sequence; explicit Git activity and minute opportunities are not executions.
Skipped opportunities leave completion evidence unchanged. Running retains the previous
result; inactive retains its prior completion. Latest execution keeps outcome, localized
started time and instance attribution, replacing finished time with **executed in** the
same attempt's elapsed duration. Below a minute, nonzero seconds/milliseconds are compact
(for example, `7s 120ms`, `85ms`, `1s`); zero is `0s`. At a minute or longer, total minutes
and seconds omit milliseconds without rounding (`1m 0s`, `60m 0s`); hours/days never wrap.
Missing/nonfinite timing or clock rollback displays `executed in —`, not a fabricated
zero/success. Duration is stable across refresh/reopen and independent of Current run;
this feature-local pure presentation does not change observations, clocks or ordering.
Admitted cancellation/suppression is neutral,
not success. Collection errors/malformed or missing transport show unavailable, never green.

Classification follows structured owner results:

- Local/remote monitors: execution errors or missing prerequisites fail; an observed failed
  CI verdict alone does not. Local helper's explicit validation error remains a failed
  operation. Remote contention suppression/cancellation is neutral.
- Maintenance: failed sweep/helper or structured failed count fails; cancelled sweeps are
  neutral. Cadence is immediate at open/resume, then hourly after each completed sweep; CI, lifecycle hints, eligibility deadlines and failures do not accelerate cleanup.
- Git: returned skipped/partial cleanup-followup is neutral; errors fail; expected no-op or
  warning results can complete successfully without claiming a commit or healthy remote.
- Frontend reconciliation: caught task-start/successor uncertainty supplies additive boolean
  health facts rather than treating a resolved void thunk as success. Quiet probe deadlines
  and exhaustion/disposal preserve their existing lifetimes. A quiet
  send acknowledgment is not completion; only a matching valid state response completes it.
- Process cleanup: disabled result is neutral; a resolved report containing errors fails.
  Memory requires a verified
  usable snapshot; resolved-but-unavailable sampling is not success. Heartbeat uses the actual
  bounded log append result, not timer firing.

Guarded observations cannot change operation results, timer/backpressure counts, cancellation,
notifications, or authority. Deterministic registry/modal/real session workflow fixtures,
connected toolbar tests and native execution-versus-verdict/Git admission regressions protect
these seams. Existing owner tests remain intact. Development/full bridge `scheduler-smoke`
seeds visibly `[fixture]`-attributed frontend facts for presentation only; production rejects
it. It never invokes a job and is only for disposable smoke, not native execution evidence.

## Scheduled cleanup settings (T1569)

Settings presents four whole-hour expiration fields and saves changed, valid policies
after a short typing pause. A dismissal flushes a valid pending draft; writes are
serialized against the latest acknowledged revision. A reopened form waits for an
outstanding save before editing its snapshot. Errors stop automatic retry and offer
an error-only reload; a new edit is required after recovery. `uiPrefs.cleanup` is the
single native snapshot/request/error projection; only unsaved numeric text is
component-local. Typed services validate native responses, thunks reject late read
acknowledgments and prevent reads/parallel commands from retiring a pending save.
Fresh reads never invent defaults after failure. Native atomic revision-checked
persistence is installation-wide, independent of workspace selection or browser storage.
Opening, reloading and saving only perform configuration IO, never retention start/stop
or a sweep. Each ordinary helper sweep reads one immutable snapshot; changed settings
apply to existing/future closed tasks on subsequent opportunities. Four durations are
independent even when evidence retention is shorter than disposable retention. See
[configuration and containment](task-scratch.md#automatic-terminal-task-retention).

## Artifact Drive backup (T1357)

Settings owns local unsaved destination form text only; `uiPrefs.artifactBackup` is
the single acknowledged native preference/status projection. The preferences-owned
`useArtifactBackupStatus` hook at unconditional EditorArea lifetime subscribes before
its initial passive snapshot read, independently of Settings, Scheduler and body
navigation. Lifetime identity and root/generation/sequence/request guards reject
retired results, including A→B→A and delayed listener registration. Passive reads
never enumerate rclone aliases or schedule work. Settings mount discovers aliases;
Reload backup status reconnects/re-reads without reloading configuration or retrying.
Alias, command, status-read and subscription errors recover only through their own
successful IO; an unrelated snapshot cannot repair a failed subscription.

The compact toolbar **Backup failed / Backup unavailable** signal is error-only:
Off, not configured, loading, running/queued and success/no-files alone are hidden.
A latest failure remains visible during retries and alongside older verified success;
a newer error-free outcome can retire it without claiming a no-files result verified.
Current root/target attribution keeps retired outcomes out of the indicator. Its shared
copyable tooltip discloses safe known attempt/destination/timing/count context and
partial-effect qualifications, not navigation or AI launch. A structured native-auth
rejection alone offers an explicit feature-local recovery guide; error text is never
parsed for authority. The guide's local disclosure/account-intent confirmation is
UI state, while recovery operation/command/status live only in the native snapshot
projected through uiPrefs. Typed thunks bind immutable root/revision/generation and
operation IDs, refuse duplicates/stale requests, and keep the existing status-listener
reconnect action distinct. Native owns private config pins, reconnect/backup exclusion,
finish receipts, token-only save and fresh-process read-only directory verification.
The private Terminal command is deliberate operator participation, not automatic OAuth.
Verified access offers a separate ordinary retry; it never changes the backup outcome
or prior verified success. Cancel/expiry/failure retain partial credential effects
truthfully. See [recovery contract](workspace-artifacts.md#explicit-widget-authentication-recovery-t1504).
Transport exceptions
use bounded generic text, never arbitrary exception payloads. Typed services/thunks
never schedule from a mount or snapshot read. Native `artifact_backup.rs` owns
all automatic/manual admission, cooldown and single flight independently of dialogs.
`artifact_backup_preferences.rs` persists default-Off per-workspace configuration
and target-bound last success. Only dedicated local Drive aliases are exposed.

Controls disclose replacement/no deletion, fixed event/hourly cadence, manual
backup/retry and captured in-flight target. Native storage/transfer errors remain
unavailable/failed, not enabled-and-healthy; Off can stop future automatic admission
while an admitted upload finishes. Explicit configuration reload after repair is
distinct from read-only status refresh. Scheduler's artifact row reads owner-written
cadence/queue and actual execution observations, never transfer authority. Each completed
artifact attempt optionally contains its captured backup run ID/target and the same
native-curated error Settings displays, including known effect counts. It is attached
by the owner under generation/attempt identity, never joined to the latest Settings
snapshot. Legacy attempts explicitly lack detail. Opening/reopening either surface
still only reads/subscribes; it never retries, changes selection or launches AI help.
Settings labels the captured root/target/start separately from previous verified success.
The adapter's additive diagnostic accepts only allowlisted code/stage tokens; native
supplies messages/actions and ignores arbitrary message strings. Unknown/malformed
additions use a conservative unknown fallback, not an invented auth diagnosis. See
[the full storage/backup contract](workspace-artifacts.md#settings-controlled-folder-backup-t1357).

## About workspace-template observation

About mounts a local `WorkspaceDriftIndicator` keyed by the selected Redux workspace
root. Its hook loads only while About is open and on explicit Recheck; closing,
reopening or changing roots invalidates late continuations. Checking clears earlier
results. Not checked, checking, clean, drift and unavailable remain distinct;
unknown/error never means clean. Healthy status stays one compact row; actionable
details expand explicitly and show at most eight owned paths or a bounded error.
There is no global slice, startup scan/banner or Settings duplication.

The typed `check_workspace_template_drift` command checks the requested root against
native selection before/after observation. It reuses embedded scaffold ownership and
normalized-byte comparisons, reads only fixed owned paths (256 KiB each), rejects
symlink components and returns I/O failure as unavailable. Mutable seeds and extras
are not scanned. Prerequisite/setup checks remain unchanged; no Pi/auth probes,
selection, writes, adoption or worker starts are performed. Native disposable fixtures
and `workspaceDrift.test.tsx` protect these boundaries and stale-result isolation.

## Native Web Inspector opt-in

About's `WebInspectorControl` reads authoritative native inspectability and offers
explicit enable/disable for the current process. No Redux/localStorage preference
is added. Duplicate requests are excluded; unmount invalidates UI continuations,
not admitted native effects. Reopening queries native truth. Errors show unknown
state and offer a refresh instead of assuming rollback. Closing About preserves
an explicit opt-in; process exit resets it. Context menus remain unchanged.
Native bridge status and identity-bound disable-only revocation work with About
closed. See the [verified native capture protocol and privacy limits](web-inspector-memory-capture.md).

## Retained outer owners (intentional, not pure by directory)

- `store/slices/uiPrefsSlice.ts` remains the sole shared-consumer Redux owner;
  selectors and lazy storage initialization live alongside it, including memory
  visibility above. Existing preference keys/defaults remain unchanged. The shared codec
  preserves permissive JSON parsing; `lib/pivanStorage.ts` owns browser namespaces,
  migration and failure handling.
- `lib/memoryDiagnosticExport.ts` retains clock-defaulted browser export and
  explicit ownership sampling; pure projections delegate inward. The bridge owns
  its retained DOM sampler and delegates lifecycle counts to the shared projection;
  the unused About-only DOM sampler and lifecycle facade are removed.
- `lib/uiResponsivenessProfiler.ts`, `lib/performanceTrace.ts` and store middleware
  remain shared instrumentation adapters with unchanged globals, storage/clock
  effects, disabled gates, bounds and coalescing.
- `hooks/useDevBridge.ts`, capture helpers and typed About/dev-bridge/state-log
  services remain browser/native adapters. Production opt-in gates are unchanged.
- Shared `ToolRouteIndicator` and the session-interaction tool-guard thunk retain
  their actual readers/ownership.

Exact public feature entrypoints and retained outer imports are checked in
`tooling/frontend-ownership.json`. [App composition](frontend-app-composition.md)
closes shared state/store/hooks, platform services, modal/tooltip leaves and root
DTO routing. Removed feature paths have no compatibility facades.

## Behavioral evidence

- `AboutDialog.test.tsx` connects Settings toggle/remount/reset cancellation to
  ordinary diagnostic copy and dismissal, preserving exact storage keys, unrelated
  preferences and Redux state. Removal regressions cover absent actions/statuses,
  dismissal/reopen, no memory collection, and copy/load failures. Same-store remount
  is not process-restart proof.
- `useDevBridgeMemoryExport.test.tsx` exercises the real bridge hook, store and v2
  sampler with About closed. It samples current review roots after native collection,
  excludes raw text and preserves state; native sampling failures stay explicit.
- Shared memory export/ownership and Inspector suites protect schema/privacy bounds
  and native opt-in truth. Settings, preference/storage, action-log and profiler tests
  retain namespace, permissive defaults and disabled instrumentation coverage.
- `preferencesWorkflows`, `serviceInvokeWrappers` and `aboutService` protect retained
  clipboard, codec and typed native payload/error contracts.
- `frontendFeatureBoundaries` enforces inward capability direction, private workflows
  and UI transport guards. Native memory/singleton/bridge tests retain sampling,
  process-lifetime admission safety and capture-only diagnostics. Production singleton
  admission is independent of the diagnostic bridge opt-in. Ordinary Pi session
  shutdown remains independently owned; memory sampling grants no termination authority.

## Change-impact probe

To add a diagnostic export field, start at
`shared/diagnostics/memoryDiagnosticExport.ts` for schema/redaction/bounds, then the
explicit bridge input and relevant outer sampler. Direct projection tests need
fixture values; the connected bridge test covers sampling order and current store
reads without an About modal. About's ordinary diagnostic summary and Inspector
control remain separate owners, not alternate memory-export paths.
