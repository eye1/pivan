# Rust backend boundaries and capability ownership

## Dependency direction

The Cargo workspace is rooted at `src-tauri/Cargo.toml`. The `pivan` package,
`Pivan` binary, Tauri build script and platform integration are outer infrastructure.
Capability modules live in:

- `crates/pivan-domain`: framework-independent values and lexical policy.
- `crates/pivan-application`: staged use-case decisions; depends only on domain.
- `src/`: native adapters, explicit `transport` command/wire mappings and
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

## Git-sync capability contract

`src-tauri/src/lib.rs` wires sync commands through `run_git_job` to
`src-tauri/src/git_ops.rs` for admission and `src-tauri/src/git_ops/sync.rs` for native effects.
Startup, turn-done and harness-cleanup entrypoints hold [managed Git mutation
locking](git-workflows.md#managed-git-mutation-locking) and selected-workspace
retention admission before Git observations or mutations.

After fetching `origin/main`, the adapter observes `RepositoryFacts` (optional
branch, ahead, behind). Application `git_sync::evaluate_pull` returns:

| Outcome             | Meaning / next observation                                                          |
| ------------------- | ----------------------------------------------------------------------------------- |
| `UpToDate`          | Behind is zero, **before** branch/ahead checks; no status or local-ahead query.     |
| `StopNonMain`       | Behind on a non-main/detached checkout; adapter reads status and formats a warning. |
| `InspectLocalAhead` | Diverged main; adapter reads status and classifies each local commit's changes.     |
| `FastForward`       | Behind main without local-ahead commits; adapter attempts fast-forward/recovery.    |

`evaluate_divergence` permits combining only with no observed unsafe paths;
observation errors propagate first and are never "safe". A local commit is judged
by **what it changes itself**, without rename folding: each commit in
`origin/main..HEAD` against its parent, and a merge against each parent already on
`origin/main`, so a merge that drops a reviewed change shows that path. A root
commit or a merge with no such parent is unsafe. A later revert does not clear an
earlier authored change, and a file changed only on the remote is never counted.
Refusals name paths the local commits changed; native code adds up to six commit
IDs/subjects, and canonical paths supply owners. Unknown, non-task, omitted or
unavailable details never waive refusal.

Domain `git_sync::paths::path_class` gives each path one class:

| Path                                                                     | Sync commits it | In an unpushed commit             |
| ------------------------------------------------------------------------ | --------------- | --------------------------------- |
| `README.md`, epic `INDEX.md` and `trace.md`, root task state and `.lock` | yes             | safe                              |
| `epics/E…/briefs/<feature>.md` (direct children only)                    | yes             | safe                              |
| epic `epic.md`                                                           | yes             | safe if only status lines changed |
| epic `notes.md`, `repos.json`                                            | yes             | unsafe                            |
| anything else                                                            | no              | unsafe                            |

The publication helper answers the last column the same way; both are tested
against `tools/pivan-harness/tests/fixtures/git-sync-path-policy-v1.json`. No path
name alone proves that authored content is safe. Prefix matching is lexical
eligibility, not ID/path validation.

Domain `git_sync` decides whether observed epic diff or conflict text changes only
status lines or blank lines. Selected-root authorization, source/worktree exclusion,
missing-path handling, rename parsing, orphan-lock filesystem checks and obtaining
Git diff or conflict-file text are native responsibilities. Decisions are not
serialized or cached as mutation permits. History and cause-first errors are
for diagnosis, not retry authority. See [execution and recovery](#git-synchronization-execution).

## Task metadata and workspace scanning

`transport::workspace::{scan_current_workspace, refresh_workspace_summary_paths}` run on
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

Domain `task::metadata` owns tolerant text and Kanban interpretation. See [Kanban v1 compatibility](kanban-workflows.md#schema-v1-additive-compatibility) and [ADR 0018](adr/0018-kanban-json-wire-handling.md#decision) for known-key, null and lossless-writer rules.
Application `workspace::metadata` owns reads and their lazy precedence:

- First status line wins. Task progress is a read-only projection of status plus eligible Phases checkbox leaves in domain `task::progress`; legacy Progress metadata is ignored. Done/Cancelled percentages override without changing raw counts. Item-only `[-]` cancellation, nesting, fenced examples and integer rounding share fixtures with TypeScript/Python. Readable empty files derive 0%; missing/unreadable files retain absent summary values.
- Explicit creation markers precede (and avoid reading) plan stub evidence;
  absent/unreadable markerless files remain finalized.
- Missing/unreadable Kanban is absent; malformed/schema-invalid readable Kanban
  yields empty metadata and a diagnostic on the task summary. Checklist PR
  fallback reads only when no repository already has a PR. The summary carries
  read diagnostics separately from the persisted `warnings` array.
- [Completion evidence](execution-time-evidence.md#completion-evidence) comes from
  the checklist status and Done transitions; it never reads the trace.
- Read-only `terminalAt` age evidence applies only to lifecycle Done/Cancelled:
  latest valid Done/Cancelled transition by instant wins, otherwise latest canonical
  trace heading (also for metadata-free tasks). It never uses creation/start dates,
  worker state or mtimes and never changes successful-only `completedAt` metrics.
  [Board filters](kanban-workflows.md#friction-on-the-board) combine terminal age and unprocessed friction.
- Friction totals and `unprocessedFrictionCount` use the same entry and processing rules, ignoring fenced examples. An unavailable file yields no total and a null unprocessed count; a readable file without unprocessed entries yields zero. `hasReview` requires nonblank review text. The review indicator distinguishes an existing review from a recognized verdict in the latest entry. The native catalog only interprets physical regular UTF-8 files within the preview limit; it does not infer a verdict from an unavailable preview.
- Missing epic/repository directories are empty; catalog/enumeration and invalid
  task/association errors propagate, not partial success. Git user lookup failure
  is a summary value; optional file failures use their field defaults.

The selected root owns an in-memory cache of parsed task summaries. Each rebuild
uses the same task assembly as an uncached scan and shares repeated text reads
within that task. Full refreshes list the current epic/task directories but do not
read or stat clean cached tasks. Startup, workspace selection and the hourly
safety sweep compare presence, size and nanosecond mtime of the summary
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

## Daily session cost

`pi_rpc_ops/task_sessions/daily_cost` owns the saved file and its one background
update per app, with a writer lease so only one process writes it. Domain
`task/session_details` owns the reply-cost and model step it shares with the Sessions card,
the day and type rules and the file format. An unchanged file (size and
modification time) is not opened; a grown one continues after its last complete
line if its header and tail still match, and is otherwise read whole. An unusable
saved file is moved aside, never overwritten: it may be the only record of
deleted sessions, so a format change must convert it. Version 1, which had no
models, is converted on read; an untouched `.version-1` copy is kept and each
remaining transcript is read whole once. Epics are joined to the rows when they
are reported, from task records and session records, and are never saved. The update runs at background priority. Behavior is in [Kanban workflows](kanban-workflows.md#daily-session-cost).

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
  `workspace_ops/selection_state.rs` owns the native mutex, revision and persistence.
- `Setup` and `SetupFacts` expose fresh plans, clone execution, scaffold resources
  and local Git initialization. `workspace_ops/setup.rs` owns native validation,
  setup plans and scaffold effects. Confirmation precedes any work; plans are re-read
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

`workspace_selection_diagnostics.rs` owns native read outcomes, OS errors and
bounded process-local snapshots. Reads and refusals preserve unknown
`workspace.json` fields; successful selection replaces the file
with `workspaceRoot` rather than merging unknown fields. Tauri composes maintenance
cancellation and [watcher replacement](#source-browsing-and-watch-routing).

## Epic-local guidance discovery

`epic_task_template_ops.rs` owns bounded native enumeration, current selected-root
comparison, canonical containment, non-symlink file checks and capped UTF-8 reads.
`../crates/pivan-domain/src/workspace/task_templates.rs` owns literal metadata
parsing, limits and the serialized catalog values. The async Tauri command is
thin; it delegates blocking discovery without changing workspace or task state.
The read-only adapter calls the pure parser directly. Epic-local guidance is
separate from compiled GUI prompts. See [authoring and diagnostics](epic-task-templates.md) for the supported format.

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

Subscription discovery stays outer and materializes explicit symlink-free paths under pure Workspace/Git-container plan admission, separate from event admission. Logical discovery is not a recursive native subscription. macOS directory interest is inode-only: exclude scratch from broad discovery, generated/source descendants and Git objects up front, with no artifact-descendant or backup-only subscription. External Git metadata discovery follows live consumers, independently of shallow catalog interest and manual Sources.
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
before partial registration. There is no broad-observer fallback. See the [event/control contract](watcher-native-sync.md#file-watcher-artifact-and-git-metadata-refresh).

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
the frontend cannot supply paths or request a scan. `transport::workspace::get_storage_usage`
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
contract](workspace-browsing.md#files-storage-estimates) owns pre-effect
notifications, refusal bounds and their relationship to sampling.

[Storage estimates](workspace-browsing.md#files-storage-estimates) owns physical scratch row membership (not eligibility) and shared-block category precedence.

## Read-only Git inspection

`lib.rs` wires `git_ops` / `git_image` to application `git_inspection`. Domain
owns camelCase serde results with null fields and a tagged image union, porcelain
parsing, labels, URL normalization and binary text rejection. The core has no
shell-runner port.

- `GitCatalog` supplies canonical candidate identities and the bounded native
  scan. `NativeCatalog` in [`repo_scan.rs`](../src-tauri/src/git_ops/repo_scan.rs)
  takes explicit configured repository/worktree roots.
  Discovery reads `.git` entries without running Git: the workspace's nearest
  ancestor with a valid entry, and a `.git` entry directly in each clone or
  worktree folder. A valid entry is a `.git` directory, or a `gitdir:` file whose
  target exists, with a well-formed `HEAD`, `objects/` and `refs/` (through
  `commondir` for linked worktrees), owned by the current user. Stale or malformed
  entries are skipped; canonical identities deduplicate uncached candidates.
  Legacy worktrees are discoverable; legacy workspace-contained clones are not.
  The eight-thread Rayon
  pool calls `inspect_candidate` for each root, and its queries run the selected
  Git directly and unrecorded ([native coverage](cli/managed-git.md#native-coverage-and-current-index-lock-observations)).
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

## Git synchronization execution

`src-tauri/src/git_background.rs` owns one worker for the selected workspace, bounded
scheduling state and read-only
`get_workspace_git_background` / `workspace-git-background` snapshots. Native
workspace startup, selection, clear and reset reconcile the owner;
renderer subscription lifecycle never starts or stops Git. The development opt-in
matches Vite's explicit flag. Cleanup and pull hold the Git mutex/resource lease
and recheck the selected root and generation after waiting. Admitted cleanup may finish
after a selection change; obsolete pull and publication are denied. Explicit cleanup/turn-done
requests share native attempt/running facts without a cooldown. Native lifecycle and local-remote tests cover this independently of UI.

`lib.rs` wires native `git_ops` admission to application `git_sync::{execution,
manual}` and `git_ops/sync.rs::NativeSync`. Native sync holds the Git owner,
[mutation flock](git-workflows.md#managed-git-mutation-locking) and selected-root
resource lease across the **entire** synchronous use case, revalidating
the selected root and generation after waiting. Manual commits release admission after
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
  stage ordering. It consumes the path policy described above.
  Native Git builds arguments, reads diff/conflict text and converts process errors.
- [Combining after a refused push](#combining-after-a-refused-push) owns how local
  commits move onto a newer `origin/main`.
- Mixed authored/generated conflicts refuse **before** checkout, regeneration
  or staging. Generated recovery restores upstream inputs before resolving
  checklist targets; a missing checklist can leave a partial restore. After
  regeneration, only existing generated targets pass the marker guard before
  staging. Rebase repair aborts best-effort on refusal or failure, preserving the
  original error.
- Main operational alignment re-reads requested status after fetch/alignment.
  Native operational and manual selected commits use path-limited commit argv and
  preserve unrelated staged entries. Pi turn-done checks existing local-ahead
  history before staging or pushing. Manual all commits stage every admitted
  repository change.
- The string replies distinguish warnings, no-ops and errors. A warning/refusal
  returned successfully is not a successful mutation. Later failure does not roll
  back partial fetch/index/restore/commit effects.

### Combining after a refused push

Every commit, pull and cleanup route uses `push_with_rebase_retry`. After a refused
push and fetch, if every local commit is safe, the native replay
(`git_ops/sync/replay.rs`) builds the commits on `origin/main` as objects
(`merge-tree`, `commit-tree`), keeping messages and authors and dropping a commit
that becomes empty. It then moves the index and files with `read-tree -m -u` and
`main` with a compare-and-swap `update-ref`. No clean tree is required:

- Staged, unstaged and untracked work stays byte-identical.
- An uncommitted change (deletion and untracked file included) to a path that
  `origin/main` also changed refuses, leaving HEAD, index and files unchanged.
- `main` moves only while HEAD is still the inspected commit. A refused ref update
  restores the index and files; if that fails, the error names the exact state.
- Replay is not attempted for unsafe or merge commits, a conflict, an unfinished
  merge or pick, a commit with a declared encoding, or a repository with a
  `pre-rebase` hook. Those keep `git pull --rebase`, which needs a clean tree and
  owns the generated-summary resolver.

Replay runs no hooks; the following push is an ordinary non-force push with hooks.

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
`classify_local_ahead_commits`, domain path policy and the per-commit observation in
`git_ops/sync/local_ahead.rs`.
Real-Git stories in `git_ops/tests.rs` and core ordered-effect tests cover refusal, retry,
partial effects and leases.

## Runtime capability routes

Use the [runtime capability guide](backend-runtime-capabilities.md) for native lifetimes, adapter ownership and effect boundaries. Match the section to the operation; shared dependency and composition rules stay here.

### Runtime readiness and operational adapters

Read [Runtime readiness and operational adapters](backend-runtime-capabilities.md#runtime-readiness-and-operational-adapters).

### Persisted Pi history, settings, attachments and diffs

Read [Persisted Pi history, settings, attachments and diffs](backend-runtime-capabilities.md#persisted-pi-history-settings-attachments-and-diffs).

### Live Pi lifecycle

Read [Live Pi lifecycle](backend-runtime-capabilities.md#live-pi-lifecycle).

### Provider authentication

Read [Provider authentication](backend-runtime-capabilities.md#provider-authentication).

### Task publication, start and continuation authority

Read [Task publication, start and continuation authority](backend-runtime-capabilities.md#task-publication-start-and-continuation-authority).

### CI monitoring, local history and retention

Read [CI monitoring, local history and retention](backend-runtime-capabilities.md#ci-monitoring-local-history-and-retention).

### Native diagnostics and platform services

Read [Native diagnostics and platform services](backend-runtime-capabilities.md#native-diagnostics-and-platform-services).

## Final composition and local reasoning

`lib.rs` owns modules, managed-state registration, plugins, the invoke registry,
window/menu/dock setup and selected-workspace runtime wiring. In production,
`main.rs` calls `run` only after [process-lifetime singleton admission](git-workflows.md#production-singleton-admission);
development omits that guard. Release and dev-isolation process smoke are required.
`transport` owns Tauri signatures, off-thread delegation, wire responses and
explicit cross-capability wiring. Its domain modules include workspace lifecycle,
workspace file access, Git and CI monitoring. About's build/environment/runtime
diagnostics are native facts.
`test_support.rs` is reachable only through explicit `cfg(test)` registration;
no inner API exports process/environment fixtures.

Import shared values from their domain owner, not native re-export facades.
Native effects such as selected-root lookup, canonical paths, Git diffs, session
channels and scheduling follow the capability-pair rules, including `workspace_ops`.
Spawn rechecks the live claim through the native seam below, not through command
transport.

See the [command contract](../src-tauri/command-contract.json) for exact registration and wire names. Snapshot requests may omit the picker argument to use the default. Old task-bound repair inputs cannot authorize [protected-run repair](monitoring-workflows.md#explicit-remote-ci-repair).

For Git-sync refusal, follow registration → `transport::git::sync_workspace_on_pi_start`
→ `git_ops` admission → `git_sync::execution` and domain paths. Core tests explain
policy; native and real-Git tests explain the per-commit observation, exact diagnostics
and partial effects. Read the relevant adapter for OS errors, lock ownership or
external helper policy.

## Native Pi/task-start seam

The native registry/start-authority graph is acyclic at the protected seam:

```text
transport::StartAuthority → task_start::StartClaim
transport → pi_rpc_ops::{session_launch::PiRpcStartRequest, LaunchOriginInput, RpcGlobalState}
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

`pi_rpc_ops/session_launch.rs` holds admission across channel-mutex claim revalidation, durable
commitment and spawn; `pi_rpc_ops/live_process.rs` owns child registration and stream workers.
A claim takes precedence over a successor; failure never falls through. The spawn closure records the process group and kills/waits on
recording failure. A cloned channel is not cached consent: recheck invalidation,
immutable request, fresh target identity, dispatcher identity and readiness.

To answer “which lock protects startup commitment?”, follow the registry method and
`Channel::launch`, without opening a Tauri command module. Pending enumeration uses
the same observation boundary.

The [native seam tests](../src-tauri/src/pi_live/start_tests.rs) cover startup order, exclusion and failure cleanup. [Capability reference enforcement](#capability-reference-enforcement) keeps command transport and the reverse registry dependency outside native start authority.

## Capability reference enforcement

Use the [ownership inventory](../src-tauri/backend-ownership.json) to locate a capability and the [guardrail checker](../scripts/check-rust-backend-guardrails.py) for exact graph rules. Dependencies point inward; capabilities are named owners, not filename conventions. A declared pair admits references between the owners, not only between two files; composition is not exempt and the graph is not a global acyclicity proof. If one module must stay unreachable, give it its own capability rather than granting an overbroad edge.

Protect these boundaries when reviewing edge changes:

- Only composition may reach task-start commands or the dev bridge. Pi startup calls native start authority, not its command transport; native start authority does not depend on the Pi registry. See the [startup seam](#native-pitask-start-seam).
- The resource-admission fence is usable by Git, readiness, workspace and Pi without giving them task-start, task-created or successor authority. The fence depends outward only on the native-support leaf, which cannot reach other outer capabilities.
- Dev bridge composition delegates only its recorded native inspection status/revoke routes; it is not a generic invocation surface. See [platform services](#native-diagnostics-and-platform-services).

[Real-inventory tests](../scripts/tests/test_rust_backend_guardrails.py) enforce these relationships through direct and re-export routes. Core-to-outer and other prohibited pairs cannot be granted by declaration.

## Supported source syntax and deliberate limits

The checker's `CapabilityGraph` and its [reference tests](../scripts/tests/test_rust_backend_guardrails.py) own Rust module, import/re-export, cfg, macro and generated-input coverage. The graph follows resolved references, not symbol names or a runtime call graph. Production includes every cfg that can hold with `test=false` (`any(test, unix)` is possible, `all(test, unix)` is not). Unrecognized constructs require reviewed coverage, not an inventory exemption. The exact generated scaffold data include has a reviewed exception; ordinary `include_str!` / `include_bytes!` are data. The check is not a compiler or sandbox and does not prove transitive effect safety; Cargo, source purity and review are independent.

## Maintaining edges and regression evidence

Register a new top-level unit under its owner, not each file. An inward reference or another use of an already declared pair needs no record. For a new pair, inspect the resolved target and justify access for the **whole** pair. Review both sides of ownership or re-export changes. Remove unused edges; never generate permissions from failures. `nativeOpsEdges` is a separate per-file token ratchet, including same-owner ops references, not a second ownership model. Replacing it requires separate coverage.

Run the [checker and fixtures](#enforcement-and-validation) on graph/parser changes. For changes to a protected seam, verify the intended positive route and refused adjacent routes using the real inventory plus focused syntax fixtures rather than prose assertions.

## Enforcement and validation

- Core-only tests: `cargo test --manifest-path src-tauri/Cargo.toml -p pivan-domain -p pivan-application`. Local/hosted full Rust checks select all workspace members; see [validation](development-testing.md#validation) and [Clippy](rust-lint.md).
- Run `python3 scripts/check-rust-backend-guardrails.py` and `python3 -m unittest scripts.tests.test_rust_backend_guardrails`. The [checker](../scripts/check-rust-backend-guardrails.py) and [tests](../scripts/tests/test_rust_backend_guardrails.py) own exact Cargo/feature closure, source purity, layer flags, ownership/reference coverage, command registration and test placement. Core may use the reviewed serialization/parsing closure, not outer effect dependencies (including chrono clock/default features).
- Keep native path ownership in app paths, spawn resolved programs rather than bare literal executables ([ADR 0002](adr/0002-executable-resolution-and-path.md)), and retain live FFI entries ([ADR 0005](adr/0005-unsafe-ffi-invariants.md)), durable atomic writes ([ADR 0014](adr/0014-atomic-writes-and-managed-tools-store.md)) and borrowed/non-serializable provider secrets ([ADR 0019](adr/0019-provider-secrets-are-borrowed.md)). Checkers cover named cases, not arbitrary aliases, macros or runtime effects.
- `--report` describes layers, test totals and effect estimates. [Layer allowances](../src-tauri/rust-layers.json) ratchet outer domain/use-case/transport flags and use the [shrink allowance](quality-guardrails.md#suppressions-and-ratchets) for byte sizes. Where both manifests cover a file, its layer and production size records must agree. Stale rows fail. A report is not a waiver.

### Test placement

Put test logic and movable helpers in an explicit owner-local external test module: `#[cfg(test)] mod tests;` in `owner.rs`, body in `owner/tests.rs`. Preserve test names/filters; use literal `#[path]` only when needed. A test-like filename or inline wrapper does not exempt production code. Keep only minimal cfg declarations/imports/exports and hooks at the actual production decision point. For example, observe singleton lock wait where it happens; a test-only operation variant needs its matching arm; substitute app-operation or managed-Git test effects at existing routing points. Git comparison and storage deletion put test state outside production and keep only in-body calls. Do not widen visibility. [Test placement fixtures](../scripts/tests/test_rust_backend_guardrails.py) own recognized cfg/attributes and extraction diagnostics; [Backend testing](backend-testing.md) owns what each level proves.

## Capability ownership inventory

[`src-tauri/backend-ownership.json`](../src-tauri/backend-ownership.json) is the authoritative `owners` / `capabilityEdges` / `nativeOpsEdges` inventory. A module unit owns its file and descendants; test modules in a production unit keep its layer, and merely looking like a test does not make an outer-only test unit valid. See `unit_of`, `check_ownership` and `CapabilityGraph` in the [checker](../scripts/check-rust-backend-guardrails.py) for exact assignment and drift refusals.

### Retained adapters and test bindings (not migration exceptions)

Root/path admission, canonical reads, repository-root choice (including fixtures) and Git user lookup stay native. Connected native fixture bindings are not a production forwarding layer. Do not duplicate workspace lexical policy in outer Rust. Core `Cell`/`RefCell` is for in-memory effect fixtures only. Export only consumed capability functions and values. Revert dependent changes in reverse dependency order; never erase live workspace, session or ledger data as rollback.
