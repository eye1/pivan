# Rust backend boundaries and capability ownership

## Dependency direction

The Cargo workspace is rooted at `src-tauri/Cargo.toml`. The `pivan` package,
`Pivan` binary, Tauri build script and platform integration are outer infrastructure.
Capability modules live in:

- `crates/pivan-domain`: framework-independent values and lexical policy.
- `crates/pivan-application`: staged use-case decisions; depends only on domain.
- `src/`: native adapters, explicit `transport.rs` command/wire mappings and
  `lib.rs` composition.

Dependencies point inward. Put new decision logic in `pivan-domain` when it
interprets Pivan values or formats, and in `pivan-application` when it decides a
use case from observed facts. Native adapters may sequence effects and map external
wire or protocol formats; they do not interpret Pivan task-file literals.

When a change edits a decision rule in an outer file, move the rule inward in
the same PR if the move is small, moving its tests to the new level per the
[retirement rule](backend-testing.md#retirement-rule). Preserve effect order.
If the move would substantially grow the PR, leave the rule in place and note
it in the PR. Do not refactor rules the change does not touch.

The core uses reviewed pure serde/JSON and chrono parsing dependencies; core
chrono disables default/clock features.
Do not move TypeScript, Python/Bash harness or Pi-owned policy here to fill layers.
Not every operation needs every layer, a trait or duplicate wire models.

<a id="git-sync-capability-contract-t0975"></a>

## Git-sync capability contract

`src/lib.rs` wires sync commands through `run_git_job` to `src/git_ops.rs`.
Startup, turn-done and harness-cleanup entrypoints hold [managed Git mutation
locking](git-workflows.md#managed-git-mutation-locking) and selected-workspace
retention admission before Git observations or mutations.

After fetching `origin/main`, the adapter observes `RepositoryFacts` (optional
branch, ahead, behind). Application `git_sync::evaluate_pull` returns:

| Outcome             | Meaning / next observation                                                          |
| ------------------- | ----------------------------------------------------------------------------------- |
| `UpToDate`          | Behind is zero, **before** branch/ahead checks; no status or local-ahead query.     |
| `StopNonMain`       | Behind on a non-main/detached checkout; adapter reads status and formats a warning. |
| `InspectLocalAhead` | Diverged main; adapter reads status and classifies current Git diffs.               |
| `FastForward`       | Behind main without local-ahead commits; adapter attempts fast-forward/recovery.    |

`evaluate_divergence` permits operational rebase only with no observed unsafe
paths; observation errors propagate first. The classifier uses the **two-tip**
`git diff origin/main..HEAD`, so remote-only authored changes can trigger refusal.
For escaped refusal diagnostics only, native code reads up to six local-ahead
commit IDs/subjects and NUL-delimited paths. Canonical paths supply owners;
unknown, non-task, omitted or unavailable details never waive refusal.

Domain `git_sync::paths` owns lexical eligibility. Pending operational state
includes README, epic INDEX/epic/repos/notes, root task state and locks. Local-ahead
eligibility is narrower: epic notes/repos are unsafe and epic.md requires observed
status-only diff evidence. No path name alone proves that authored content is
safe. Prefix matching is lexical eligibility, not ID/path validation.

Domain `git_sync` decides whether observed epic diff or conflict text changes only
status lines or blank lines. Selected-root authorization, source/worktree exclusion,
missing-path handling, rename parsing, orphan-lock filesystem checks and obtaining
Git diff or conflict-file text are native responsibilities. Decisions are not
serialized or cached as mutation permits. History and cause-first errors are
for diagnosis, not retry authority. See [execution and recovery](#git-synchronization-execution).

<a id="task-metadata-and-workspace-scanning-t0978"></a>

## Task metadata and workspace scanning

`transport::scan_current_workspace` and `refresh_workspace_summary_paths` run on
the blocking pool. `workspace_ops` resolves the selected root, and the native
`workspace_scan` adapter serializes observations against the application
`workspace::SummaryCache`. Selection, scaffold and clone use the same scanner.
Full scans return shared serde summaries; targeted scans return scoped facts or
request a full retry if the path cannot be routed safely.

The application accepts explicit workspace/repository paths and `WorkspaceCatalog`
(including `TaskRead`). Directory enumeration, native filename sorting before
lossy display conversion, path facts, Git user lookup and canonical association
checks are outer effects. Only direct epic/task/repository children are scanned;
workspace-contained repositories are excluded.

Domain `task::identity` interprets strict four-digit selectors and historical
associations. Native code checks each canonical directory before consuming the
next lexical outcome: an earlier missing target wins over a later malformed
mapping. Aliases are evidence, not selectors. Size/symlink/file checks are native.

Domain `task::metadata` owns tolerant text and Kanban interpretation. Schema-v1
known fields are typed and validated; opaque extension maps carry unknown
root/nested JSON through transport without giving it meaning or authority.
Required nullable keys must be present; optional keys may be omitted. See [v1 compatibility](kanban-workflows.md#schema-v1-additive-compatibility-t1281)
for lossless writer, legacy deadline and matching-participant/rollback constraints.
Application `workspace::metadata` owns reads and their lazy precedence:

- First status line wins. Task progress is a read-only projection of status plus eligible Phases checkbox leaves in domain `task::progress`; legacy Progress metadata is ignored. Done/Cancelled percentages override without changing raw counts. Item-only `[-]` cancellation, nesting, fenced examples and integer rounding share fixtures with TypeScript/Python. Readable empty files derive 0%; missing/unreadable files retain absent summary values.
- Explicit creation markers precede (and avoid reading) plan stub evidence;
  absent/unreadable markerless files remain finalized.
- Missing/unreadable Kanban is absent; malformed/schema-invalid readable Kanban
  yields empty metadata and a diagnostic on the task summary. Checklist PR
  fallback reads only when no repository already has a PR. The summary carries
  read diagnostics separately from the persisted `warnings` array. Legacy deadline
  is inert/omitted.
- Completion requires successful Done status; latest valid Done transition wins
  by RFC3339 instant without reading trace. Otherwise only affirmative dated
  finalizer-result evidence is accepted, never arbitrary activity headings. See
  [bounded historical compatibility](execution-time-evidence.md#completion-evidence-t1449).
- Read-only `terminalAt` age evidence applies only to lifecycle Done/Cancelled:
  latest valid Done/Cancelled transition by instant wins, otherwise latest canonical
  trace heading (also for metadata-free tasks). It never uses creation/start dates,
  worker state or mtimes and never changes successful-only `completedAt` metrics.
  Completion and board age use independent rules with one shared optional trace
  read. Nonterminal tasks bypass age filtering; undated terminal tasks appear in Show all.
- `frictionEntryCount` counts the same headings as Cockpit, ignoring fenced examples. The native catalog reads only physical regular UTF-8 files within the Cockpit preview size limit. An unavailable file yields null; a readable file without entries yields zero.
- Missing epic/repository directories are empty; catalog/enumeration and invalid
  task/association errors propagate, not partial success. Git user lookup failure
  is a summary value; optional file failures use their field defaults.

The selected root owns an in-memory cache of parsed task summaries. Each rebuild
uses the same task assembly as an uncached scan and shares repeated text reads
within that task. Full refreshes list the current epic/task directories but do not
read or stat clean cached tasks. Startup, workspace selection and the hourly
safety sweep compare presence, size and nanosecond mtime of the seven summary
files; only changed, dirty or uncached tasks are rebuilt. A failed file read keeps
its normal fallback value for that response, without caching the failure.

Native watcher notices and successful task-file mutations dirty the affected task
before a later scan can reuse it. Callers acting on a task after a CLI or native
operation can supply its exact path via `freshTaskPaths`; no watcher round trip is
required. Targeted requests read one task, one epic's own metadata, changed
folder topology, or the affected root data. Neither summaries nor file signatures
are atomic snapshots or authorization evidence. Scanning does not publish task
state, change selection or authorize actions.

Read-only `briefSources` contains complete cleaned checklist Goal/Notes and plan
Goal/Approach text. The frontend selects from the 220-character/first-paragraph
excerpts once and uses the matching full candidate only in Details. If absent,
Details uses the excerpt. Neither field is written to task files.

<a id="workspace-lifecycle-and-bounded-files-t0979"></a>

## Workspace lifecycle and bounded files

`lib.rs` wires `workspace_ops` / `prompt_template_ops` to application
`workspace::{lifecycle, files}` and native adapters or the compiled prompt
inventory. Domain owns shared wire values and lexical rules. Selection uses the
workspace scanner above.

- `Selection` exposes runtime, persisted and optional environment roots plus
  validation, persistence, scanning and publication. Runtime wins, then validated
  persisted selection (hydrated into runtime), then debug/test-only environment.
  Production never discovers an implicit workspace. Select validates, persists,
  scans, then publishes runtime; scan failure leaves the new durable selection
  but does not publish runtime. Clear deletes durable state before clearing runtime.
- `Setup` and `SetupFacts` expose fresh plans, clone execution, scaffold resources
  and local Git initialization. Confirmation precedes any work; plans are re-read
  on execution. Clone incompatibility is a successful unselected result, not an
  execution error. Failure leaves already-created artifacts in place. Native
  code owns the manifest, exact bytes, exclusive creation and Git arguments.
- `FileRead` / `FileMutation` are bounded editor capabilities, not a universal
  filesystem repository. Each call gets the currently selected root. The native
  adapter canonicalizes existing or allow-missing paths, including existing
  ancestors; preview may use app worktrees and the configured canonical
  repositories root (including `PIVAN_REPOSITORIES_ROOT` overrides). Default-open
  may also use canonical repositories, while writes and directory browsing remain
  workspace-only. Preview roots and targets are resolved afresh; component containment
  rejects sibling-prefix, traversal and symlink escapes. Regular-file, text and
  asset limits apply. The native admission lease
  spans each mutation; invalidation precedes stale-content comparison immediately
  before write. Explicit outside-preview handoff is a separate native capability: it
  checks selected workspace, route-specific roots and an existing regular target before
  passing a single path argument to the OS default opener. It grants no file read or
  mutation authority; uncertain classification does not launch. Enforce limits
  and refuse root deletion before effects; creation is exclusive. Canonical
  paths are observations, not reusable permits.
- `transport/workspace_entries.rs` delegates entry creation, deletion and drag-in
  imports to `workspace_ops/entries.rs`. The drop application separately admits
  canonical scratch/artifacts targets; it is not an extension of editor write
  admission. Native publication never overwrites an entry by rename, and the
  Replace path uses the macOS Trash without a deletion fallback. See [the drop
  workflow](workspace-browsing.md#drop-in-files-and-folders).
- `SearchCatalog` retains native entry ordering, lazy metadata and PathBuf values
  until display. Application owns depth-first traversal, exclusions, trimmed query,
  1–500 result cap and final sorting. Root read errors fail; child errors log and
  retain partial results. The synchronous backend has no cancellation token;
  `useFileSearch` rejects stale or cancelled results by generation.
- Fixed GUI prompt resolution uses the pure domain ID/asset policy with compiled text from
  `src-tauri/harness-prompts/` through the native asset adapter. `include_str!` and const assertions reject missing,
  non-UTF-8, empty or oversized (256 KiB) assets at build time. Application validates
  allowlisted IDs before its compiled-content-only port. The native
  `read_bundled_prompt_template` command returns the `harness-prompts/` asset identity
  and a `pivan-bundled://` logical URI. No selected-root lookup, filesystem fallback,
  workspace override or legacy-file mutation occurs in either dev or packaged apps.

`workspace_selection_diagnostics.rs` owns native read outcomes, OS errors,
bounded process-local snapshots and legacy restoration. Reads and refusals
preserve unknown `workspace.json` fields; successful selection replaces the file
with `workspaceRoot` rather than merging unknown fields. Tauri composes maintenance
cancellation and [watcher replacement](#source-browsing-and-watch-routing).

<a id="epic-local-guidance-discovery-t1008"></a>

## Epic-local guidance discovery

`epic_task_template_ops.rs` owns bounded native enumeration, current selected-root
comparison, canonical containment, non-symlink file checks and capped UTF-8 reads.
`../crates/pivan-domain/src/workspace/task_templates.rs` owns literal metadata
parsing, limits and the serialized catalog values. The async Tauri command is
thin; it delegates blocking discovery without changing workspace or task state.
The read-only adapter calls the pure parser directly. Epic-local guidance is
separate from compiled GUI prompts. Native temporary
filesystem tests and pure parser tests supplement frontend snapshot/race tests;
see [authoring and diagnostics](epic-task-templates.md) for the supported format.

<a id="source-browsing-and-watch-routing-t0980"></a>

## Source browsing and watch routing

`lib.rs::source_browser` runs off-thread and delegates
through `source_browser_ops::NativeSource` to application `source_browser::execute`.
Shared request/checkout serde values and lexical containment rules live in domain.
Configured repository/worktree roots are supplied by native composition, never by
a request. `SourceAccess` provides fresh canonical paths, kind/size observations,
shallow native-sorted directories, file content/mutations and default-app launch.

Application admission checks ordinary absolute paths, canonical configured roots,
one primary or two worktree path levels, non-aliased Git checkout identity, then
target containment/root/alias rules before effects. A previous catalog entry is
not permission: every operation revalidates. Root canonicalization failures are
skipped during admission but propagate during catalog discovery. Target errors
are prefixed. Reads are capped at 2 MiB, writes are bounded, and creates are
exclusive. Path checks are not atomic against concurrent replacement; partial
filesystem effects can survive failure. Source operations do not control watchers,
selected-workspace state or native sync.

`file_watcher.rs` owns configured topology/gitdir resolution, typed transient
interest admission, replacement and Tauri delivery. `file_watcher/scoped.rs` owns
explicit path planning, a bounded 100 ms native window, topology reconciliation
and batched native registration (macOS vnode/kqueue; portable notify otherwise). Domain `watching::WatchScope`
owns lexical acceptance (selected workspace, shallow external catalog listings,
narrow Git metadata, no legacy repos or noisy paths). Application `watching::route`
rejects before invoking the stat closure and maps observed file/directory/missing/
unavailable state to event kinds. Unavailable emits nothing. Native delivery
emits `{path, kind}` and logs failures; classification itself has no effects.

Typed shallow physical `scratch.noindex` interests default to empty. Parent-first admission refuses aliases,
non-directories and foreign/traversal paths; missing targets contribute only surviving
lexical ancestor inodes for recreation. `collect_plan` shares exact directory/ancestor
descriptors with open files without traversing directory contents. Scratch-only
topology reconciliation never invokes recursive Workspace/Git discovery. Typed
partial directory refusals are distinct from observer failure. Directory changes
use old/current inode plans, not a stat through an alias; recursive exclusions,
descriptor budgets and receipt checks apply.
Portable child-path topology hints normalize to already planned shallow parent
inodes; raw unadmitted scratch children are not statted or delivered. Portable
classification uses the admitted directory set rather than following a raw hint.
`read_workspace_directory` offers `physicalOnly` for fresh listing admission,
separate from explicit preview. Neither check is atomic against concurrent replacement.

The native watch plan excludes retained `artifacts/` descendants and has no
backup-only subscription.

Subscription discovery stays outer, separate from delivered-event admission.
Domain also supplies pure positive Workspace/Git-container plan admission; native
materializes only symlink-free explicit paths. Logical recursive discovery is not
a native recursive subscription. macOS directory interest is inode-only, excluding
scratch, generated/source descendants and Git objects rather than discarding them
after FSEvents delivery. External Git metadata discovery is live-consumer-driven;
shallow catalog inode interest remains independent of manual Sources.
`FileWatcherState` retains its mutex, same-root active reuse, drop-before-start root
replacement and empty state after replacement setup failure. Interest updates
reconcile deltas on the same owner, preserving Workspace descriptors. Dynamic
failure retires observation and reports a workspace-bound diagnostic; re-selection
recovers the last requested scope. Stop invalidates publication before joining the
owner. A directory/file disappearing during dynamic registration is reconciled
through retained parent interest; unexpected/partial failures are not silent
success. Check every batch receipt. Lifetime diagnostics report vnode descriptor use,
not the cause of an OS incident.
Before initial registration and dynamic growth, macOS admits a descriptor budget
for the full plan plus reserved headroom. Finder commonly inherits a soft limit of
256; Pivan raises only its own insufficient soft `RLIMIT_NOFILE` within the hard
and read-only kernel ceilings. Adequate soft limits are never lowered, and no
system-wide limits are changed. Where those ceilings permit it, close-on-exec vnode
descriptors stay above Darwin's `OPEN_MAX` spawn-file-action boundary so ordinary
child stdio retains low descriptor numbers. Smaller ceilings retain low-range
allocation only when the full budget fits; impossible capacity fails explicitly
before partial registration. There is no broad-observer fallback. See the [event/control contract](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh).

<a id="read-only-storage-observation-t1512"></a>

## Read-only storage observation

`storage_usage.rs` owns selected-workspace serial scheduling, cancellation,
monotonic cooldown, generation rejection and bounded in-memory snapshots. Read-only
means **read-only toward measured content**: the observer may write its owned derived
cache, not mutate measured roots.
`storage_usage/scan.rs` owns metadata-only allocated-block traversal, no-follow
physical containment, mount rejection, disjoint category attribution and physical
hard-link deduplication. Its `scan/incremental.rs` helper retains bounded fair DFS
streams and shared/directory identities on the worker. Cohesive `incremental/roots`
helpers own shallow catalog/remainder discovery, transactional shared accounting,
canonical lifecycle hints and bounded two-slot persistence. Physical bindings,
checksum/generation and schema/semantics isolate cache scopes. Hydration requires
fresh admission; write or lease failure preserves valid memory and prior disk data.
Optional bounded `cacheError` stage/cause codes distinguish binding, lease contention,
serialization/payload/allocation, eviction and filesystem stages without raw paths or OS logs.
Root diagnostics can report process-local failure stage/resource limits; hydrated
errors may carry only the cause. The count-derived binary format uses one payload
at a time, cumulative preallocation bounds and cancellable scalar/vector work.
One finite per-root walk publishes
best-effort interval samples despite ordinary descendant churn, without equal-sweep
gating; root/parent-child physical identity, no-follow and device guards still reject
unsafe coverage. Known shared identities use their first allocation sample and
canonical attribution; link transitions before an identity enters the bounded ledger
produce mixed-time uncertainty, not atomic accounting. Generation changes,
clear and shutdown discard live frontiers even while the owner is waiting. Completed
root samples survive only through the compatible bounded derived cache. Monotonic
root/catalog/retry deadlines are process-local; persisted wall intervals/closure
episodes rebase conservatively, with clock uncertainty exposed. Passive
snapshots never contain the frontier or ledger. It consumes source-browser domain checkout-depth policy,
not browser mutation/watch ports. Configured roots come from native composition;
the frontend cannot supply paths or request a scan. `transport::get_storage_usage`
only copies facts. Native start/clear/exit manage the worker independently of other jobs.

Each scratch sample's persisted root mutable stamp is also compared with fresh
catalog admission. A completed pre-change sample stays dirty; old-slot recovery
compares the sample stamp, not just the physical identity or latest descriptor.

A sample-bound fixed-size immediate-entry fingerprint covers the four
non-scratch recursive categories; one bounded resumable shallow observer collects
it. The v3 cache persists it; incompatible v1/v2 data rebuilds cold. Failed
replacement preserves the newest prior-format namespace within the slot cap;
other superseded scopes are eligible for bounded eviction. Shared/directory
accounting replaces transactionally. Invalidation during a walk keeps the sample
dirty after commit. Each root refreshes at most once per opportunity. A retained
source sample without physical `.git` denotes unsafe coverage until disappearance
or fresh admission, never fresh zero.

Deletion ports pass the admitted checkout/workspace root to native
`workspace_ops/storage_change.rs`, not to the scanner. The [deletion coordination
contract](workspace-browsing.md#files-storage-estimates-t1512) owns pre-effect
notifications, refusal bounds and their relationship to sampling.

Scratch display recognizes only opened physical `scratch.noindex/Edddd/Tdddd/disposable`
directories within the admitted scratch traversal, independently of registrations,
recovery holds or deletion eligibility. Other scratches is the complement;
shared blocks prefer Disposable over Other after earlier non-scratch categories.
The Python [proof operation](app-operations.md#storage-proof-observation-t1512)
is deletion-proof evidence, not display membership. See [sample and UI
contracts](workspace-browsing.md#files-storage-estimates-t1512).

<a id="read-only-git-inspection-t0981"></a>

## Read-only Git inspection

`lib.rs` wires `git_ops` / `git_image` to application `git_inspection`. Domain
owns camelCase serde results with null fields and a tagged image union, porcelain
parsing, labels, URL normalization and binary text rejection. The core has no
shell-runner port.

- `GitCatalog` supplies canonical candidate identities and the bounded native
  scan. `NativeCatalog` takes explicit configured repository/worktree roots.
  Discovery reads `.git` entries without running Git: the workspace's nearest
  ancestor with a valid entry, and a `.git` entry directly in each clone or
  worktree folder. A valid entry is a `.git` directory, or a `gitdir:` file whose
  target exists, with a well-formed `HEAD`, `objects/` and `refs/` (through
  `commondir` for linked worktrees), owned by the current user. Stale or malformed
  entries are skipped; canonical identities deduplicate uncached candidates.
  Legacy worktrees are discoverable; legacy workspace-contained clones are not.
  The eight-thread Rayon
  pool calls `inspect_candidate` for each root, and its queries run the selected
  Git directly and unrecorded ([native coverage](pivan-harness-cli.md#native-coverage-and-current-index-lock-observations-t1407)).
  Application reads branch, upstream and divergence from one
  `status --porcelain=v1 --branch --untracked-files=all` header (domain
  `parse_branch_header`); an unborn or unparseable header falls back to the
  separate branch, upstream and `rev-list` queries. It also owns result assembly,
  changed-only filtering and final case-insensitive basename sorting. Changed-only
  inventories suppress unreadable roots; complete inventories report a root-specific
  error. Clean divergence is reported only for control roots.
- `GitPaths` admits each request before root/content reads. `GitDiffRead` exposes
  HEAD bytes, current file observations and origin/branch, not arbitrary commands.
  Missing HEAD or unsuccessful `git show` is `None`; spawn failure is an error.
  Working reads require a repository and a size-checked regular file and reject
  NUL/non-UTF-8 content. HEAD text has no size bound.
- `GitImageRead` distinguishes missing working files from present unreadable
  files. Only missing files fall back to HEAD. Native raster decoding, MIME/base64,
  8 MiB bounded reads, 8192-side/16M-pixel/64 MiB decode bounds and immutable blob
  identity/child kill-and-wait stay in `git_image`. No arbitrary file URL escapes
  the adapter. Results identify their source and report partial failures.
- Native code resolves configured roots, canonical paths and existing ancestors
  anew for each request. Inspection grants no sync or mutation authority. Status
  may refresh incidental Git metadata, but not refs, index entries or authored bytes.

<a id="git-synchronization-execution-t0982"></a>

## Git synchronization execution

The outer Git-local `src/git_background.rs` is the selected-workspace owner:
one condition-variable worker, bounded hint/deadline state, and read-only
`get_workspace_git_background` / `workspace-git-background` snapshots. Native
workspace startup/selection/clear/reset and preference get/set reconcile the owner;
renderer subscription lifecycle never starts or stops Git. The development opt-in
matches Vite's explicit flag. Cleanup and pull hold the Git mutex/resource lease
and recheck generation/root/preference after waiting. Admitted cleanup may finish
after Off; obsolete pull and publication are denied. Explicit cleanup/turn-done
requests share native attempt/running facts without a cooldown. Native lifecycle
and local-bare-remote tests in `git_ops.rs` cover scheduling independently of UI.

`lib.rs` wires native `git_ops` admission to application `git_sync::{execution,
manual}` and `git_ops/sync.rs::NativeSync`. Native sync holds the Git owner,
[mutation flock](git-workflows.md#managed-git-mutation-locking) and selected-root
resource lease across the **entire** synchronous use case, revalidating
root/preference/generation after waiting. Manual commits release admission after
mutation, before pinned response reads. Managed exclusion grants no permission
and does not replace interference guards for unmanaged Git.

- `WorkspacePaths` resolves the Git root, maps pending paths and filters orphan
  task locks against actual root checklists. `GitMutation` provides fresh Git
  observations and fixed mutations, not arbitrary Git argv. `SummaryWorkspace`
  provides actual checklist discovery, status-only conflict evidence, marker
  validation and the versioned `summaries.regenerate` app operation. `SyncEffects`
  is only a static bound for these related roles, not a service locator or an
  authorization token. A root/fact returned earlier does not waive a later check.
- Application owns pull/no-op/refusal precedence, operational path selection,
  main alignment, three push attempts, best-effort fetch/abort, twenty rebase
  continuation iterations, generated-only classification, regeneration and
  stage ordering. It consumes the distinct pending/local-ahead policy described above.
  Native Git builds arguments, reads diff/conflict text and converts process errors.
- Mixed authored/generated conflicts refuse **before** checkout, regeneration
  or staging. Generated recovery restores upstream inputs before resolving
  checklist targets; a missing checklist can leave a partial restore. After
  regeneration, only existing generated targets pass the marker guard before
  staging. Rebase repair aborts best-effort on refusal or failure, preserving the
  original error.
- Main operational alignment re-reads requested status after fetch/alignment.
  Manual selected commits use path-limited commit argv and preserve unrelated
  staged entries. Native operational commits stage eligible paths, not dirty
  authored files, but commit the **whole index**. Manual all commits stage every
  admitted repository change.
- The string replies distinguish warnings, no-ops and errors. A warning/refusal
  returned successfully is not a successful mutation. Later failure does not roll
  back partial fetch/index/restore/commit effects.

<a id="consumer-bounds-without-new-ports-t1021"></a>

### Consumer bounds without new ports

Effect-taking functions in `application/git_sync/execution.rs` declare only the
`SyncEffects` roles they use: `GitMutation`, `SummaryWorkspace` and/or `WorkspacePaths`.
Their signatures are the exact per-function requirement; outer orchestration functions
take all roles. `NativeSync` implements every role. Summary-only test implementations
exercise classification, target building and regeneration without Git or path effects.

These bounds are **not read-only security capabilities**: `SummaryWorkspace` includes a
regeneration effect and `GitMutation` includes observations. Narrower bounds
express usage, not authorization or atomicity. Further segregation needs consumer evidence.

For a target-discovery error, start at `build_generated_sync_targets`; native checklist
discovery needs connected fixtures. For unsafe-ahead refusal, read
`classify_local_ahead_commits`, domain path policy and native two-tip diff behavior.
Real-Git stories in `git_ops.rs` and core ordered-effect tests cover refusal, retry,
partial effects and leases.

<a id="runtime-readiness-and-operational-adapters-t0983"></a>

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

<a id="persisted-pi-history-settings-attachments-and-diffs-t0984"></a>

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

<a id="live-pi-lifecycle-t0985"></a>

## Live Pi lifecycle

`lib.rs` wires start/send/abort/close through `pi_rpc_ops.rs` adapters to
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
- **Resources:** idle retains admission. Close removes the handle, invalidates
  channels, signals the child and removes numeric cockpit registration. Drop
  removes shell context, the managed-Python shim and session-owned image copies,
  not retained task destinations. Ordinary prompt batches survive composer cleanup,
  later turns and uncertain writes. Identity change drops ordinary and guided
  sources before transport; exact guided initial references reuse their staged
  manifest. Process-group receipts outlive handles for retention safety. Native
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

<a id="provider-authentication-t0986"></a>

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

<a id="task-publication-start-and-continuation-authority-t0987"></a>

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
  [launch consent](integration-event-sources.md#opt-in-verified-implementation-handoff)
  lives in an app-owned store outside the creator's channel. The channel mutex spans
  verification and outcome persistence. Finishing planner v1 is not confirmation
  that a session started.
- **Operator start:** native message registration, live-reference capacity,
  invalidation, request reads and duplicate-attempt ownership stay in `Channel`.
  Application validates native message membership and fresh directory identity,
  applies the explicit start/approve/revoke intent and sequences launch/finish.
  `StartAttempt` is neither Clone nor serializable. The channel mutex spans request
  revalidation, dispatcher identity, helper readiness, in-memory commitment, fsynced
  outcome and spawn. Persistence failure retains in-memory launching state; spawn
  failure retains uncertain state and durable launching evidence. Only confirmed
  target session linkage finishes as started.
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
  access/Tauri dispatch is native; the core cannot navigate. The session preference
  adapter is described
  under [Live Pi lifecycle](#live-pi-lifecycle), not task-start permission policy.

<a id="ci-monitoring-local-history-and-retention-t0988"></a>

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
  sweep collaborators: first sweep immediately at open/resume, then one hour after each
  completion, never accelerated by CI, lifecycle events, deadlines or failures. Clock
  rollback waits a full interval, missed opportunities never stack, waits are capped at
  60 seconds, and pure `SystemTime`/`Duration` values are allowed while clock reads stay
  forbidden in the core. `task_cleanup_preferences` owns validated atomic configuration
  get/save. `RetentionSweep` keeps parent-stream cancellation and the 1,800-second
  native deadline. The Python helper owns eligibility, deletion and origin refs. The retention policy itself (periods,
  `Closed at` eligibility, safety checks, origin refs, budgets, journals, diagnostics) is
  owned by [task scratch retention](task-scratch.md#automatic-terminal-task-retention) and
  [scheduled compatibility](task-scratch.md#device-independent-scheduled-ownership-t1475).

<a id="native-diagnostics-and-platform-services-t0989"></a>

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
  See [scope, budgets and UI semantics](preferences-diagnostics.md#separate-pitools-footprint-t1525).
- **Chart retention:** `memory_history.rs` is the bounded native-process-memory
  helper for completed verified primary samples and authoritative
  main-document reload facts. It retains numeric totals and same-sample Backend and
  Frontend components, times and safe identities, not process payloads. Component
  sums must match the safe total; there is no collector, disk IO or user-content ownership.
  Snapshot responses carry a revision-bound chart cut; full
  native restart clears it. See [caps and projection rules](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347).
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

<a id="final-composition-and-local-reasoning-t0990"></a>

## Final composition and local reasoning

`lib.rs` owns modules, managed-state registration, plugins, the invoke registry,
window/menu/dock setup and selected-workspace runtime wiring. In production,
`main.rs` calls `run` only after [process-lifetime singleton admission](git-workflows.md#production-singleton-admission-t1471);
development omits that guard. Release and dev-isolation process smoke are required.
`transport.rs` owns Tauri signatures, off-thread delegation, wire responses and
explicit cross-capability wiring. About's build/environment/runtime diagnostics
are native facts.
`test_support.rs` is reachable only through explicit `cfg(test)` registration;
no inner API exports process/environment fixtures.

Import shared values from their domain owner, not native re-export facades.
Native effects such as selected-root lookup, canonical paths, Git diffs, session
channels and scheduling follow the capability-pair rules, including `workspace_ops`.
Spawn rechecks the live claim through the native seam below, not through command
transport.

`src-tauri/command-contract.json` pins Tauri command and argument names and
registration order by strict equality. The snapshot command uses its default
when the optional picker argument is omitted. `remote_ci_repair_task` takes
optional `run_locator` and `epic_path`; old task-bound inputs cannot authorize
protected-run effects. Connected native tests cover serialization and failure.

For Git-sync refusal, follow registration → `transport::sync_workspace_on_pi_start`
→ `git_ops` admission → `git_sync::execution` and domain paths. Core tests explain
policy; native and real-Git tests explain the two-tip observation, exact diagnostics
and partial effects. Read the relevant adapter for OS errors, lock ownership or
external helper policy.

<a id="native-pitask-start-seam-t1020"></a>

## Native Pi/task-start seam

The native registry/start-authority graph is acyclic at the protected seam:

```text
transport::StartAuthority → task_start::StartClaim
transport → pi_rpc_ops::{PiRpcStartRequest, LaunchOriginInput, RpcGlobalState}
task_start_ops → RpcGlobalState::{start_channel, start_channels, creator_channel, creator_channels}
pi_rpc_ops → task_start::{StartClaim, Channel} → application::task_authority::start
pi_rpc_ops::delegation → task_start::Channel::{renew_delegation, link_successor}
```

Creator delegation renewal lives in `pi_live/delegation.rs`. Each handle
records the identity commands it has written. The stdout loop correlates Pi's
success response for the newest one. Renewal then provisions a delegation-only
channel outside the registry lock and installs it only while that generation and
that channel are still current. Revoked origins stay in the handle, bounded to 16,
for exact-request observation.

`StartAuthority` is the outer command envelope; `StartClaim` belongs to native
start authority. Native startup resolves `LaunchOriginInput` once
to `LaunchOrigin`, rejecting incompatible origins before acquiring ownership or
admitting the worker. Resolution selects a launch path, not permission. The single
native registry clones channel observations and releases its mutex before callers
acquire channel locks or perform blocking work.

Native launch holds admission across channel-mutex claim revalidation, durable
commitment and spawn. A claim takes precedence over a successor; failure never
falls through. The spawn closure records the process group and kills/waits on
recording failure. A cloned channel is not cached consent: recheck invalidation,
immutable request, fresh target identity, dispatcher identity and readiness.

To answer “which lock protects startup commitment?”, follow the registry method and
`Channel::launch`, without opening a Tauri command module. Pending enumeration uses
the same observation boundary.

`pi_live/start_tests.rs` characterizes real pending/claim commands, wire parity,
registry/channel lock scope, claim precedence, refusal with protected bytes, poisoned
locks, and owned-child cleanup after process-record failure. Exact ops edges and negative
fixtures reject returning command-transport dependencies and a reverse dependency
from native task-start authority into the registry. [Capability reference enforcement](#capability-reference-enforcement)
resolves non-ops names and import/re-export routes as well.

<a id="capability-reference-enforcement-t1022"></a>

## Capability reference enforcement

Read this ownership/pair core for graph changes. Parser/resolution work also reads
[supported syntax and limits](#supported-source-syntax-and-deliberate-limits);
inventory/edge edits read [maintenance and regression evidence](#maintaining-edges-and-regression-evidence).
A new source construct needs both; a declared edge is not an exception to syntax,
purity, Cargo or the independent ops-token ratchet.

`CapabilityGraph` in `scripts/check-rust-backend-guardrails.py` starts at the native
library/binary and both core crate roots. Actual external/inline `mod` declarations,
including literal `#[path = "..."]`, determine module identity. The checked inventory
is the **single capability/layer authority**; filenames and `*_ops` suffixes do not
infer ownership. Ownership is declared per top-level module unit; nested files and
inline modules inherit their unit's owner. Test-like names never confer an
exemption; a production module in a `test`-layer unit is rejected.

Each resolved reference is attributed to a pair of owner ids (`layer:capability`):
the source file's owner and the target file's owner. A file's owner id uses its
crate's layer, so a capability's application and domain modules are distinct owners.
References between modules of the same owner are never recorded. For every other
pair the rule is:

- **Inward pairs need no entry:** any `outer` module referencing a `domain` or
  `application` module, and `application:X → domain:X` for the same capability
  name (compared exactly; `-` and `_` are not normalised). This is the dependency
  direction the architecture wants, and the core is independently proven
  effect-free by the purity and Cargo checks below.
- **Native support is an implicit leaf:** any `outer` capability may reference
  `outer:native-support` (`app_paths.rs`, `atomic_file.rs`, `writer_lock.rs`) without an entry.
  Native support may not reference another outer capability, even if declared.
- **Core → outer is always rejected:** a `domain` or `application` module
  referencing an `outer` module fails even if the pair is declared.
- **Every other pair needs a reviewed entry:** other `outer → outer` pairs and core
  references across capabilities are listed in `capabilityEdges[source][target]`
  with one nonblank reason for the whole pair. Composition imports, calls and
  registration arguments are ordinary pairs, not a blanket composition exception.

Once a pair is declared, further references between the two owners need no new
entry. A declared pair that no reference uses any more is stale and fails; so does
a declared pair that is implicit, core → outer or native-support → another outer
owner, one naming an unknown owner id, and a blank reason. Moving a unit to another capability therefore makes its old
pairs stale and its new pairs undeclared. Duplicate JSON keys also fail.

Native adapters consume application contracts/domain values, composition wires
named owners, and shared native effects keep their documented reasons.
The graph checks outer pairs, not global acyclicity.

Because a pair admits every module of the two capabilities, protected seams are
kept by structure: modules that must stay unreachable are their own capability.

- `task_start_ops` is `task-start-commands`. `pi_rpc_ops → task_start` (Pi
  startup into native start authority) is permitted, but `pi_rpc_ops → task_start_ops`
  is not, and native start authority (`task-authority`) never
  references `pi-live` or `task-start-commands`.
- `task_resource_fence` is `resource-admission`: `git`, `readiness` and
  `workspace` hold the admission fence (as does `pi-live`) without gaining access
  to task-start, task-created or successor modules, and the fence references no
  outer capability except the shared native-support leaf.
- `dev_bridge` is `dev-bridge`: only `composition` references it, and its only
  outward pair carries the two inspection status/revoke routes into `native-platform`
  (see [Native diagnostics](#native-diagnostics-and-platform-services-t0989)).

Only `composition` may reference `task-start-commands` or `dev-bridge`. A
facade re-export retains the ultimate target provenance, so it cannot hide a
reference to these modules. Real-inventory tests reject each of these seams.

## Supported source syntax and deliberate limits

- The tokenizer handles nested block/line comments, escaped and raw strings,
  character/byte literals, lifetimes and raw identifiers. Literal contents cannot
  fabricate references. Source fixtures are parsed, never executed.
- Imports support nested groups, `self`, `as`, module/crate aliases and explicit
  symbol re-exports. Qualified references support `crate::`, `self::`, repeated
  `super::`, canonical workspace crate names and imported aliases. Re-export chains
  retain intermediary and final owner edges; cycles fail with a diagnostic. Module
  identity, not symbol basename, disambiguates files. Diagnostics name the source
  file, reference, target file and both owner ids.
- All platform/feature production cfg branches are unioned. An item is excluded only
  when its cfg is provably false with `test=false`, treating other predicates as
  unknown; `all(test, unix)` is excluded but `any(test, unix)` is not. This covers
  inline/external test modules and test-only functions. Inventory and the independent
  core purity checks still cover test sources. Build glue remains inventoried and
  separately checked, outside the runtime reference graph. Unreachable files do not
  acquire production semantics merely by appearing in the inventory.
- Block-local imports are conservatively unioned in their enclosing module;
  conflicting alias meanings fail rather than attempting Rust lexical/type inference.
  Duplicate/conditional module identities, conditional path attributes, ambiguous or
  missing module files, unresolved local items, source escape/symlinks, macro
  definitions, `extern crate` aliases and renamed core Cargo dependencies fail.
- Local **module** globs are rejected. Resolved item/enum-variant imports and the
  `rayon::prelude::*` endpoint are supported; unknown external globs fail.
  Ordinary macro arguments and visible derive/attribute paths are scanned, but
  macro/procedural expansion is not analyzed. The exact scaffold-data
  `include!(concat!(env!("OUT_DIR"), "/workspace_scaffold_manifest.rs"))` in
  `workspace_ops.rs` is the sole reviewed generated-source exception. Other
  `include!` forms fail; `include_str!`/`include_bytes!` are opaque data, not Rust.
- This is a source-reference architecture ratchet, **not** a Rust compiler, call
  graph, security sandbox or transitive effect proof. Type inference, method dispatch,
  arbitrary function/type forwarding and external crate semantics are not modeled.
  New syntax outside this contract requires explicit coverage/review, not an
  automatic allowlist refresh. Cargo/compiler/core rules remain independent gates.

## Maintaining edges and regression evidence

Adding a file inside an existing unit, an inward reference, or another reference
between two owners whose pair is already declared needs no inventory edit. When
adding a top-level module, register its unit under a capability, layer and role.
When the checker reports an undeclared pair, inspect its diagnostic and the target
implementation, then add the pair with one reason that covers the dependency
between the two capabilities. Do not generate permissions simply to silence
failures. When a reference must not exist although its capabilities may otherwise
depend on each other, give the module its own capability rather than relying on
review. Ownership changes, unit moves and re-export changes require reviewing both
the source and resolved target.
`nativeOpsEdges` independently checks suffix tokens, including same-capability
ops references. It is not an ownership map; replacing it requires separate coverage.

The capability-reference graph covers non-ops authority/command modules that the
independent ops-token ratchet does not cover. Fixtures demonstrate rejection for direct,
grouped/renamed/qualified, nested and multi-hop re-export routes, while allowing
same-owner helpers, inward references, repeated references on a declared pair and
the native claim seam. They also protect cfg unions, comments/literals, basename
collisions, unknown owners, stale/unjustified/implicit pairs, declared core → outer
pairs, owner drift and unsupported constructs. Local fast/final Rust and hosted
Rust guardrails run the suite, including real-inventory protected seams and
Cargo/core/composition fixtures.

## Enforcement and validation

`cargo test --manifest-path src-tauri/Cargo.toml -p pivan-domain -p pivan-application`
runs just the core. `cargo tree` for those packages contains application → domain
and the reviewed serialization/parsing closure, without Tauri/native effects.
Local/hosted fmt, [Clippy](rust-lint.md), build, test, udeps and nightly coverage
explicitly select all workspace members. Tauri packages the outer app.

`scripts/check-rust-backend-guardrails.py` recursively checks Rust source.
Production outer Rust may contain `com.pivan.app` only in `src/app_paths.rs`;
explicit test modules are exempt. Every name called inside a production `unsafe`
block must be listed for its file in [ADR 0005](adr/0005-unsafe-ffi-invariants.md),
which states the invariant, and stale entries fail. It also enforces the exact native ops edges
in `src-tauri/backend-ownership.json`, including grouped, aliased and qualified
references. There is no blanket `workspace_ops` exception. Explicit `cfg(test)`
module declarations, including top-level support, not filenames, provide test context.
The inventory rejects Rust files under no declared unit, units matching no file,
duplicate or non-top-level units, wrong crate layers and the capability pairs
described in [Capability reference enforcement](#capability-reference-enforcement-t1022);
composition rejects new root policy functions/value definitions and native domain
re-export facades. Cargo workspace members/defaults must match the three reviewed
packages, preventing uninspected extra members or silently omitted default tests.

Two production-source checks enforce decisions about native effects and provider secrets:

- [ADR 0002](adr/0002-executable-resolution-and-path.md): `Command::new` with a
  single string or raw string as the first argument must start with `/`. This
  includes qualified `Command` paths and `build.rs`. Resolve other programs
  before spawning; build-time Git uses the build host's `PATH`. This is a
  literal check, not variable tracing, argument analysis, or macro expansion.
- [ADR 0019](adr/0019-provider-secrets-are-borrowed.md): `Login` and `Request` in
  `pivan-application/src/pi_auth/mod.rs` must not directly derive `Debug` or
  `Serialize`; explicit impls of either trait for those names are checked across
  the application crate. The check matches spelled names (including qualified
  paths), not aliases, generated impls, or secret types in other crates.

The script also checks
resolved Cargo edges of all kinds/targets, so renaming an external dependency or
introducing it transitively does not hide it. The inner dependency
allowlist permits application → domain and the reviewed registry parsing closure;
local same-named packages cannot impersonate it. Per-core `cargo tree` selection
includes all target/dev/build edges without mistaking outer chrono clock-feature
unification for a core dependency. Core chrono declarations must disable default
and clock features. Future libraries require a reviewed allowlist extension.

The inner source ratchet rejects direct effects, effectful Path queries, FFI,
build scripts, source symlinks, standard-root aliases/group imports, external
source inclusion and unapproved macro expansion. Pure standard value modules
are allowed. This narrow lexical ratchet is not a general Rust parser or security
sandbox; Cargo dependency direction plus review remains necessary. Negative
fixtures exercise nested I/O, alias/FFI/macro/path bypasses, renamed/transitive and
target/dev/build dependencies, and nested production checks. They resolve local
dummy crates and never execute unsafe code. Run them with
`python3 -m unittest scripts.tests.test_rust_backend_guardrails`.

`--report` shows layer and test totals, with effect estimates. Like the
[harness gates](harness-architecture.md#enforcement), outer domain, use-case
and transport flags need [allowances](../src-tauri/rust-layers.json); stale
rows fail. The same manifest pins allowlisted files to exact bytes that must
agree with any `production-file-sizes.json` record.

### Test placement

Keep unit tests and movable test-only functions, types, impls, constants and
support in explicit owner-local test modules. Declare them with `#[cfg(test)]`
(or a cfg provably false when `test` is false) and use ordinary Rust resolution,
for example `mod tests;` in `owner.rs` and the body in `owner/tests.rs`. Keep the
module name when moving a test so Cargo discovery and filters stay stable. Use
literal `#[path]` only where module layout requires it.

See [Backend testing](backend-testing.md) for what each test level proves.

Production files may hold these external declarations, minimal cfg-gated imports
or re-exports, and hooks tied to production structure or execution: a gated
field, variant or match arm, or a gated statement or branch at an instrumentation
or substitution point. For example, single-instance tests observe the lock wait
at its actual decision point; test-only operation variants need matching arms;
the app-operation fixture lookup and managed-Git fallback select substitutes at
existing routing points. Git comparison and storage deletion retain only the
in-body invocation of test state implemented elsewhere. Do not widen production
visibility or put tests inside inline wrapper modules.

The placement check follows external modules and descendants from production and
test contexts. A route that can compile with `test=false` (including
`any(test, unix)`) cancels the exemption. Unclassified files are checked as
production even if named `*_tests.rs`. The check handles comments, literals,
multiple attributes, explicit `#[test]`, `#[tokio::test]`, `#[async_std::test]`
and `#[tauri::async_test]`; it does not infer tests from names, expand macros or
interpret arbitrary attribute aliases. Conditional cfg/path attributes affecting
placement are refused rather than guessed. Local and hosted backend
guardrail entrypoints report the path, line and extraction remedy.

## Capability ownership inventory

The inventory is [`src-tauri/backend-ownership.json`](../src-tauri/backend-ownership.json)
(schema version 2). Its `owners` list assigns each top-level module **unit** to one
capability, layer and role. A unit is a path relative to `src-tauri` without `.rs`
naming a direct child of `src/`, `crates/pivan-domain/src/` or
`crates/pivan-application/src/`; unit `X` owns `X.rs` and every `.rs` file under
`X/`, and `build` owns `build.rs`. Every Rust source, build and test file must
resolve to exactly one declared unit, and the backend guardrail
(`scripts/check-rust-backend-guardrails.py`) fails on drift. Add or remove units
there deliberately; files inside an existing unit need no entry.

Layer is `domain`, `application`, `outer` or `test`. Core units keep their crate
layer, including their tests. `test` is valid only for an outer unit whose files are
all test-only (for example `src/test_support`); `cfg(test)` modules inside a
production unit stay with that unit and are excluded from the production graph by
their cfg, not their label. `capabilityEdges` holds the declared capability pairs
and `nativeOpsEdges` the independent per-file ops ratchet described above.
Assignment is not permission to move native effects or external helper policy inward.

### Retained adapters and test bindings (not migration exceptions)

Keep root/path admission, canonical reads, production/test repository-root
selection and Git user lookup in native adapters. Connected native fixture
bindings do not form a production forwarding layer. Do not copy workspace lexical
policy into outer Rust. Core `Cell`/`RefCell` values are permitted only for
in-memory effect fixtures. Export only consumed capability functions and values.

Revert dependent changes in reverse dependency order. Never delete live
workspace, session or ledger data as rollback.
