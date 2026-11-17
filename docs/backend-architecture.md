# Rust backend boundaries and capability ownership

## Dependency direction

The Cargo workspace is rooted at `src-tauri/Cargo.toml`. The existing `pivan`
package, `Pivan` binary, Tauri build script and native platform integration remain
outer infrastructure/transport/composition. Capability modules live inside:

- `crates/pivan-domain`: framework-independent values and lexical policy.
- `crates/pivan-application`: staged use-case decisions; depends only on domain.
- `src/`: native adapters, explicit `transport.rs` command/wire mappings and
  `lib.rs` composition. No remaining legacy production policy bucket.

Dependencies point inward. The core uses reviewed pure serde/JSON and chrono
parsing dependencies; core chrono disables default/clock features.
Do not move TypeScript, Python/Bash harness or Pi-owned policy here to fill layers.
Not every operation needs every layer, a trait or duplicate wire models.

## Git-sync capability contract (T0975)

Wiring is static: `src/lib.rs` registers the existing sync commands and delegates
through `run_git_job` to `src/git_ops.rs`. Native `sync_workspace_on_pi_start`
holds `GIT_SYNC_LOCK`, resolves the selected workspace and acquires retention
admission before `sync_pull_rebase` performs any Git observation or mutation.
The turn-done and harness-cleanup entrypoints retain the same lifetime boundary.

After fetching `origin/main`, the adapter observes `RepositoryFacts` (optional
branch, ahead, behind). Application `git_sync::evaluate_pull` returns:

| Outcome             | Meaning / next observation                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| `UpToDate`          | Behind is zero, **before** branch/ahead checks; no status or local-ahead query.                    |
| `StopNonMain`       | Behind on a non-main/detached checkout; adapter reads status and formats the unchanged warning.    |
| `InspectLocalAhead` | Diverged main; adapter reads status and classifies current Git diffs.                              |
| `FastForward`       | Behind main without local-ahead commits; adapter attempts the existing fast-forward/recovery path. |

Application `evaluate_divergence` permits the existing operational rebase path
only when observed unsafe paths are empty. An observation error propagates
before evaluation. Unsafe refusal additionally reads up to six actual local-ahead
commit identities/subjects and NUL-delimited touched paths through the native
adapter, solely for bounded escaped diagnostics. Canonical path identity supplies
owners; unknown/non-task or omitted owners remain explicit. A metadata read error
retains the refusal and reports unavailable details, never permits publication. The current classifier uses the **two-tip**
`git diff origin/main..HEAD`, not a local-commit-only diff: remote-only authored
changes can therefore also trigger its conservative refusal. Preserve this.

Domain `git_sync::paths` owns lexical eligibility. Pending operational state
includes README, epic INDEX/epic/repos/notes, root task state and locks. Local-ahead
eligibility is narrower: epic notes/repos are unsafe and epic.md requires observed
status-only diff evidence. No path name alone proves that authored content is
safe. Legacy prefix grammar remains unchanged, not a new ID/path validator.

Selected-root authorization, source/worktree exclusion, missing-path handling,
rename parsing, orphan-lock filesystem checks and status-only Git diff inspection
remain outer responsibilities. New decisions are not serialized or durable
mutation permits. There is no cached authorization, shortened lease, moved
subprocess mutation, new recovery attempt or protocol. T1402 adds diagnostic-only
history reads and cause-first error copy, not eligibility or retry authority.
T0982 moves retry/recovery sequencing into the application capability below;
concrete Git operations and summary-helper execution remain native.

### Behavioral evidence and local reasoning

The existing `git_ops::tests` disposable Git fixtures remain connected and use
real Git. Core table tests supplement, never replace, them:

- **Story/integration:** `test_native_sync_story_preserves_staged_state_and_refuses_unsafe_ahead`
  calls the real native entrypoint through admission, application policy and Git
  adapters: no-op, safe pull, unsafe refusal, then release. No Tauri test app or
  mocked inner collaborators are needed for this Rust story.
- **Use-case/recheck:** `test_sync_pull_noop_precedes_branch_and_local_ahead_checks`
  protects precedence; `test_sync_pull_observes_branch_after_fetch_not_before_it`
  uses a real Git reference-transaction hook to change branch during fetch and
  proves fresh branch observation, including detached refusal.
- **Repository/data integrity:** the story protects HEAD, staged index entries,
  authored/dirty bytes and unrelated staged changes, while allowing fetched
  remote-tracking metadata to advance on refusal. Existing dirty/untracked
  overwrite, generated-only repair, mixed authored conflicts, retained conflict
  stages, missing-checklist and feature-worktree fixtures remain unchanged.
- **Safety lifetime:** native story rejects exclusive retention admission before
  fetch and proves mutex/lease release after return. Production lock/lease scope
  and Git effect sequence are unchanged; these tests do not claim protection
  against arbitrary external mutations between every Git command.

Representative maintenance question: “Why does unsafe local-ahead sync refuse?”
Before the pilot, answering required tracing `lib.rs` into the large `git_ops.rs`,
reading pull branching, local-ahead classification, lexical helpers and the
status-only Git diff adapter, then running the Tauri-linked Git tests. Afterward,
the decision and allowlist can be read and tested in the two `git_sync` capability
modules with no Tauri/process setup. Command wiring remains in the same outer
entrypoint. Two-tip observation semantics and exact warning/recovery effects
still require reading the adapter; that indirection is real, not a claimed speed
metric. T0982 completes the execution boundary described below.

## Task metadata and workspace scanning (T0978)

Static wiring: the existing `lib.rs::scan_current_workspace` command delegates to
`workspace_ops::scan_current_workspace`. Selected-root resolution stays there;
`scan_workspace_from_roots` calls application `workspace::scan_workspace` with
`workspace_scan::FsWorkspaceCatalog`. Selection/scaffold/clone callers reuse this
same scanner. Command names, arguments and root authority remain unchanged; the
additive full-brief summary fields are described below.

The application accepts explicit workspace/repository paths and `WorkspaceCatalog`
(including `TaskRead`). Directory enumeration, native filename sorting before
lossy display conversion, path facts, Git user lookup and canonical association
checks are outer effects. Only direct epic/task/repository children are scanned;
legacy workspace-contained repositories remain excluded. The use case assembles
the existing shared serde summary values, not a second transport model.

Domain `task::identity` interprets strict four-digit selectors and historical
association content. Ordered lexical association outcomes let the adapter check
each canonical directory before consuming the next outcome: an earlier missing
target still wins over a later malformed mapping. Aliases remain evidence, not
selectors. Association size/symlink/file checks stay native.

Domain `task::metadata` owns tolerant text and Kanban interpretation. Schema-v1
known fields remain typed/validated; flattened opaque extension maps retain
unknown root/nested JSON through transport serialization without assigning
meaning or authority. Required nullable keys remain required, distinct from
optional omitted fields. See [v1 compatibility](kanban-workflows.md#schema-v1-additive-compatibility-t1281)
for lossless writer, legacy deadline and matching-participant/rollback constraints.
Application `workspace::metadata` owns reads and their lazy precedence:

- First status line wins. Task progress is a read-only projection of status plus eligible Phases checkbox leaves in domain `task::progress`; legacy Progress metadata is ignored. Done/Cancelled percentages override without changing raw counts. Item-only `[-]` cancellation, nesting, fenced examples and integer rounding share fixtures with TypeScript/Python. Readable empty files derive 0%; missing/unreadable files retain absent summary values.
- Explicit creation markers precede (and avoid reading) plan stub evidence;
  absent/unreadable markerless files remain finalized.
- Missing/unreadable Kanban is absent; malformed/schema-invalid readable Kanban
  yields the original warning-bearing empty value. Checklist PR fallback reads
  only when no repository already has a PR. Legacy deadline is inert/omitted.
- Completion requires successful Done status; latest valid Done transition wins
  by RFC3339 instant without reading trace. Otherwise only affirmative dated
  finalizer-result evidence is accepted, never arbitrary activity headings. See
  [bounded historical compatibility](execution-time-evidence.md#completion-evidence-t1449).
- Read-only `terminalAt` age evidence applies only to lifecycle Done/Cancelled:
  latest valid Done/Cancelled transition by instant wins, otherwise latest canonical
  trace heading (also for metadata-free tasks). It never uses creation/start dates,
  worker state or mtimes and never changes successful-only `completedAt` metrics.
  Completion and generic board-age fallback are derived independently from one
  shared optional trace read. Tightening completion evidence does not tighten age.
  Nonterminal tasks bypass
  Kanban age filtering; undated terminal tasks remain available through Show all.
- Missing epic/repository directories are empty; catalog/enumeration and invalid
  task/association errors propagate, not partial success. Git user failure stays
  a summary value. Optional file failures retain their original defaults.

Repeated reads are intentionally preserved, not replaced by an atomic snapshot
or cached authorization. Scanning has no write capability and does not change
selection, task-start authority or resource lifetimes.

Task summaries also carry additive read-only `briefSources` (T1715): complete
cleaned checklist Goal/Notes and plan Goal/Approach text. Existing excerpt fields
retain their 220-character/first-paragraph semantics. The frontend selects from
those unchanged excerpts once, using the matching full candidate only in Details;
older summaries without full candidates fall back to their existing text. No new
command, persisted task field or lifecycle/state owner is introduced.

### Evidence and local reasoning

Native `workspace_ops::tests::test_scan_story_preserves_inputs_and_rescans_only_explicit_edit`
uses the real selected-root command, scanner and filesystem adapter, then the
supported native editor write (with stale-write comparison), then rescans. It
checks creating/finalized status, progress, malformed metadata, alias projection
and task/association bytes; only the explicit edit changes task content.
Existing 29 metadata and workspace/identity adapter regressions remain, including
shared frontend/harness serde fixtures. Added association tests protect oversized
and symlink refusals plus first-error precedence. Core tests supplement these with
content-only parser cases, full serialized task-summary parity, fake-catalog
refusals/rescans and lazy-read checks. No existing expectation was weakened.

Maintenance question: “Why is this task creating?” Previously this required
following the native command into workspace scanning and filesystem-bound
`task_metadata.rs`, then setting up native temp-directory tests. Now the answer
is in domain marker/stub rules and application `read_task_creation_state`, with
core-only tests for the precedence and scan result. Root selection, real read
failure and filesystem alias diagnosis still require the native adapter; the
port adds real indirection, but not another policy copy or service locator.

## Workspace lifecycle and bounded files (T0979)

Static wiring remains `lib.rs` → `workspace_ops` / `prompt_template_ops` →
application `workspace::{lifecycle, files}` → `workspace_ops/adapters.rs` /
the compiled prompt inventory. Domain owns shared wire values and lexical rules; there are
no duplicate DTOs. The scan capability above is reused by lifecycle selection.

- `Selection` exposes runtime, persisted and optional environment roots plus
  validation, persistence, scanning and publication. Runtime wins, then validated
  persisted selection (hydrated into runtime), then debug/test-only environment.
  Production never discovers an implicit workspace. Select validates, persists,
  scans, then publishes runtime; scan failure leaves the new durable selection
  but does not publish runtime. Clear deletes durable state before clearing runtime.
- `Setup` and `SetupFacts` expose fresh plans, clone execution, scaffold resources
  and local Git initialization. Confirmation precedes any work; plans are re-read
  on execution. Clone incompatibility is a successful unselected result, not an
  execution error. All earlier partial artifacts survive later failures; no new
  cleanup or transactionality is implied. The generated manifest, exact bytes,
  exclusive creation and Git command arguments remain native. No scaffold content
  or build-manifest wiring changed.
- `FileRead` / `FileMutation` are bounded editor capabilities, not a universal
  filesystem repository. Each call gets the currently selected root. The native
  adapter canonicalizes existing or allow-missing paths, including existing
  ancestors; preview may use app worktrees and the configured canonical
  repositories root (including `PIVAN_REPOSITORIES_ROOT` overrides). Default-open
  may also use canonical repositories, while writes and directory browsing remain
  workspace-only. Preview roots and targets are resolved afresh; component containment
  rejects sibling-prefix, traversal and symlink escapes. Regular-file/text/asset
  limits remain unchanged. The native admission lease
  spans each mutation; invalidation precedes stale-content comparison immediately
  before write. Explicit outside-preview handoff is a separate native capability: it
  checks selected workspace, route-specific roots and an existing regular target before
  passing a single path argument to the OS default opener. It grants no file read or
  mutation authority; uncertain classification does not launch. Limits, root-delete refusal, exclusive creation and errors retain
  their existing order. Canonical paths are observations, not reusable permits.
- `SearchCatalog` retains native entry ordering, lazy metadata and PathBuf values
  until display. Application owns depth-first traversal, exclusions, trimmed query,
  1–500 result cap and final sorting. Root read errors fail; child errors log and
  retain partial results. The synchronous backend never had cancellation tokens:
  `useFileSearch` generations continue to reject stale/cancelled results unchanged.
- Fixed GUI prompt resolution uses the pure domain ID/asset policy with compiled text from
  `src-tauri/harness-prompts/` through the native asset adapter. `include_str!` and const assertions reject missing,
  non-UTF-8, empty or oversized (256 KiB) assets at build time. Application validates
  allowlisted IDs before its compiled-content-only port; native retains the compatibility command.
  DTO names remain stable, with honest `harness-prompts/` asset identity and a
  `pivan-bundled://` logical URI. No selected-root lookup, filesystem fallback,
  workspace override or legacy-file mutation occurs in either dev or packaged apps.

`workspace_selection_diagnostics.rs` remains outer-only: actual filesystem read
outcomes, OS errors, bounded process-local snapshots and legacy restoration are
storage-adapter evidence. Reads/rejected operations preserve unknown workspace.json
fields; successful selection has always replaced that file with workspaceRoot,
not merged unknown fields. No migration or backfill behavior was added. Watcher
replacement and maintenance cancellation stay in Tauri composition with unchanged
ordering; source browser/watch lifecycle belongs to T0980.

### Evidence and local reasoning

All pre-existing native workspace/prompt/diagnostic tests remain. Added native
`workspace_ops/lifecycle_tests.rs` characterizes selection/create/write/read/clear/
reselect/delete, rejected outside/stale writes, unrelated bytes and unknown fields,
persist-before-scan failure, every scaffold byte and retained collision artifacts,
compiled prompt inventory/provenance and ignored hostile legacy bytes/symlinks, and real Git clone with a local-only URL
rewrite (including unchanged selection on clone failure). Core lifecycle tests
prove failed storage/process outcomes and partial effects; core file tests prove
prompt and search results. These supplement rather than replace native fixtures.

Maintenance question: “Why was a workspace file write rejected?” Before, one had
to follow `lib.rs` through workspace_ops global selection, admission, canonical
checks, content policy and concrete I/O in one large function. Now command wiring
still starts there, but application `files::write_file` shows the decision/error
order and lease lifetime without process/storage details. Native `FileRead::resolve`
selects the exact path authority and the unchanged canonical helpers prove symlink
rejection. The connected story runs through that same wiring. Diagnosis of OS
errors, race windows or retention sidecars still requires those adapters; this
indirection is explicit, not a claim of universal speed improvement.

T0979 added inventory (paths relative to src-tauri/src):

- `workspace_ops/adapters.rs`, `workspace_ops/lifecycle_tests.rs`.
- `../crates/pivan-domain/src/workspace/files.rs`, `../crates/pivan-domain/src/workspace/lifecycle.rs`.
- `../crates/pivan-application/src/workspace/files.rs`, `../crates/pivan-application/src/workspace/lifecycle.rs`.
- `../crates/pivan-application/src/workspace/file_tests.rs`, `../crates/pivan-application/src/workspace/lifecycle_tests.rs`.

## Epic-local guidance discovery (T1008)

`epic_task_template_ops.rs` owns bounded native enumeration, current selected-root
comparison, canonical containment, non-symlink file checks and capped UTF-8 reads.
`../crates/pivan-domain/src/workspace/task_templates.rs` owns literal metadata
parsing, limits and the serialized catalog values. The async Tauri command is
thin; it delegates blocking discovery without changing workspace or task state.
No application-layer port is needed for this read-only adapter plus pure parser.
Epic-local guidance remains distinct from app-owned compiled fixed GUI prompts. Native temporary
filesystem tests and pure parser tests supplement frontend snapshot/race tests;
see [authoring and diagnostics](epic-task-templates.md) for the supported format.

## Source browsing and watch routing (T0980)

Static wiring: `lib.rs::source_browser` retains off-thread execution and delegates
through `source_browser_ops::NativeSource` to application `source_browser::execute`.
Shared request/checkout serde values and lexical containment rules live in domain.
Configured repository/worktree roots are supplied by native composition, never by
a request. `SourceAccess` provides fresh canonical paths, kind/size observations,
shallow native-sorted directories, file content/mutations and default-app launch.

Application admission checks ordinary absolute paths, canonical configured roots,
one primary or two worktree path levels, non-aliased Git checkout identity, then
target containment/root/alias rules before effects. A previous catalog entry is
not permission: every operation revalidates. Root canonicalization failures are
skipped during admission, but catalog root errors propagate; target errors keep
their existing prefix. Reads keep the 2 MiB limit and writes their existing limit;
creates remain exclusive. Sorting, JSON results, error precedence, and partial
filesystem failures are unchanged. There is no new atomicity or symlink-race claim.
Source operations have no watcher, selected-workspace mutation, or native-sync port.

`file_watcher.rs` owns configured topology/gitdir resolution, typed transient
interest admission, replacement and Tauri delivery. `file_watcher/scoped.rs` owns
explicit path planning, a bounded 100 ms native window, topology reconciliation
and batched native registration (macOS vnode/kqueue; portable notify otherwise). Domain `watching::WatchScope`
owns lexical acceptance (selected workspace, shallow external catalog listings,
narrow Git metadata, no legacy repos or noisy paths). Application `watching::route`
rejects before invoking the stat closure and maps observed file/directory/missing/
unavailable state into the unchanged event name/kind; unavailable means no event.
The native delivery closure emits the existing `{path, kind}` payload and logs
failures. Scope classification cannot register watchers or write files.

T1694 adds explicit shallow physical `tmp` directory interests, defaulting to empty
on the existing typed control boundary. Parent-first admission refuses aliases,
non-directories and foreign/traversal paths; missing targets contribute only surviving
lexical ancestor inodes for recreation. `collect_plan` shares exact directory/ancestor
descriptors with open files without traversing directory contents. Scratch-only
topology reconciliation never invokes recursive Workspace/Git discovery. Typed
partial directory refusals remain distinct from an observer failure. Directory
removal/replacement emits facts from old/current inode plans, not a stat through an
alias; normal recursive exclusions, descriptor budgeting and batch receipts remain.
Portable child-path topology hints normalize to already planned shallow parent
inodes; raw unadmitted scratch children are not statted or delivered. Portable
classification uses the admitted directory set rather than following a raw hint.
`read_workspace_directory` has an additive optional `physicalOnly` mode for fresh
listing admission; old explicit preview behavior stays separate. Neither check is
claimed atomic against adversarial concurrent filesystem replacement.

Retained `artifacts/` descendants are excluded from the native watch plan. There
is no backup-only interest, hint, worker or preference IO; ordinary Workspace/Git
subscriptions retain their existing admission and lifetime.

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
success. All batch receipts are checked. Scalar lifetime diagnostics expose the
vnode descriptor/resource tradeoff without claiming a fseventsd incident cause.
Before initial registration and dynamic growth, macOS admits a descriptor budget
for the full plan plus reserved headroom. Finder commonly inherits a soft limit of
256; Pivan raises only its own insufficient soft `RLIMIT_NOFILE` within unchanged
hard and read-only kernel ceilings. Adequate soft limits are never lowered, and no
system-wide limits are changed. Where those ceilings permit it, close-on-exec vnode
descriptors stay above Darwin's `OPEN_MAX` spawn-file-action boundary so ordinary
child stdio retains low descriptor numbers. Smaller ceilings retain low-range
allocation only when the full budget fits; impossible capacity fails explicitly
before partial registration. There is no broad-observer fallback. See the [event/control contract](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh).

### Evidence and local reasoning

The six native source fixtures retain real filesystem CRUD/preview/topology tests,
including identity disappearance, group aliases and protected unrelated bytes.
Core source tests add request/result serialization, refusal precedence, unchanged
content and adapter failure propagation. Native watch regressions retain all
scope/ignore/root discovery assertions; `file_watcher/integration_tests.rs` adds
actual notify subscriptions with workspace/Git delivery, external/noisy suppression,
replacement/stop/failure lifetime and exact native payload assertions. Pure route
tests assert non-events before observation, deleted metadata and old-root rejection.
Frontend Sources and watcher tests still own the independent explicit-refresh and
clean/dirty-tab lifecycle; no frontend policy moved into Rust.

Question: “Why does external source churn emit no workspace event?” Before, one
followed the native callback into scope/ignore/stat and Tauri delivery in one file.
Now `watching::route` and domain scope answer that question with core-only tests,
without notify/Tauri/filesystem setup. Native subscription discovery and callback
shutdown still require the adapter and real subscription test; this indirection is
explicit and no speed metric is claimed. No obsolete policy copies remain, and
no temporary production forwarding stack was added. Test-only catalog/admission
bindings preserve existing connected fixtures rather than changing their meaning.

T0980 added inventory (paths relative to src-tauri/src):

- `file_watcher/integration_tests.rs`.
- `../crates/pivan-domain/src/source_browser.rs`, `../crates/pivan-domain/src/watching.rs`.
- `../crates/pivan-application/src/source_browser.rs`, `../crates/pivan-application/src/source_browser/tests.rs`.
- `../crates/pivan-application/src/watching.rs`.

## Read-only storage observation (T1512)

`storage_usage.rs` owns selected-workspace serial scheduling, cancellation,
monotonic cooldown, generation rejection and bounded in-memory snapshots. Read-only
means **read-only toward measured content**: T1566 adds owned derived-cache writes,
not permission to mutate measured roots.
`storage_usage/scan.rs` owns metadata-only allocated-block traversal, no-follow
physical containment, mount rejection, disjoint category attribution and physical
hard-link deduplication. Its `scan/incremental.rs` helper retains bounded fair DFS
streams and shared/directory identities on the worker. Cohesive `incremental/roots`
helpers own shallow catalog/remainder discovery, transactional shared accounting,
canonical lifecycle hints and bounded two-slot persistence. Physical bindings,
checksum/generation and schema/semantics isolate cache scopes; historical hydration
must be re-admitted, and write/lease failure preserves valid memory/older disk data.
Optional bounded `cacheError` stage/cause codes distinguish binding, lease contention,
serialization/payload/allocation, eviction and filesystem stages without raw paths or OS logs.
Root diagnostics may include process-local failure stage/resource limit; historical hydrated
errors retain their cause but may lack those details. T1595 replaced the bounded
whole-map JSON checkpoint with a count-derived binary disk boundary; old namespaces
cold-rebuild, while failed replacement preserves old bytes. One payload at a time,
cumulative preallocation bounds and cancellable scalar/vector work avoid compression
expansion and two-slot buffer amplification. Accounting/admission caps, diagnostics,
retry scheduling and safe previous-slot recovery remain unchanged.
One finite per-root walk publishes
best-effort interval samples despite ordinary descendant churn, without equal-sweep
gating; root/parent-child physical identity, no-follow and device guards still reject
unsafe coverage. Known shared identities use their first allocation sample and
canonical attribution; link transitions before an identity enters the bounded ledger
remain explicit mixed-time uncertainty, not exact atomic accounting. Generation changes,
clear and shutdown discard live frontiers even while the owner is waiting. Completed
root samples survive only through the compatible bounded derived cache. Monotonic
root/catalog/retry deadlines are process-local; persisted wall intervals/closure
episodes rebase conservatively, with clock uncertainty exposed. Passive
snapshots never contain the frontier or ledger. It consumes source-browser domain checkout-depth policy,
not browser mutation/watch ports. Configured roots come from native composition;
no frontend path or refresh request is accepted. `transport::get_storage_usage`
only copies facts. Native start/clear/exit compose its lifetime independently of
existing jobs. Exact cross-owner edges and tests are enrolled in the backend
inventory; there is no new domain/application layer solely for effectful traversal.

T1645 additionally compares each scratch sample's persisted root mutable stamp
with fresh catalog admission. Cleanup advances the canonical scratch root stamp
before recursive effects under the existing task-inode exclusive transaction;
short nonblocking shared observations at native sample start/commit exclude that
transaction without holding a lease across a walk or delaying ordinary cleanup
for a scan. Partial/lost effects remain independently failed/unknown. A completed
pre-change interval stays dirty; old-slot recovery must compare the sample stamp,
not just physical containment identity or the latest descriptor. This adds no
journal, cache/wire format, cross-owner event bus or frontend refresh authority.

T1650 adds a sample-bound fixed-size immediate-entry fingerprint for the four
non-scratch recursive categories and one bounded resumable worker-local shallow
observer. The v3 derived namespace persists it; incompatible v1/v2 data cold-rebuilds
without live migration. Failed replacement preserves the newest present prior-format
namespace within the unchanged slot cap; older superseded derived scopes remain
subject to normal bounded eviction. Shared/directory accounting
still replaces transactionally. A known invalidation during a finite walk remains
dirty after commit, and each root refreshes at most once per opportunity.
Previously sampled source residuals without physical `.git` retain historical
unsafe coverage until physical disappearance or fresh admission, never fresh zero.

`workspace_ops/storage_change.rs` owns the native pre-effect metadata notification,
not the read-only scanner. Application deletion ports pass their already-admitted
checkout/workspace root; native Sources/Workspace pin the affected measured root,
require a writable same-owner inode, take nonblocking EX, advance/fsync its stamp,
and hold it through the unchanged filesystem effect/error. Identity/protection or
lease refusal occurs before effects, without permission relaxation. Scan start/commit
briefly take SH, never across traversal. Physical worktree removal implements the
same bounded primitive after its existing proof checks; registration-only and origin
operations are unchanged. This is no mutation bus, report consumer, new frontend
refresh API or deletion authority. Original partial/lost outcomes stay independent.
Workspace container deletes additionally use fixed-depth descriptor-relative
`storage_change/inventory.rs` notification beneath EX on the target container;
compatible samples and descendant owners acquire outer-to-inner SH ancestors.
Discovery charges at most 4,096 entries/EOF, 2 MiB root paths, 4,096-byte paths
and 10 cooperative seconds, with at most three retained lock descriptors. A bound,
unsafe/replaced/device/protection or busy notification refuses before content
effects; already-written metadata hints are not deletion success. No list of all
names or recursive content scan is retained. Original post-admission filesystem
errors stay unchanged; new notification refusals are intentional behavior.
Root/immediate-child external changes converge through normal opportunities;
arbitrary deeper external changes retain lifecycle refresh. See the exact
[cost and boundary contract](workspace-browsing.md#files-storage-estimates-t1512).

Scratch display recognizes only opened physical `tmp/Edddd/Tdddd/disposable`
directories within the admitted tmp traversal, independently of registrations,
recovery holds or deletion eligibility. Other scratches is the complement;
shared blocks prefer Disposable over Other after earlier non-scratch categories.
The worker no longer calls Python's category proof. The legacy read-only
[proof operation](app-operations.md#storage-proof-observation-t1512) retains its
unchanged deletion-proof meaning for compatibility, not display membership.
[Scope, limits and UI ownership](workspace-browsing.md#files-storage-estimates-t1512)
own accounting and transient sample compatibility. Source delivery neither installs a compatible runtime nor grants
cleanup, category adoption or operator-app control.

## Read-only Git inspection (T0981)

Static wiring remains `lib.rs` → `git_ops` / `git_image` → application
`git_inspection`. Domain owns the existing serde result values (same camelCase,
null fields and image tagged union), porcelain parsing, labels, URL normalization
and binary text rejection. There is no duplicate transport DTO or shell-runner
port in the core.

- `GitCatalog` supplies canonical candidate identities and the bounded native
  scan. `NativeCatalog` takes explicit configured repository/worktree roots;
  shallow discovery and canonical deduplication remain native filesystem/Git
  mechanisms, including legacy worktree discovery and exclusion of legacy clones.
  The unchanged eight-thread Rayon pool calls `inspect_candidate` for each root.
  Application owns branch/upstream/divergence sequencing, result assembly,
  changed-only filtering and final case-insensitive basename sorting. Changed-only
  inventories suppress unreadable roots; complete inventories fail with the
  existing root-specific error. Clean divergence is retained only for control roots.
- `GitPaths` admits each request before root/content reads. `GitDiffRead` exposes
  HEAD bytes, current file observations and origin/branch, not arbitrary commands.
  Missing HEAD or unsuccessful `git show` is `None`; spawn failure is an error.
  Working reads require a repository and regular file, preserve the existing
  size check and reject NUL/non-UTF8 content. HEAD text remains historically
  unbounded; this structural change does not silently add a new limit.
- `GitImageRead` distinguishes missing working files from present unreadable
  files. Only missing files fall back to HEAD. Native raster decoding, MIME/base64,
  8 MiB bounded reads, 8192-side/16M-pixel/64 MiB decode bounds and immutable blob
  identity/child kill-and-wait stay in `git_image`. No arbitrary file URL escapes
  the adapter. Fallback messages/source tags and partial failure behavior remain.
- Canonical admission, existing-ancestor resolution and configured roots stay
  outer and are re-observed per request. No expanded root or cached permission,
  sync invocation, new lock, environment/command argument or mutation authority
  is introduced. Status may refresh incidental Git metadata, but refs, index
  entries and authored bytes must not change.

### Evidence, local reasoning and coexistence

The existing native Git and raster fixtures remain connected. Added
`test_inspection_story_preserves_refs_index_and_authored_bytes` runs actual command
entrypoints against control/clone/real Git worktree fixtures, checks exact serialized
fields, modified/deleted/missing/binary/oversized results and before/after refs,
HEAD, staged entries and authored bytes. Raster fixtures preserve HEAD/index bytes
across deleted-image reads. Core tests supplement them with absent upstream,
unavailable Git, admission refusal, detached URL and exact serialized image/status
outcomes. Existing expectations were not weakened or replaced by mocks.

Question: “Why is HEAD content missing for a deleted file?” Before, this required
following the command into mixed admission/root/process/text code in `git_ops`.
Now `git_inspection::read_head` shows the missing-root/unsuccessful-show/UTF8
outcomes, and the core exceptional-flow test runs without Tauri or real Git.
The connected story proves a tracked deletion still returns its committed content;
only an absent blob returns `None`. Exact OS/Git stderr and canonical admission
still require `NativeDiff` plus the existing path helpers. The catalog's native
parallel callback is an explicit indirection cost, not a claim of faster execution.

Removed native status assembly/filtering, text policy, parser, URL-normalizer and
sort-key copies after command/caller checks. `collect_git_changes` remains only
for the manual commit adapter's change count and uses the single domain parser;
it remains a real observation helper, not a duplicate use case. Shared `current_branch`, `run_git`, root admission
and discovery helpers stay native; their real sync/inspection callers prevent
blind deletion. The workspace scanner's current-user Git config reader is
outer-only (no inner policy worth extracting), not an unfinished inspection API.

T0981 added inventory (paths relative to src-tauri/src):

- `git_ops/inspection.rs`.
- `../crates/pivan-domain/src/git_inspection.rs`.
- `../crates/pivan-application/src/git_inspection.rs`.
- `../crates/pivan-application/src/git_inspection/tests.rs`.

## Git synchronization execution (T0982)

T1264 adds the outer Git-local `src/git_background.rs` selected-workspace owner:
one condition-variable worker, bounded hint/deadline state, and read-only
`get_workspace_git_background` / `workspace-git-background` snapshots. Native
workspace startup/selection/clear/reset and preference get/set reconcile the owner;
renderer subscription lifecycle never starts or stops Git. The development opt-in
matches Vite's explicit flag. Background cleanup and pull each retain the existing
Git mutex/resource lease and recheck generation/root/preference after waiting.
Already admitted cleanup may complete after Off; obsolete pull and publication are
denied. Explicit cleanup/turn-done requests retain shared native attempt/running
facts without gaining a cooldown. Scheduling stays outer; the inner application
Git algorithms, operational eligibility, retry/recovery and partial effects below
are unchanged. Native scheduler/lifecycle tests and connected local-bare-remote
fixtures in `git_ops.rs` prove this seam independently of frontend callbacks.

Static wiring: unchanged `lib.rs` commands → `git_ops` native admission →
application `git_sync::{execution, manual}` → `git_ops/sync.rs::NativeSync`.
Native sync retains `GIT_SYNC_LOCK`, selected-root lookup and the resource lease
around the **entire** synchronous use case. Manual commits share that same app-local
mutex through their mutation interval, releasing it before pinned response reads.
T1533 adds the helper-shared Git-common-directory creation-mutation flock around
native managed mutations, with root/preference/generation revalidation after waiting.
Background work skips a busy owner; manual/interactive acquisition stays bounded.
The pending-publication child acquires the flock itself under the native mutex, so
native admission must not also hold that flock across the child call. Kernel
release on crash/cancellation never requires unlinking a lock. This is narrow
managed mutation exclusion, not new permission, a general queue or a change to
whole-index sync policy; unmanaged Git still needs existing interference guards. No Tauri,
process, filesystem, runtime environment or lease implementation leaks inward.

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
  stage ordering. It consumes the pilot's distinct pending/local-ahead policy.
  Native Git argument construction, two-tip diff interpretation, status-only
  file evidence and process/error conversion retain their original behavior.
- Mixed authored/generated conflicts refuse **before** checkout, regeneration
  or staging. Generated recovery still restores upstream inputs before resolving
  checklist targets; a missing checklist can therefore leave that partial
  restore. After regeneration, only existing generated targets pass the marker
  guard before staging. Unsafe/failing rebase repair aborts best-effort; failure
  to abort does not replace the original error. No new rollback is implied.
- Main operational alignment re-reads requested status after fetch/alignment.
  Manual selected commits use path-limited commit argv and preserve unrelated
  staged entries. Native operational commits retain their historical whole-index
  commit behavior after staging eligible paths; this refactor does not promise
  selected-only commit semantics for that path. Dirty authored files are not
  newly staged. Manual all commits intentionally stage all admitted repo changes.
- Existing String results, warnings, no-ops and failure formatting stay exact.
  A successful warning/refusal is still not a successful mutation. Partial
  fetch/index/restore/commit effects remain observable if a later step fails.
  No retry count, scheduler, permission, cleanup, timeout or wire shape changes.

### Evidence, local reasoning and remaining indirection

All 76 baseline real-Git fixtures retain their expectations. Additional native
stories prove a real pre-commit failure releases mutex/admission while retaining
only the already-staged operational edit, then retries successfully to a local
bare remote; manual-all response/no-op parity; and selected commit exact paths,
remote ref equality and unchanged unrelated staged entries. Existing real hooks
prove post-fetch branch rechecks; generated/mixed conflicts, orphan locks,
marker failures and unsafe-ahead refusals remain connected adapter evidence.

Core ordered-effect tests inject fetch, push, pull, abort, generation, marker and
continuation failures. They prove bounded retries, refusal before destructive
recovery, re-observation before stage and permitted partial effects without Tauri
or Git. These are safety ordering tests, not replacements for native fixtures.

Question: “Why cannot mixed authored/generated conflicts auto-resolve?” Before,
one followed the native entrypoint through retry, conflict classification,
regeneration and marker/staging functions amid process/filesystem details. Now
`execution::resolve_generated_summary_conflict_set` and its caller show the
classification/refusal/abort sequence with core-only failure tests. Domain
eligibility remains the single policy source. Exact OS/Git errors, status-only
conflict parsing, lease admission and helper behavior still require the native
adapter and connected tests. The three port roles add explicit indirection; no
speed metric or atomicity improvement is claimed.

Removed production copies of retry/recovery/selection/alignment and the
`is_harness_path` forwarding function after native registration and caller checks.
The seven `sync_test_bindings` functions and test-only allowlist import preserve
existing real fixtures, not a production forwarding stack. Existing command
composition wrappers retain leases; T0990 reconciles final composition. Shared
Git/root/status/diff helpers have real inspection or mutation callers and remain
native. No temporary production adapter requires a future migration.

T0982 added inventory (paths relative to src-tauri/src):

- `git_ops/sync.rs`.
- `../crates/pivan-application/src/git_sync/execution.rs`.
- `../crates/pivan-application/src/git_sync/execution/tests.rs`.
- `../crates/pivan-application/src/git_sync/manual.rs`.
- `../crates/pivan-application/src/git_sync/manual/tests.rs`.

### Consumer bounds without new ports (T1021)

T1021 narrows existing bounds, **not** the native adapter or Git policy. The
consumer audit found 21 effect-taking functions in `execution.rs`, all requiring
`SyncEffects` (35 methods: 25 Git, 7 summary, 3 workspace-path operations).
The following matrix includes transitive requirements; pure formatting/path
helpers take no port. `G` = `GitMutation`, `S` = `SummaryWorkspace`,
`W` = `WorkspacePaths`.

| Consumer                                                                                                                            | Required operations (including callees) / effects                                                                                                     | Bound after refinement |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `sync_pull_rebase`                                                                                                                  | Resolve root, fetch, fresh facts/status, classify ahead, fast-forward or retry/recover                                                                | `SyncEffects`          |
| `commit_and_push_workspace`                                                                                                         | Resolve/map pending paths, status/lock filtering, branch observation, stage/commit, align/push/recover                                                | `SyncEffects`          |
| `commit_and_push_harness_changes`                                                                                                   | Resolve root, status/lock filtering, operational alignment/commit/push                                                                                | `SyncEffects`          |
| `sync_selected_paths_from_feature_branch`, `sync_operational_state_paths_to_main`, `sync_operational_state_paths_from_primary_main` | Operational selection includes W lock filtering; alignment/retry includes G and S                                                                     | `SyncEffects`          |
| `is_dirty_regenerable_generated_summary_path`                                                                                       | `epic_status_dirty_diff_is_status_only`; observation only                                                                                             | G                      |
| `classify_local_ahead_commits`, `is_operational_local_ahead_path`                                                                   | `unpushed_commit_count`, `local_ahead_paths`, `epic_status_commit_diff_is_status_only` (last helper needs only the last operation); lazy observations | G                      |
| `commit_selected_workspace_paths`                                                                                                   | `git_add_paths`, `has_staged_changes`, `sync_commit_message`, `commit_index`; stage/whole-index commit, not manual selected commit                    | G                      |
| `selected_pending_workspace_sync_paths`, `selected_requested_operational_paths`                                                     | `workspace_status_lines`, `filter_task_locks_without_root_checklist`; observations only                                                               | G + W                  |
| `regenerate_generated_summary_paths`                                                                                                | `epics_with_tasks`, `first_task_id_for_epic`, `task_ids_for_epic`, `run_sync_progress`; discovers and writes generated summaries                      | S                      |
| `classify_generated_conflicts`                                                                                                      | `epic_status_conflict_slug`; observes conflict evidence                                                                                               | S                      |
| `build_generated_sync_targets`                                                                                                      | `epics_with_tasks`, `first_task_id_for_epic`, `task_ids_for_epic`; checklist discovery only                                                           | S                      |
| `resolve_dirty_generated_summary_fast_forward`                                                                                      | Remote paths/status-only evidence, checkout HEAD, fast-forward, summary regeneration; partial restore allowed                                         | G + S                  |
| `align_primary_main_to_origin_preserving_worktree`                                                                                  | Branch/fetch/ahead/tip/status observations, fast-forward/dirty recovery                                                                               | G + S                  |
| `push_workspace_commits`, `push_with_rebase_retry`                                                                                  | Unpushed count (first helper), push/fetch/pull/abort and generated rebase recovery                                                                    | G + S                  |
| `resolve_generated_summary_rebase_conflicts`                                                                                        | Rebase/unmerged observations, conflict-set recovery, continue/skip                                                                                    | G + S                  |
| `resolve_generated_summary_conflict_set`                                                                                            | S classification/targets/regeneration/existence/markers, G checkout-ours/stage/unmerged observations                                                  | G + S                  |

Fifteen consumers no longer require the complete bundle: three require 7 summary
methods rather than 35, four require 25 Git methods, two require 28 Git/path
methods, and six require 32 Git/summary methods. Six outer orchestration functions
legitimately retain all roles. No methods, traits, forwarding adapters, associated
types or runtime lookups are added. `NativeSync` and its implementations remain
unchanged; the existing ordered script fixture still exercises full orchestration.
Summary-only test implementations compile and exercise classification, target
building and regeneration without any Git or workspace-path implementation.

Rejected alternatives: a trait per observation would spread one native adapter
across many tiny contracts; splitting every Git observation from every mutation
would force coordinated edits to the 25-method native/test implementations,
while retry/alignment still require both. The existing roles already remove
unrelated subsystems from these helpers. `SummaryWorkspace` still includes a
regeneration effect and `GitMutation` still includes observations: these bounds
are **not read-only security capabilities**. Further segregation needs its own
consumer evidence, not a claim that observations confer permission.

For a target-discovery error, start at `build_generated_sync_targets` and the seven
summary operations; neither Git process argv nor root/pending-path mapping is a
required dependency now. Native checklist discovery still requires connected
fixtures. For unsafe-ahead refusal, read `classify_local_ahead_commits`, domain
path policy, and native two-tip diff behavior; do not infer a new authorization or
atomicity guarantee from a narrower Rust bound. Existing real-Git stories in
`git_ops.rs` (including T1013's consolidated staged-state/unsafe-ahead story) and
core ordered-effect tests retain refusal, retry, partial-effect and lease coverage.
No file ownership or dependency edge changes require an inventory update.

## Runtime readiness and operational adapters (T0983)

Static wiring remains `lib.rs` → `prerequisite_ops::{NativePrerequisites,
NativePiReadiness}` → application `readiness` → focused native probes. Shared
report/diagnostic serde values and pure compatibility/report evaluation live in
domain `readiness`; there is no second transport DTO. Native `PiCommandSpec`
remains opaque to the use case; only source/path report identity enters policy.

- `PiReadinessProbes` supplies diagnostic observations, global selected-model
  settings, runtime resolution, version, catalog and non-refreshing auth checks.
  Application preserves the lazy order: diagnostics/settings, resolve, version,
  RPC, then auth only for an unambiguous selected model. Missing runtime, failed
  version and failed RPC return before later probes. Catalog entries never prove
  credentials; zero models, missing default and auth refusal retain their distinct
  reports. No provider refresh, credential read or installer capability is exposed.
- `PrerequisiteProbes` composes the existing bounded native checks in the same
  order (SSH/auth before Git), while report order remains Git/access/SSH/keychain/
  gh/runtime/system Pi/Python/Node/npm/template/validation. Either SSH or gh auth
  can satisfy transport readiness. Probe-specific path/OS diagnostics and scaffold
  drift presentation stay outer; pure Git/SSH/keychain/Python/Node/npm evaluation,
  final readiness and setup-log aggregation have one domain owner.
- `exec_env`, `managed_git_tools`, `managed_python`, `pi_runtime`,
  `runtime_cli_tools`, `harness_runtime` and `diagnostic_probe` remain concrete
  outer adapters. They own executable discovery, exact managed selection, process
  environments, package paths, filesystem identities/cache and authorized temporary
  wrapper materialization. Git/gh minimum/fallback policy remains embedded Python
  owned, not copied into Rust. An invalid explicit managed Python selection fails
  with repair guidance rather than silently using PATH Python; Git/gh still permit
  only the existing validated compatible fallback. No limits/minimums change.
- `app_operations::Operation` remains the typed, allowlisted native transport for
  v1 requests. JSON decoding/correlation, operation/effect validation, output bounds,
  deadlines, process groups and retention parent-stream ownership stay outer.
  Domain `readiness::validation::ValidationEvaluation` interprets only the observed
  exit code and diagnostic strings: completed transport with nonzero validation
  is failure, retaining the exact 4000-character error tail. Cancellation/timeout
  still report uncertain effects; callers must reconcile, not blindly retry.
  Other capability ports already consume this adapter (for example Git summary
  regeneration); no universal subprocess interface or legacy CLI fallback is added.

### Evidence, local reasoning and coexistence

All 25 original native readiness tests retain their expectations. Two connected
fixtures in `prerequisite_ops/readiness_tests.rs` exercise actual selected fake Pi,
version/RPC/auth/report wiring and actual v1 validation transport. They protect
settings/auth/workspace bytes while changing only fixture executable availability
or response. Existing managed-tool, environment and runtime fixtures remain; app
transport tests additionally protect oversized output and nonzero evaluation versus
successful transport, alongside retained timeout/cancellation/parent-stream tests.
Core-only tests exercise missing/version/RPC/auth failures, lazy target selection,
probe/report order, serialization fields/nulls, compatibility and bounded failure
text. These supplement real native wiring rather than replacing it with mocks.

Question: “Why does an invalid managed tool not silently fall back?” Before, one
had to follow readiness/About into the command-domain Python predicate, executable
selection and managed launcher. Now Python compatibility is readable/testable in
`readiness::evaluate_managed_python` and the same predicate is consumed directly by
About and readiness. Native exact selection and `managed_python::owned_command`
still explain execution refusal; Git/gh fallback still requires the Python-owned
selector and existing adapter tests. This is intentionally not a new Rust policy
copy. Application probes make aggregation and early exits locally testable, but
OS errors, runtime selection and generated wrappers still require adapter reading;
no artificial timing improvement is claimed.

Removed native compatibility/readiness/aggregation copies and the unused native
Python version constant after caller checks. Report/diagnostic re-exports preserve
existing composition imports without duplicate types; T0990 reconciles those
imports. Existing discovery and helper adapters are permanent outer owners, not
unfinished temporary layers. Auth/RPC JSON decoding remains native. The remaining
explicit setup-git confirmation/mutation stays in its native command and is not
reachable through either read-only probe contract.

T0983 added inventory (paths relative to src-tauri/src):

- `prerequisite_ops/readiness_tests.rs`.
- `../crates/pivan-domain/src/readiness.rs`, `../crates/pivan-domain/src/readiness/validation.rs`.
- `../crates/pivan-application/src/readiness.rs`, `../crates/pivan-application/src/readiness/tests.rs`.

## Persisted Pi history, settings, attachments and diffs (T0984)

Static wiring: unchanged `lib.rs` commands and file-only RPC interception delegate
straight to `pi_history` / `pi_attachments`, then application `pi_history` storage
capabilities. Live `pi_rpc_ops` consumes the same native prompt-image reader and
shared `pi_protocol` decoding. No production forwarding API remains in the live
module. Shared serde values retain their original fields, nulls and omissions.

- `HistoryRead` opens a read-only `HistoryCursor`. Application owns stop-message
  inclusion, final tail bounding and hydration selection. Native cursor preserves
  physical line numbers while skipping malformed/unreadable/unsupported records;
  it projects the matching record or indexes only prior assistant tool calls.
  Hydration intentionally matches line number **or** message ID, then checks type,
  tool ID and optional block index. A stale line may win over a different ID;
  this remains legacy output behavior, not a newly strengthened output guarantee.
  Operator hydration instead requires every supplied line/message fact to agree;
  a stale line cannot override the saved user-message ID. User projection includes
  a reference and SHA-256 of the displayed text after attachment-context redaction.
  The additive `operatorEntries` companion contains compact user references before
  the normal tail, preserving order without returning their full bodies. Zero-entry
  reads leave that companion empty. The typed frontend adapter prepends those compact
  records to the tail; default output/body windows are unchanged. Open
  errors propagate; missing/unsupported target errors and zero-entry bounds stay
  exact. The additive `editEntries` reply companion preserves successful correlated
  edit/write pairs and their original prompt context independently of the transcript
  tail for selected-resume Cockpit reconstruction. The additive `savedSettings` companion projects only provider-qualified model and thinking facts along the reopened last-entry parent chain, not an unrelated physical branch. It retains no transcript bodies, honors the same stop boundary, treats settings-only history as absent and never rewrites original bytes; Pi still owns runtime context, authentication and restoration. Callers capture it before startup can append fallback choices. It uses the same normalized facts
  and stop-message boundary, excludes failed/unfinished calls and unrelated bodies,
  and never reads today's files/Git as historical evidence. It is not a second store
  or an unbounded transcript view. There is no event emitter, live state, process or
  sync capability.
- `SessionCatalog` keeps the legacy list/name/history readers separate from the
  New AI Session picker. Legacy blank queries/name lookup still take at most 30
  candidates before transcript metadata reads. Picker discovery instead uses
  `pi_history/catalog.rs` durable records; it has no summary LRU or transcript
  fingerprint/name invalidation. Complete records let browse/search/pages/Retry
  and fresh processes open zero transcript contents. An absent record alone triggers
  full extraction of that session and durable repair, including for old live writers. Regular-file enumeration/stat
  under `HOME/.pi/agent/sessions` admits availability and filesystem-mtime recency;
  explicit external Pi files do not expand that discovery scope. Both browse and
  search preserve descending mtime/exact-path order, with visible timestamps meaning
  filesystem activity, not precise transcript event time. Query, ordered membership
  and displayed catalog facts bind 100-row continuations; changed views refuse with
  Retry instead of duplicating/losing files. Names, full paths, header IDs and filename
  run IDs retain trimmed case-insensitive literal matching and distinct exact paths.
  Selected Resume still reads its explicit file and never resolves a row by name.

  Cross-language schema v1 lives at
  `HOME/.pi/agent/pivan-session-catalog-v1/records/<sha256(exact UTF-8 absolute path)>.json`.
  HOME deliberately agrees with native `pi_agent_dir`, independently of
  `PI_CODING_AGENT_DIR`. Fields are `schemaVersion`, `path`, nullable `sessionId`,
  nullable authoritative `name` (null clears), bounded human/filename `fallback`,
  and nullable factual `cwd`. Records contain no messages, authority or append offsets.
  Native validates schema, key/path and regular bounded files for each discovered
  history. Invalid existing records remain errors, not absent-record recovery;
  unrelated catalog-only bytes are neither enumerated nor used to authorize IO.

  Each missing record streams only its own full legacy history to recover late names,
  explicit clears and existing user/image/filename fallbacks without rewriting bytes.
  Unique same-directory temps are synced then hard-linked create-only; resolution
  reloads the validated winner, so a racing live atomic replacement takes precedence.
  Successful records are durable progress reused on Retry and across processes.
  Cancellation, changed/unreadable input, unsupported versions and failed publication
  remain truthful errors. No runtime bulk-import/completion marker, startup migration,
  recurring reconciliation, shared registry or reverse migration exists; old marker
  bytes are ignored and left untouched. Older/external writers' new missing records
  are repaired, but complete records are never freshness-checked on conversation
  append. A failed live name replacement can leave a stale name until a later
  successful rename. Source delivery does not install this behavior in older apps.

  `pi_history/picker.rs` retains scoped native generation/gate admission, and the
  frontend retains one active/one latest pending request with debounce and stale
  guards. Development builds emit one non-secret read-accounting line per picker
  request (actual missing-record extraction opens/bytes/result); production builds omit it. Omitted
  picker arguments retain necessary legacy behavior.

- `pi_session_grouping` owns optional display-only epic/type sidecars under Pi's local
  agent directory, separately from raw JSONL, measurements and settings. Bounded
  regular-file reads validate workspace/path/header/device/inode and current epic
  membership; atomic writes serialize by directory-inode lock and monotonic native
  association generation. Native live context and correlated saved-path observations
  capture known associations, revoking inherited context on identity change/close.
  The exact-history transport adds an optional `savedEpicGrouping` companion; failures
  retain bounded diagnostics and never block otherwise valid history. T1714 adds the
  four-value display category through a separate optional startup input, never shell
  context or Start authority. V2 records read/upgrade eligible v1 epic-only facts;
  absent type knowledge preserves known values, including explicit ordinary. Strict
  old v1 writers refuse v2 before replacement, rather than erasing newer facts. No
  task, permission-bearing launch role, prompt, credentials or execution consent is
  stored or restored. Old histories are not bulk migrated; unknown types stay unknown.
  See [launch placement and compatibility](session-launch-workflows.md#public-contracts-and-single-owners).
- `SettingsStore` retains one resolved global settings path per operation. App
  Settings exposes only six typed boolean controls through session-independent
  snapshot/write commands (T1261). Domain maps canonical nested Pi keys and rejects
  malformed/non-object/wrong-type content; unknown keys, siblings and model/thinking
  defaults remain unchanged. Native holds Pi's `settings.json.lock` directory for
  the complete read/modify/write, never steals a busy lock, and publishes a synced
  same-directory temporary by atomic rename with preserved permissions. Only a
  genuinely missing regular file starts empty; uncertain reads and failed writes
  surface errors. Legacy permissive writer behavior remains test-only native
  characterization, not the App Settings path. Direct and legacy thinking commands
  go to live RPC, preserving IDs and genuine failures, without settings-file writes.
- `AttachmentStorage` exposes opaque decoded images and byte-size observations;
  bytes/base64, filesystem, PID/time IDs and canonical containment remain native.
  Application checks supported MIME before decode, then empty/50 MiB bounds before
  creation. Names are trimmed and MIME spelling retained. Deletion revalidates
  the no-follow temp root; missing paths return false, foreign existing paths
  fail without deletion. Only the native-selected OS base resolves aliases; the
  app-owned child is pinned and verified before canonical paths are advertised.
  Untrusted source components are opened no-follow, not canonicalized into trust.
  Generated writes and session cleanup are descriptor-relative; see the
  [screenshot path contract](session-launch-workflows.md#screenshot-intake).
  Send-time reread/50 MiB bounds remain native and shared
  with live prompt sending. Temp writes now create exclusively and remove partial writes.
  T1383 ordinary prompt batches reuse the validated guided image-copy primitive;
  native lifetime owns sources while domain formatting supplies bounded JSON source
  context. Exact complete-context projection keeps UI history/catalog human-only
  without rewriting raw transcripts or changing original operator-input recording.
- `pi_rpc_diff` decodes raw Pi argument aliases and numbered diff lines only.
  Domain `pi_history::diff` projects normalized replacements/hunk lines, preserving
  Unicode byte caps, null ranges, line order and truthful provenance. Tool-result
  hunk context is never presented as full-file snapshots. `pi_protocol` retains
  shared raw content/tool/error decoding and diagnostic redaction, including
  selected-workspace resolution for relative tool paths. Neither adapter emits
  events. Command discovery stays outer-only: shallow `.agents/commands/*.md`,
  first H1, unchanged native order and ignored legacy `.claude` commands.

### Evidence, local reasoning and coexistence

Existing filesystem history/settings/catalog tests moved intact to
`pi_history/tests.rs`; cross-live/history and send-prompt tests stay at their
original connected boundary. Four pure hunk tests moved to domain, while native
wire/serialized parity tests remain in `pi_rpc_diff`. New connected
`pi_history/story_tests.rs` lists/resolves/loads/hydrates a malformed+failed+recovered
fixture, checks truthful diff JSON and unchanged transcript bytes, preserves
unknown settings, and proves image create/delete cannot remove foreign files.
Non-object/malformed settings and failed writes preserve baseline semantics.
Core use-case tests supplement these with read/write errors, hydration identity,
zero/tail bounds, lazy catalog metadata and opaque-image rejection/size limits.
No existing behavioral expectation was weakened to accommodate the extraction.

Question: “Why does a recovered historical failure not become a current failure?”
Before, command tracing entered the mixed live/history `pi_rpc_ops` module and
required distinguishing its event emitter from transcript reconstruction. Now
`lib.rs` → `pi_history` → application `load_session_activity` exposes only retained
entries through a read-only cursor; no settlement or sync port exists. Native
`append_assistant_activity` produces a retained status entry, not a live error.
Core tests prove the orchestration; connected fixtures retain real parsing and
filesystem evidence. Exact raw-provider decoding still needs `pi_protocol`, and
frontend current-failure reconciliation remains frontend-owned. The cursor adds
indirection but separates effect authority; no timing improvement is claimed.

No temporary production adapters were added. Native type re-exports preserve
composition imports without duplicate models; T0990 reconciles final composition.
T0985 owns the remaining live state machine and consumes shared protocol/image
adapters rather than copying them. The ratchet rejects native copies of migrated
policy and live/sync imports in persisted adapters. Core explicitly permits only
qualified `serde_json::json!` value construction; bare/foreign macros and effects
inside macro arguments remain rejected by fixtures.

T0984 added inventory (paths relative to src-tauri/src):

- `pi_history.rs`, `pi_attachments.rs`, `pi_protocol.rs`, `pi_history/tests.rs`, `pi_history/story_tests.rs`.
- `../crates/pivan-domain/src/pi_history/mod.rs`, `../crates/pivan-domain/src/pi_history/settings.rs`, `../crates/pivan-domain/src/pi_history/attachments.rs`, `../crates/pivan-domain/src/pi_history/diff.rs`.
- `../crates/pivan-application/src/pi_history/mod.rs`, `../crates/pivan-application/src/pi_history/settings.rs`, `../crates/pivan-application/src/pi_history/attachments.rs`, `../crates/pivan-application/src/pi_history/tests.rs`.

## Live Pi lifecycle (T0985)

Static wiring: `lib.rs` retains the registered start/send/abort/close commands.
`pi_rpc_ops.rs` supplies native startup, process installation, command-channel and
live-stream adapters to application `pi_live::{start, install, send, run}`.
Domain `pi_live` owns normalized event values, command intent and the existing
256-byte tool-argument accumulation/final-argument precedence. No Tauri, process,
filesystem, thread or lock type enters the application contracts.

- **Startup:** the native entrypoint resolves the selected workspace and checks
  existing worker authority before admission. Application holds opaque admission
  through runtime/guard/channel/shell-context preparation, launch and installation;
  it then transfers the lease and channels into the registered session. Preparation
  and launch errors return unchanged and drop the lease. Native launch retains
  task-start/successor authority checks around the actual spawn, process-group
  recording, and kill/wait on failed ownership recording. No new retry or authority
  cache is introduced. Shell context keys and late source-context reload stay native.
  Each spawned GUI Pi process receives the compiled questionnaire clarification
  asset alongside the skill-context append, not as a user prompt or terminal policy.
- **Installation:** application captures native pipes, registers, then starts
  workers. Registration failure kills/waits only the newly owned child. The same
  stderr and stdout threads, 500 ms initial-prompt sender and session-map lock
  scopes remain. Lease/channel attachment still occurs after worker startup; this
  structural change does not claim to fix that existing race or change ordering.
- **Command acceptance:** native `pi_live/commands.rs` classifies wire intent and
  encodes the existing aliases. Application cancels successor evidence best-effort
  before abort/identity change; identity changes invalidate start then creation
  channels with unchanged error propagation before write. Writes return transport
  success, never run completion. Pi and the frontend retain active-prompt rejection
  and current-failure reconciliation. Dedicated answer/abort writers and close
  signalling remain native mechanisms with their distinct legacy error strings.
- **Stream:** native `pi_live/wire.rs` decodes LF/CRLF JSONL, blank/skipped records,
  diagnostics and correlation. Application receives events/skip/EOF/read errors,
  publishes facts in order and owns running/error/idle statuses. Only
  `AgentSettled` publishes done then idle and settles channels normally;
  `AgentEnd`, assistant failure, retry, compaction and command responses do not.
  Explicit transport errors publish error then error status and cancel channels.
  Failed start-channel settlement does not suppress successor settlement; each
  retains its original diagnostic. EOF observes registration/exit, publishes any
  unexpected-exit failure then disconnected, removes the handle and kills/waits.
  Read errors retain their distinct error/remove/stop sequence without inventing
  a disconnected event. Removed sessions suppress unexpected-EOF errors.
- **Projection:** native `pi_live/events.rs` owns Tauri names, payload omission,
  response mapping, sanitized diagnostics and real file preimage/diff effects.
  The stream adapter owns per-worker accumulators/pending edits; domain handles
  byte thresholds and authoritative final arguments. Event delivery remains
  best-effort; failed delivery cannot acquire task authority or change cleanup.
  The adapter has no navigation, launch or channel-settlement capability.
- **Optional subscription provider (T1716):** the native `claude_code_subscription`
  adapter owns only atomic app-wide enable storage and one startup passive CLI-presence
  observation with explicit unavailable-only Recheck. Future live processes append the
  exact pinned bundled extension only while enabled, preserving `--no-extensions`,
  the guard/catalog/skills and all task admission. A bounded native-only catalog helper
  uses Pi's exact loader/ModelRuntime and allows network refresh only for that provider,
  preserving unrelated offline metadata/auth and explicit PI_OFFLINE. Failed provider
  discovery retains unrelated choices with an honest diagnostic. Auth metadata uses
  the same resource without model-network refresh and exposes CLI-owned login/logout,
  never a new credential flow. [Integration](claude-code-subscription.md) owns behavior,
  privacy/billing limits and proof boundaries; no upstream transport fork or Pi upgrade.
- **Catalog producer:** the separately materialized `pivanSessionCatalog.ts` is
  explicitly loaded alongside the boundary runtime and skills while `--no-extensions`
  continues disabling user discovery. It observes Pi `session_start` and
  `session_info_changed`, reads current Pi identity/name facts and atomically replaces
  one complete per-path record using a unique same-directory temporary. Ephemeral
  sessions without a file publish nothing. A new unnamed session captures its first
  usable user fallback once from in-memory facts; later conversation appends do not
  rewrite names. Name clear cannot revive an old explicit name. Write failure is
  nonfatal and bounded stderr/UI diagnostics retain the last complete record; a later
  successful rename updates it. There are no timers, retry queue, on-resume comparison
  or freshness guarantees. This producer neither renames Pi nor restores task authority.
- **Resources:** idle still retains admission. Explicit close removes the handle,
  invalidates channels/signals the child and removes numeric cockpit registration;
  Drop removes shell context, managed-Python shim and session-owned image copies.
  Ordinary prompt batches survive composer cleanup, later turns and uncertain writes;
  identity-change invalidation drops ordinary and guided sources before transport.
  Exact guided initial staged references reuse their existing manifest without another
  staging pass. No cleanup follows retained task destinations. Historical process-group
  receipts remain for retention safety. `session_id_ops.rs` stays outer-only:
  atomic allocation/map locking has no independent policy to extract.
  `tool_boundary_guard.rs` owns each live session’s independent atomic config file
  (T1486). Preparation initializes enabled before spawn; installation attaches its
  lifetime to the exact handle before worker startup/initial prompt. Targeted
  read/set commands resolve only that live string RPC ID; failed publication
  retains the confirmed value. Drop disposes only that session’s temporary directory.
  No app-global preference/hydration, persistence or restart authority remains.
  T1518 adds optional baseline/shadow/strict mode publication on that same exact
  native target. The startup writer publishes an exact-byte effect manifest;
  `tool_boundary_context.rs` owns its native mechanism. The combined materialized
  extension passes an explicit guard closure to the existing Bash delegate after
  spawn-hook effects and before local exec. [Guard contract](tool-boundary-guard.md)
  owns supported syntax, unresolved dynamic bindings, packaging and check/use limits;
  no executor replacement or OS confinement is implied.

Compatibility caveats are deliberately not fixes: missing pipe capture returns
before explicit kill/wait; failed startup does not roll back the numeric cockpit
registration; native projection does not deduplicate duplicate `agent_settled`
records (Pi/frontend own normal one-run reconciliation). Production requests all
three pipes. Tests distinguish these facts from registration-failure cleanup,
normal one-settlement streams and no leaked admission on failed preparation.
No new data schema, resource deletion, provider call or UI intent is authorized.

### Evidence and local reasoning

Before extraction, answering “why does agent_end not settle?” required following
raw mapping, the mixed EventLoopEmitter and stdout channel logic in one native
module. Now domain facts and application `project`/`run` expose terminality and
ordered effects without reading JSON, Tauri or child ownership. Core tests cover
admission failure/transfer, missing pipes/registration failure, acceptance versus
completion, cancellation, settlement failures and distinct EOF/read errors.
The native adapter still must be read for exact framing, error text, scheduling,
lock and file-diff semantics: indirection is explicit, not a claim of eliminating
that complexity or a measured speed improvement.

Existing native protocol/shell/diff/command and `lib.rs` connected tests are
preserved. Added native lifecycle characterization proves real duplicate-child
cleanup and EOF shell-context cleanup. The raw-driver story executes actual native
start/send/abort/close commands through real admission, runtime selection, child
JSONL, application and Tauri delivery: failed preparation releases admission;
stream/retry remains active; rejected prompt preserves correlation; recovery and
abort each settle once; idle retains admission; close removes context/child and
releases admission. Authored bytes and retained transcript reads remain unchanged.
The external driver adds lifecycle/hold scenarios without contacting a provider.

No temporary production forwarders were added. `handle_stdout_line` is retained
only under cfg(test) for unchanged decoder/projection assertions; real production
uses the stream adapter. Native type imports avoid duplicate models. Final
composition reconciliation belongs to T0990. The ratchet rejects outer copies
of normalized event/accumulation policy, UI/channel authority in wire adapters and
channel authority in Tauri projection; Cargo/source guards continue independently.

T0985 added inventory (paths relative to src-tauri/src):

- `pi_live/wire.rs`, `pi_live/commands.rs`, `pi_live/events.rs`, `pi_live/tests.rs`.
- `../crates/pivan-domain/src/pi_live/mod.rs`.
- `../crates/pivan-application/src/pi_live/mod.rs`, `../crates/pivan-application/src/pi_live/tests.rs`.

## Provider authentication (T0986)

Static wiring: the six unchanged registered `pi_auth_ops` commands call application
`pi_auth::{list, login, logout, start_login, respond_prompt, cancel}`. Domain owns
shared serde results and lexical requested-operation IDs. Native `NativeAuth`
implements batch transport and live launch; `PiAuthOperationRegistry` implements
the focused registry. `NativeAuthStream` feeds decoded records to application `run`;
`TauriAuthEvents` delivers the same transient `pi-auth-event` envelope.

- **Authority:** `Login` borrows provider/method/secret only through transport and
  deliberately has no Debug/Serialize. There is no credential repository, filesystem,
  environment, generic process or chat/task-authority capability in the core. Pi's
  adapter-owned `pi_auth_ops/helper.js` retains non-refreshing runtime construction,
  provider/method selection, prompt matching, 90-second timeout and credential writes.
  Logout removes Pi-owned saved credentials; refresh failure is tolerated. Ambient
  environment/models configuration and unrelated provider entries remain untouched.
- **Outcomes:** adapter decoding preserves malformed/unknown line skipping and the
  last batch result. List still reads providers irrespective of helper `ok`, failing
  on malformed providers. Login/logout return `ok=false` with retained events and
  empty provider fields on provider failure; successful malformed provider lists
  default empty. Transport errors remain errors, not successful authentication.
- **Correlation:** requested operation IDs retain ASCII filtering/80-character cap;
  only empty IDs consult the native clock/counter. Registry lookup/clone and removal
  retain existing lock scopes. Wrong/stale prompt IDs are transported unchanged and
  ignored by the helper, not validated against a new Rust prompt cache. Reusing an
  operation ID still replaces the registry entry; no new uniqueness rule is added.
- **Lifetime:** native launch captures pipes, writes initial input, registers and
  spawns stderr/stdout workers in the same order. Application streams events/results,
  then waits and removes the operation; no result emits the existing failure detail.
  EOF and read error retain the same cleanup. Cancellation removes before best-effort
  cancel write/kill and always emits cancelled, including absent IDs. The worker can
  subsequently emit a failure; this refactor adds no deduplication or terminal filter.
  Existing startup partial-failure cleanup and same-ID replacement races are not fixed.
- **Security/output:** actionable URLs remain raw for transient UI handoff; completion
  summaries contain neither URLs nor secrets. Helper sanitization and prompt kinds
  remain unchanged. Existing bounded live stderr/first-line batch stderr fallback is
  preserved, not newly claimed as universally secret-safe. No new diagnostic logging,
  event retention or credential persistence is introduced; provider policy remains Pi's.
  Event-delivery failure does not suppress cleanup.

### Evidence, local reasoning and coexistence

The original seven native auth tests moved intact to `pi_auth_ops/tests.rs`.
`pi_auth_ops/story_tests.rs` adds actual commands, registry, helper subprocess,
application and Tauri delivery with a disposable synthetic ModelRuntime: list,
manual-code/select/text/secret login, stale-ID ignore, logout/re-list retaining
ambient status, unknown provider/redacted errors, concurrent cancellation and
unchanged config/environment/unrelated credentials. Adapter tests exercise real
helper timeout/cancel and malformed child output, cleanup and batch error parity.
Core-only tests protect result defaults, lazy ID generation, registry/write errors,
remove-before-cancel, stream ordering, absent-result failure and lost event delivery.
No existing assertions were weakened or replaced by mock-only evidence.

Isolated app smoke additionally exposed an unchanged frontend response-acknowledgment
race. The operator authorized its narrow correction in this slice: exact prompt
identity and live operation correlation prevent a late write acknowledgment/error
from clearing a newer prompt or overwriting terminal/cancelled state. See
[session interaction](session-interaction.md#auth-response-settlement-t0986).
Rust/helper behavior remains structural; this frontend correction is explicit.

Question: “Why cannot logout remove environment credentials?” Before, command
tracing entered provider policy embedded among child/registry/Tauri coordination.
Now application `logout` exposes only the typed provider request and outcome; its
transport has no arbitrary config deletion capability. The adapter helper remains
necessary to explain Pi's precise storage/refresh behavior, and the connected story
proves ambient status/config survive logout. The extraction makes authority locally
visible without copying SDK policy. Transport/registry/stream ports add explicit
indirection; no faster-runtime or stronger transactionality claim is made.

Native DTO and ID-policy copies are removed; `lib.rs` registrations remain unchanged.
Native result re-exports preserve composition names (T0990 reconciles final imports),
not duplicate models. Helper/process/Tauri adapters are permanent outer owners, not
transitional forwarders. No temporary production adapter needs later removal.

The two JavaScript resources are real Rust `include_str!` consumers, not unused
frontend files. `.knip.json` explicitly declares them as native entrypoints alongside
`src/main.tsx`; no broad ignore or disabled unused-file check is needed. Native tests
execute the helper and copied fixture runtime, preserving their integration evidence.

T0986 added inventory (paths relative to src-tauri/src):

- `pi_auth_ops/tests.rs`, `pi_auth_ops/story_tests.rs`; adapter helper `pi_auth_ops/helper.js`.
- `../crates/pivan-domain/src/pi_auth.rs`.
- `../crates/pivan-application/src/pi_auth/mod.rs`, `../crates/pivan-application/src/pi_auth/tests.rs`.

## Task publication, start and continuation authority (T0987)

Static wiring remains `lib.rs` / `task_start_ops.rs` → native channels and ledger
transactions → application `task_authority::{publication, ready, start, successor}`.
Domain `task_authority` owns the existing strict serde evidence values; no duplicate
wire models, schema changes or persisted permission tokens were introduced.

- **Publication:** application validates schema, registered origin/workspace,
  sequence/time bounds, historical association, canonical path and Git publication
  in the original lazy order. `PublicationRead` exposes only observations. Native
  receipt reads, kernel origin ownership, retention, acknowledgment and projection
  cache stay native. Historical projection never rewrites the immutable receipt or
  its original Git object path. Two separate clock observations remain intentional.
- **Readiness:** only the live consent-gated creation channel calls `ready::verify`.
  It revalidates immutable publication, helper directory-binding digest and chain
  snapshot before approval. T1232 removes packet quality and generated-progress
  admission: optional plan/trace/spec/INDEX are not consumed or hashed. Safe
  checklist/optional supported Kanban, active creator/lifecycle/lock exclusions
  remain mechanical inputs; lint stays separately invoked. Native launch consumers
  share this verifier, not an editorial certificate.
  `PlannerEvidence` exposes that fixed sequence, not generic file writes. Native
  consent is captured once and never restored from retained files; its mutex spans
  verification and outcome persistence. Existing finish semantics remain distinct
  from session-start confirmation; no stronger atomicity is claimed for planner v1.
- **Operator start:** native message registration, live-reference capacity,
  invalidation, request reads and duplicate-attempt ownership stay in `Channel`.
  Application validates native message membership and fresh directory identity,
  applies the explicit start/approve/revoke intent and sequences launch/finish.
  `StartAttempt` is neither Clone nor serializable. The channel mutex spans request
  revalidation, dispatcher identity, helper readiness, in-memory commitment, fsynced
  outcome and spawn. Persistence failure retains in-memory launching state; spawn
  failure retains uncertain memory and the already-written launching evidence,
  exactly as before. Only confirmed target session linkage can finish as started.
- **Successors:** read-only `ChainRead` traversal has no approval, claim or launch
  capability. Application owns pending/claim/verify/begin/finish and final launch
  transitions over borrowed ledger evidence. `SuccessorEvidence` is implemented
  inside the unchanged native flock transaction: declaration/revision, released
  predecessor, exact completion records, fresh target ownership/readiness and final
  dispatcher identity are rechecked before durable commitment and spawn. Its nested
  launch result intentionally permits the transaction to persist uncertain state
  after spawn failure. A failed precondition still aborts the transaction unchanged.
  Native chain approval/registration binds canonical directories and finalizer-tail
  records under the same ledger lock; editable declarations alone grant nothing.
  Legacy v1 edges retain their original declaration-independent checks, never consent
  backfill. Read-only chain discovery is distinct from pending reconciliation, which
  has always retained rejection/registration transitions in the outcome ledger.
- **Outer mechanisms:** `kanban_start.rs` owns exclusive create/fsync/token release;
  `task_resource_fence.rs` owns inode-bound descriptors, flock admission, generation
  and process-group receipts. Neither warrants a duplicate inner lease. Live-session
  access/Tauri dispatch remains outer; no navigation capability enters the core.
  `tool_boundary_guard.rs` remains the app-owned preference-file adapter described
  under T0985, not task-start permission policy.

### Evidence and local reasoning

The pre-extraction and post-extraction native task filter both pass the same 87
connected/adapter tests, including real Git publication objects, actual ready
helper validation, strict shared fixtures, replaced directories, revoked claims,
legacy records, failed finalizer tails, kernel exclusion and commitment-before-spawn.
No original assertion changed. Ten new framework-free use-case tests supplement
these with foreign provenance, declaration-versus-approval, digest/snapshot order,
failed persistence/spawn, exact confirmation, revoked continuation, immutable binding
and replay invariants. They do not replace real provenance/storage adapters.

Question: “Why is a ready task not authorized to launch?” Before, the answer was
spread across receipt/channel I/O, task-start state, successor transaction logic and
spawn checks. Now `ready::verify`, `start::{validate_request, apply_request, launch}`
and `successor::{operation, launch}` expose distinct publication, consent, readiness,
claim, commitment and confirmation stages, testable without Tauri or real helpers.
Native registration, retained-record validation and OS lock/identity failures still
require adapter inspection. Ports add explicit indirection; no speed or stronger
security guarantee is claimed. There is no temporary forwarding stack: command
wrappers and native evidence adapters remain necessary owners. Re-exports preserve
existing composition imports; final import reconciliation belongs to T0990.

T0987 added inventory (paths relative to src-tauri/src):

- `task_created/publication.rs`, `task_start/evidence.rs`, `task_successor/evidence.rs`.
- `../crates/pivan-domain/src/task_authority.rs`, `../crates/pivan-domain/src/task_authority/successor.rs`.
- `../crates/pivan-application/src/task_authority/mod.rs`, `../crates/pivan-application/src/task_authority/publication.rs`, `../crates/pivan-application/src/task_authority/ready.rs`.
- `../crates/pivan-application/src/task_authority/start.rs`, `../crates/pivan-application/src/task_authority/successor.rs`, `../crates/pivan-application/src/task_authority/tests.rs`.

## CI monitoring, local history and retention (T0988)

Static wiring remains the registered `lib.rs` commands → native `ci_monitor_ops`,
`remote_ci_ops`, `local_ci_history` and `task_retention_ops` adapters → separate
application capabilities → domain values/classification. Shared serde values are
moved, not copied; command names, field omission/nulls and JSONL schema-v1 stay exact.

- **Local Check:** `LocalCheck` supplies timestamp, directory observation and the
  explicitly mutating `CheckAndRepair` operation; `Monitor` adds PR reads. Queries
  retain PR-before-Check order and timestamp timing. Missing workspace is unavailable;
  failed helper validation is failed. No PR checks is unknown, never passed. Native
  GitHub executable selection/argv/error formatting and existing unbounded direct
  `gh` wait remain unchanged; this structural task does not invent a timeout.
- **Remote (T1625):** `RemoteEffects` exposes only `observe`; `observe_only`
  validates versioned protected-branch facts without an executor port. Deprecated
  task-count envelope slots stay zero, never branch totals. Python's Git-private
  branch-health store/provider/latest reducer own canonical enrollment, bounded
  definition/ref latest execution reporting and unchanged legacy/frozen facts.
  Normal polling produces no automatic finite certification or separate external
  check/status audit; result-null Task Details is Unassessed. Existing single-revision
  contexts plus empty protection anchors keep strict producer/native/frontend
  summaries aligned without a public root-version migration. Latest workflow green
  is not current-HEAD, job-coverage or delivered-revision proof. Routine observation
  does not mutate/scan historical task alarms after read-only archival seeding.
  Empty/incompatible/contradictory positive proof is unavailable, not forged green.
  Task-history notification candidate/executor/storage and its scheduler callback
  are removed; disk receipts/uncertain effects remain untouched. No snapshot starts
  workers, repairs, merges or changes lifecycle. Legacy inspect/authorized revoke
  and strict inert v1/v2 readers remain; grant/handoff refuse. Checked foreground
  merge/`task-ci-wait`, saved setup and explicit hosted coverage retain independent
  fresh proof gates. Main monitoring is asynchronous. See [monitoring ownership](monitoring-workflows.md).
- **Publication:** local `SnapshotDelivery` checks cancellation once before history
  and emission; history failures remain diagnostic-only and emit failure records the
  original orchestration error. Remote `ObservationDelivery` independently checks
  cancellation and either emits a snapshot or logs suppressed contention. Native
  atomic generation replacement and frontend workspace rejection remain unchanged.
  This is not a new atomic publish/stop guarantee: cancellation after the existing
  check can still race delivery. Neither delivery port can authorize a merge/start.
- **History:** application `record` holds the caller's native recovery lock across
  event creation and `HistoryAppend`. Sequence is consumed before append; failed
  storage neither arms nor clears the per-workspace, per-session latch. Each error
  occurrence is retained; one successful recovery clears it. Restart never infers
  recovery from disk. Canonical identity, app session PID/time, mutex/flock, append
  newline/flush and 30-day filesystem pruning remain native and unchanged. Malformed
  records are classified, not rewritten or deleted.
- **Retention:** the independent `Maintenance` use case receives clock, cancellation,
  stop, wait and sweep collaborators. First open/resume sweep is immediate; subsequent
  sweeps run one hour after completion, independently of Pi and Remote CI. CI/lifecycle
  events, helper deadlines, skips and failures cannot accelerate cleanup. The helper
  owns current canonical status/`Closed at` eligibility and reads one immutable
  installation-wide cleanup policy at sweep admission. Defaults remain six hours for
  physical worktrees/registrations and positively registered disposable scratch;
  seven days for evidence/default/unclassified scratch and associated origin refs.
  `task_cleanup_preferences` owns native validated atomic configuration get/save,
  not scheduler lifecycle. Python inspection uses the same saved configuration.
  Reversed periods expire pinned due siblings without removing an unexpired proven
  disposable allocation/root/registration. Invalid saved policy blocks effects;
  invalid category proof retains ambiguous data. Historical recovery markers remain
  non-authoritative under the category contract, without changing closure age.
  T1459 replaces scheduled Git lifecycle/history/committedness, board corroboration,
  first-observed grace and origin committer-tip clocks with that one owner-written
  instant. Missing/duplicate/malformed/future essential state retains; no automatic
  migration or legacy recovery. Closure ID is optional correlation. The one
  sweep-local current repository/base/feature/physical/alias view protects exact
  current cross-task conflicts, grouped by verified repository identity. No
  committed dirty/deleted/historical claimant or repeated final-state scan remains.
  Late reopen/new claimant after observation is an explicitly accepted race.
  Scheduled worktree/scratch effects remain activity/content independent, including
  CI, sessions/processes, locks, open files and participant/shared leases. Shared
  workspace admission and exclusive maintenance single-flight remain. Receipt,
  primary/common-Git/admin, ancestor/inode/mount and no-follow checks protect the
  actual target at the effect boundary. T1475 isolates scheduled inode/type/birth
  identity from OS device observations, with additive scoped new-receipt binding,
  non-mutating complete-legacy interpretation and exact original-key recovery for
  started physical/orphan proofs. Missing birth/scope evidence and multiple journals
  retain for exact-target reconciliation. Current mount/open-descriptor checks and
  native coordination remain contemporaneous, not durable device identity. See
  [scheduled compatibility](task-scratch.md#device-independent-scheduled-ownership-t1475).
  Manual removal/legacy activity/content and
  explicit lifecycle resolution remain independent. Started physical/residual and
  absent-registration guard journals retain exact original-target authority; an
  unjournaled absent target without current exact association is retained, never
  reconstructed from history. Physical removal never deletes refs.
  Origin discovery uses bounded live-head inventory and exact current feature
  association or unambiguous delimited task-ID name plus current repository binding.
  Default/base/shared refs, current conflicts and ambiguous identities retain. One
  repository/default provider observation is required, not protection/rules/PR,
  delivery/ancestry/local-work or repeated provider permission proofs. Open PRs,
  checked-out source and undelivered/remote-only contents do not veto this explicitly
  disposable policy. Only exact observed-SHA compare-delete to the pinned origin is
  allowed; server protection/refusal remains binding. Isolated command-only push
  transport preserves local heads/tracking/config/history. Confirm actual results,
  retain uncertain effects and reconcile original presence/absence at a subsequent
  hourly opportunity without same-sweep replay. Cancellation prevents subsequent
  effects, not rollback. Recovery may require a new task/recreated source and cannot
  guarantee discarded content recovery.
  T1397's registration-only reserved-name/no-follow transaction and narrowing-only
  source-native smoke scope remain; scope cannot hide competing claims or grant
  authority. Budgets stay 30-second local planning, rotating 64-live-ref window,
  240-second origin phase, cumulative 60-second candidate and 15-second transport;
  native scheduler/deadline ownership does not move inward. Legacy schema-v1 clock
  fields remain readable but cannot authorize age. Independent manual/lifecycle
  immutable-object/history consumers remain in their existing helpers.
  Helper progress stays latest-only/32 KiB with 32 stages/16 effect samples and
  disjoint fixed-key stage totals; native outcome stays separate/atomic/8 KiB and
  correlated by run ID. Started/uncertain/residual journals survive report eviction;
  a contender cannot overwrite active progress. Abrupt native death can leave an
  incomplete checkpoint, not presumed rollback or success. Existing persistence
  cadence, cancellation and 1800-second native deadline remain unchanged.
  [Policy, diagnostics and compatibility](task-scratch.md#automatic-terminal-task-retention)
  own details. Source delivery does not install the new policy or restart the app.
  Clock rollback waits a full interval, completion
  resets the cadence and missed opportunities never stack.
  Wait remains capped at 60 seconds; scheduling uses the existing thread and atomic token. Selected-workspace/run identity admission and old-stop
  rejection remain native. `RetentionSweep` retains its parent-stream cancellation,
  1,800-second deadline and external eligibility authority; no deletion policy moves
  inward. Pure `SystemTime`/`Duration` values are allowed, clock reads remain forbidden.

### Evidence, local reasoning and coexistence

The original native CI/history/retention tests are preserved, with existing helper
transport bounds and parent-stream tests. New connected stories exercise actual
native query, scheduler, v1 subprocess, application, JSONL history and Tauri delivery:
failed Check → recovery → cancelled stale result, and exact remote delegation with
aggregate partial facts. Unrelated authored bytes are preserved. Core tests add
unavailable/unknown outcomes, ordered repair, failed append/sequence/latch semantics,
uncertain delegation, bounded contention, replacement observations, stale delivery,
and fake-clock non-stacking/cancellation; they supplement real-adapter coverage.

Question: “Why cannot remote observation itself authorize a merge?” Before, the
answer required reading native query/process/retry and aggregation code together.
Now `remote_ci::observe_only` exposes no execution capability at all, with core
negative tests proving even old helper identities cannot request a merge. Native
`NativeRemote` calls observation only; ordinary foreground delivery separately
re-evaluates fresh provider requirements and declared coverage. The explicit port adds indirection, not stronger authority or a
measured speed improvement. All callers/registrations use the migrated owners.
Independent local/remote timer loops intentionally remain separate native mechanisms.
No temporary production forwarding stack remains; the remote runner test binding
preserves old fixtures only under cfg(test). Type re-exports keep composition stable;
T0990 owns final import reconciliation, not deletion of necessary adapters.

T0988 added inventory (paths relative to src-tauri/src):

- `ci_monitor_ops/github.rs`, `ci_monitor_ops/scheduler.rs`, `ci_monitor_ops/delivery.rs`, `ci_monitor_ops/tests.rs`.
- `remote_ci_ops/scheduler.rs`, `remote_ci_ops/delivery.rs`, `remote_ci_ops/tests.rs`.
- `local_ci_history/storage.rs`, `local_ci_history/tests.rs`.
- `../crates/pivan-domain/src/ci_monitor.rs`, `../crates/pivan-domain/src/remote_ci.rs`, `../crates/pivan-domain/src/local_ci_history.rs`, `../crates/pivan-domain/src/task_retention.rs`.
- `../crates/pivan-application/src/ci_monitor.rs`, `../crates/pivan-application/src/ci_monitor/tests.rs`.
- `../crates/pivan-application/src/remote_ci.rs`, `../crates/pivan-application/src/remote_ci/tests.rs`.
- `../crates/pivan-application/src/local_ci_history.rs`, `../crates/pivan-application/src/local_ci_history/tests.rs`.
- `../crates/pivan-application/src/task_retention.rs`, `../crates/pivan-application/src/task_retention/tests.rs`.

## Native diagnostics and platform services (T0989)

Static wiring remains `lib.rs` → `transport::get_memory_snapshot` → `memory_ops`.
Domain `native_diagnostics` owns plain process/usage facts, Pi/defunct classification
and stable-cohort validation. No native handles, Tauri, clock reads, process/cache
state or FFI enters the core. T1285 removes About's exclusive stale-child cleanup
command, application effect port/result and memory-reclaim restart adapter/handoff;
there is no alternate cleanup/restart entrypoint. Ordinary Pi session shutdown and
workspace effect coordination remain independently owned; production startup has no singleton gate.

- **Sampling:** domain `stable_values` requires unchanged cohort/service and start
  identities, rejects failed/missing/duplicate measurements and retains the first
  values. Native `memory_footprint` owns launchctl wire decoding, bounded pipe drain,
  kill/wait, public macOS rusage ABI and unsupported-platform errors. `memory_ops`
  owns collection serialization, real clocks, 30/5-second cache TTLs and timestamped
  wire snapshot assembly. Primary versus optional helper failure remains unchanged.
  T1525 adds an independent tooltip-only Pi/tools observation: domain `pi_tree` and
  `stable_pi_total` validate bounded current-app ancestry and birth stability; the
  native adapter reuses direct rusage and one additional bounded table cut. It is
  never admitted to primary caches/history and cannot invalidate primary success.
  See [scope, budgets and UI semantics](preferences-diagnostics.md#separate-pitools-footprint-t1525).
- **Chart retention:** `memory_history.rs` is the bounded native-process-memory
  helper for existing completed verified primary samples and authoritative
  main-document reload facts. It retains numeric totals/times and safe identities,
  not process payloads, with no collector, disk IO or user-content ownership.
  Existing serialized snapshot responses carry a revision-bound chart cut; full
  native restart clears it. See [caps and projection rules](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347).
- **Authority limit:** sampling is read-only. Cached footprint and domain process
  facts grant no termination, restart or session-close authority. The separate
  [frontend recovery checkpoint owner](frontend-reset-recovery.md) preserves genuine
  document-loss recovery; it has no memory-threshold admission or attempt latch.

Explicit outer-only owners (not incomplete inner migrations):

| Module                       | Why it stays outer / lifetime and authority                                                                                                                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev_process_ops.rs`         | Environment/root/runtime admission and v1 cleanup transport/result presentation. Safe stale-group eligibility and execution belong to the external harness, not a duplicate Rust policy. Disabled/missing-root/runtime skips, partial errors and RSS report fields remain unchanged.          |
| `screenshot_ops.rs`          | PNG data-URL decoding/signature check and concrete output write; no independent business use case. Parent creation still precedes payload validation, valid signature-only bytes remain accepted, existing output is preserved on rejected payload. No new path authority or size constraint. |
| `state_log.rs`               | Diagnostic filesystem adapter: real date, environment routing, 10 MiB rotation, ten-file pruning, append/flush lock and release/force exposure. Rotation-before-write-lock ordering and partial failures remain unchanged; no new persistence abstraction.                                    |
| `webview_origin.rs`          | Tauri asset resolver and HTTP/CSP/header encoding. Framework resolver owns asset path handling; fixed origin, missing 404 and invalid-header omission stay unchanged. No new filesystem asset reader or permission policy.                                                                    |
| `dev_bridge.rs`              | Loopback HTTP, bounded request/result correlation, Tauri events and debug/full/capture-only exposure are transport mechanics. No additional command or production exposure.                                                                                                                   |
| `dock_icon.m`, `../build.rs` | Objective-C/AppKit icon lifetime, native compilation and build resource wiring; no domain policy. `lib.rs` remains registration/composition (final reconciliation T0990).                                                                                                                     |

T1239 adds two narrow native bridge routes to this outer composition:
`web-inspector-status` and disable-only `web-inspector-revoke`. The bridge obtains
fresh app birth identity through `memory_ops::current_app_identity` (no cache or
process discovery), validates a closed identity-bound request, and delegates only
read/disable to `web_inspector_ops`. These two exact edges are enrolled in
`backend-ownership.json`; general ops edges remain rejected. Native acknowledged
state, not a DOM button or frontend event, owns admission/cleanup. There is no
inspection-enable route or generic production invocation. About can be closed.

### Evidence and local reasoning

Retained native tests cover footprint/pipe bounds, process classification,
stable-cohort/birth validation, screenshot payload/output preservation, asset
headers and state-log failures. Native singleton process tests separately cover
one-winner admission, stable inode identity, exit/crash/restart and fail-safe storage;
see [production admission](git-workflows.md#production-singleton-admission-t1471).
Transport's connected diagnostic story samples memory and writes a fixture capture
without modifying authored files. Dev bridge tests retain production allowlist and
identity-bound Inspector refusal/revocation coverage. T1285 removes tests of the
intentionally deleted cleanup/restart effects, not assertions for retained behavior.

Question: “Does a memory sample authorize killing a process?” No: `memory_ops`
only observes and assembles diagnostics; the domain values classify display facts.
Normal explicit session close is a separate live Pi lifecycle owner. The retained
inner inventory is `../crates/pivan-domain/src/native_diagnostics.rs`; no empty
application cleanup facade or replacement native command remains.

## Final composition and local reasoning (T0990)

`lib.rs` owns modules, managed-state registration, plugins, the invoke registry,
window/menu/dock setup and selected-workspace runtime wiring. `main.rs` calls
`run` only after production singleton admission (development omits that guard).
T1471 replaces T1441 overlap-only coordination with minimal process-lifetime admission;
normal release and dev-isolation process smoke remain required. `transport.rs` owns the unchanged
Tauri command signatures, off-thread delegation, wire responses and static
cross-capability wiring. Its About payload is deliberately outer: it contains
build/environment/runtime diagnostics rather than an inner business model.
`test_support.rs` is reachable only through explicit `cfg(test)` registration;
no inner API exports process/environment fixtures.

All shared values now import their actual domain owner directly, rather than
passing through native re-export facades. The historical references to T0990
import reconciliation below are resolved by this completion; no temporary
production migration adapter remains. Native selected-root, canonical-path,
Git-diff, live-session/channel and scheduler adapters remain necessary effects.
Their exact dependency edges and justification are checked, not a universal
exception for `workspace_ops`. Native Pi/start-channel authority remains explicit:
spawn rechecks the live claim through the acyclic native seam described below,
not through command transport or a service locator.

Inputs/results/errors/effect ordering for each capability are documented above.
Tauri names, argument names and registration order are pinned against the merged
predecessor in `src-tauri/command-contract.json` (91 commands), with the T1701 optional picker argument explicitly added to the existing snapshot command; omitted arguments retain the predecessor behavior. Native connected
serialization/failure tests supplement this static registration regression.
Existing command/event bodies, resource/lock lifetimes and managed-state setup
are preserved; the original connected transport tests moved without changing
assertions. This is not a protocol version, UI-intent or persistence change.

T1663 subsequently adds only optional `run_locator` and `epic_path` arguments to
the existing `remote_ci_repair_task` command. Its strict registration/argument
snapshot is intentionally updated for that approved protected-run boundary;
old task-bound inputs refuse new effects. All other command entries and the
strict equality guard remain unchanged.

The final Git-sync investigation starts at `lib.rs` registration, then
`transport::sync_workspace_on_pi_start` → native `git_ops` admission → application
`git_sync::execution` and domain paths. Unsafe local-ahead refusal can be explained
and tested in the core; the two-tip observation, exact diagnostic and retained
partial effects still need the native adapter/real-Git story. Compared with the
pilot, execution policy is no longer mixed with process mechanisms. Compared with
T0989, explicit transport adds one named file but removes root/type re-export
indirection. The same trade-off holds for the other capability investigations
above: OS errors, transaction/lock ownership and external helper policy still
require adapter reading. No speed or stronger atomicity claim is made.

## Native Pi/task-start seam (T1020)

Before: `task_start_ops → pi_rpc_ops::RpcGlobalState` and
`pi_rpc_ops → task_start_ops::{StartClaim, channel}` formed a reciprocal dependency.
After:

```text
transport::StartAuthority → task_start::StartClaim
transport → pi_rpc_ops::{PiRpcStartup, RpcGlobalState}
task_start_ops → RpcGlobalState::{start_channel, start_channels, creator_channel, creator_channels}
pi_rpc_ops → task_start::{StartClaim, Channel} → application::task_authority::start
pi_rpc_ops::delegation → task_start::Channel::{renew_delegation, link_successor}
```

Creator delegation renewal (T1763) lives in `pi_live/delegation.rs`. Each handle
records the identity commands it has written. The stdout loop correlates Pi's
success response for the newest one. Renewal then provisions a delegation-only
channel outside the registry lock and installs it only while that generation and
that channel are still current. Revoked origins stay in the handle, bounded to 16,
for exact-request observation.

`StartAuthority` is the unchanged outer command envelope; `StartClaim` belongs to
the existing native authority owner. Neither grants permission. The single native
registry clones channel observations and releases its mutex before callers acquire
channel locks or perform blocking work. No new registry, forwarding module, trait
container or inner framework dependency is introduced.

The native launch still holds admission, revalidates the supplied claim inside the
channel mutex, persists commitment, and spawns within that same scope. Claim input
still takes precedence over successor input; failure never falls through to another
launch path. Process-group recording and owned-child kill/wait remain in the spawn
closure. A cloned channel is not cached consent: invalidation, immutable request,
fresh target identity, dispatcher identity and readiness checks remain authoritative.

To answer “which lock protects startup commitment?”, follow the registry method and
`Channel::launch`, without opening a Tauri command module. Pending enumeration uses
the same explicit observation boundary. This reduces unrelated owners in local
reasoning, not the actual authority checks or any preexisting lifecycle race.

`pi_live/start_tests.rs` characterizes real pending/claim commands, wire parity,
registry/channel lock scope, claim precedence, refusal with protected bytes, poisoned
locks, and owned-child cleanup after process-record failure. Existing raw-driver,
transport and successor stories remain. Exact ops edges plus focused negative
fixtures reject returning command-transport dependencies and a reverse dependency
from native task-start authority into the registry. T1022 additionally resolves
non-ops names and import/re-export routes, as described below.

## Capability reference enforcement (T1022)

`CapabilityGraph` in `scripts/check-rust-backend-guardrails.py` starts at the native
library/binary and both core crate roots. Actual external/inline `mod` declarations,
including literal `#[path = "..."]`, determine module identity. The checked inventory
is the **single capability/layer authority**; filenames and `*_ops` suffixes do not
infer ownership. Inline modules inherit their file owner. Test-like names never
confer an exemption; a production module labeled as test is rejected.

The additive schema-v1 `capabilityEdges` map records exact source file → target file
relationships, each with the expected `layer:capability` and a nonblank reviewed
reason. Paths are relative to `src-tauri`. All observed cross-owner references
(including cross-layer references within a capability) require an entry. Same-owner
helpers are implicit. Module declarations establish identity, not usage edges;
actual composition imports/calls/registration arguments have exact entries, not a
blanket composition exception. Removing a reference makes its entry stale; changing
a target's owner requires edge review. Duplicate JSON keys, missing/duplicate/stale
inventory paths, empty/unknown edge sources and unjustified edges fail.

The baseline reconciles 248 cross-owner file edges across 121 production module
identities. Native adapters consume application contracts/domain values, composition
wires named owners, and shared native effects keep their documented reasons.
Cross-capability core reuse is limited to the exact CI/history, source-browser/file,
task-authority/identity and workspace/task-metadata relationships in the inventory.
Existing outer cycles are **not** globally banned or newly expanded. In particular,
`pi_rpc_ops → task_start` is permitted, but `pi_rpc_ops → task_start_ops` is not,
even though the two target files share a capability. A same-owner facade re-export
retains the ultimate target provenance, so it cannot hide that removed edge.

### Supported source syntax and deliberate limits

- The tokenizer handles nested block/line comments, escaped and raw strings,
  character/byte literals, lifetimes and raw identifiers. Literal contents cannot
  fabricate references. Source fixtures are parsed, never executed.
- Imports support nested groups, `self`, `as`, module/crate aliases and explicit
  symbol re-exports. Qualified references support `crate::`, `self::`, repeated
  `super::`, canonical workspace crate names and imported aliases. Re-export chains
  retain intermediary and final owner edges; cycles fail with a diagnostic. Module
  identity, not symbol basename, disambiguates files. Diagnostics name source,
  reference, target file and capability.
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
  existing `rayon::prelude::*` endpoint are supported; unknown external globs fail.
  Ordinary macro arguments and visible derive/attribute paths are scanned, but
  macro/procedural expansion is not analyzed. The exact existing scaffold-data
  `include!(concat!(env!("OUT_DIR"), "/workspace_scaffold_manifest.rs"))` in
  `workspace_ops.rs` is the sole reviewed generated-source exception. Other
  `include!` forms fail; `include_str!`/`include_bytes!` are opaque data, not Rust.
- This is a source-reference architecture ratchet, **not** a Rust compiler, call
  graph, security sandbox or transitive effect proof. Type inference, method dispatch,
  arbitrary function/type forwarding and external crate semantics are not modeled.
  New syntax outside this contract requires explicit coverage/review, not an
  automatic allowlist refresh. Cargo/compiler/core rules remain independent gates.

### Maintaining edges and regression evidence

When adding a capability, register its files/layer/role, declare its modules and
add only the exact intended cross-owner edges with reasons. Inspect the checker
reference diagnostics and the target implementation before accepting an edge.
Do not generate permissions simply to silence failures. Ownership changes, file
moves and re-export changes require reviewing both the source and resolved target.
The older `nativeOpsEdges` stays as an independent, stricter suffix-token ratchet
(including same-capability ops references); it is not a second ownership map.
It is not removed until separate replacement coverage justifies that migration.

Before T1022, non-ops dependencies such as a newly named authority/command module
could evade the ops token rule. Fixtures now demonstrate rejection for direct,
grouped/renamed/qualified, nested and multi-hop re-export routes, while allowing
same-owner helpers and the exact native claim seam. They also protect cfg unions,
comments/literals, basename collisions, unknown owners, stale/unjustified edges,
owner drift and unsupported constructs. All preexisting Cargo/core/composition
fixtures remain. The unchanged local fast/final Rust and hosted Rust guardrail
entrypoints execute this suite; the exact script paths retain Rust classification.

## Enforcement and validation

`cargo test --manifest-path src-tauri/Cargo.toml -p pivan-domain -p pivan-application`
runs just the core. `cargo tree` for those packages contains application → domain
and the reviewed serialization/parsing closure, without Tauri/native effects.
Local/hosted fmt, clippy, build, test, udeps and nightly coverage explicitly select
all workspace members. Tauri packaging still builds the existing outer app.

`scripts/check-rust-backend-guardrails.py` recursively discovers Rust source and
retains production unsafe-pattern checks and enforces the exact native ops edges
in `src-tauri/backend-ownership.json`, including grouped, aliased and qualified
references. There is no blanket `workspace_ops` exception. Explicit `cfg(test)`
module declarations, including top-level support, not filenames, provide test context.
The inventory rejects missing/stale/duplicate owners and wrong crate layers;
composition rejects new root policy functions/value definitions and native domain
re-export facades. Cargo workspace members/defaults must match the three reviewed
packages, preventing uninspected extra members or silently omitted default tests. The script checks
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

## Capability ownership inventory

The authoritative exact inventory is [`src-tauri/backend-ownership.json`](../src-tauri/backend-ownership.json):
every Rust source/build/test path has one capability, layer and role. Add/remove
paths there deliberately; the guardrail fails on drift. Pure inner modules and
their tests retain their crate layer; explicit native test modules are test-only.
The summary below and per-capability added-path lists above explain the series
history. Paths are relative to `src-tauri/src/` unless stated otherwise. Assignment
is not permission to move native effects or external helper policy inward.

| Owner                     | Current files / responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T0975, migrated           | `../crates/pivan-domain/src/lib.rs`, `../crates/pivan-domain/src/git_sync/mod.rs`, `../crates/pivan-domain/src/git_sync/paths.rs`, `../crates/pivan-application/src/lib.rs`, `../crates/pivan-application/src/git_sync/mod.rs`: consumed pure Git-sync policy.                                                                                                                                                                                                                                                                                                                                           |
| T0978, migrated           | `workspace_scan.rs`: concrete catalog/read adapter; `task_identity.rs`: runtime/association readers and compatibility re-exports; `task_metadata.rs`: retained test-only native regressions. Core: `../crates/pivan-domain/src/task/mod.rs`, `../crates/pivan-domain/src/task/identity.rs`, `../crates/pivan-domain/src/task/metadata.rs`, `../crates/pivan-domain/src/task/tests.rs`, `../crates/pivan-domain/src/workspace/mod.rs`, `../crates/pivan-application/src/workspace/mod.rs`, `../crates/pivan-application/src/workspace/metadata.rs`, `../crates/pivan-application/src/workspace/tests.rs`. |
| T0979, migrated           | `workspace_ops.rs`, `workspace_selection_diagnostics.rs`, `prompt_template_ops.rs`: native workspace lifecycle/files/selection/prompt adapters; core ownership above.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| T0980, migrated           | `source_browser_ops.rs`, `file_watcher.rs`: native source effects/watch lifetime; core capability contracts above. External tests: `source_browser_ops/tests.rs`.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| T0981, migrated           | `git_image.rs`; inspection/diff adapters in `git_ops.rs` and `git_ops/inspection.rs`; core contracts above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| T0982, migrated           | `git_ops.rs`, `git_ops/sync.rs`: native admission and concrete effects; application sync/manual capability and tests listed above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| T0983, migrated           | `prerequisite_ops.rs`, `harness_runtime.rs`, `runtime_cli_tools.rs`, `managed_git_tools.rs`, `managed_python.rs`, `exec_env.rs`, `pi_runtime.rs`, `app_operations.rs`, `diagnostic_probe.rs`: readiness/helper/runtime adapters; core contract above. External tests: `managed_git_tools_tests.rs`, `managed_python_tests.rs`.                                                                                                                                                                                                                                                                           |
| T0984, migrated           | `pi_history.rs`, `pi_attachments.rs`, `pi_protocol.rs`, `pi_rpc_diff.rs`: native history/storage/encoding/wire adapters; core contracts and tests listed above. Prompt reads migrated in T0979.                                                                                                                                                                                                                                                                                                                                                                                                          |
| T0985, migrated           | `pi_rpc_ops.rs`, `tool_boundary_context.rs`: native startup/process/stream/command/shell-context adapters and byte-bound startup-effect publication; `session_id_ops.rs`: outer atomic identity registry; inner contracts and adapter inventory above.                                                                                                                                                                                                                                                                                                                                                   |
| T0986, migrated           | `pi_auth_ops.rs`: provider helper/process/registry/Tauri adapters; inner capability and tests listed above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| T0987, migrated           | `task_created.rs`, `task_created/ready.rs`, `kanban_start.rs`, `task_start.rs`, `task_start_ops.rs`, `task_successor.rs`, `task_successor/chain.rs`, `task_resource_fence.rs`, `tool_boundary_guard.rs`: task lifecycle/authority. External tests: `task_created/ready_tests.rs`, `task_start_tests.rs`, `task_successor_tests.rs`.                                                                                                                                                                                                                                                                      |
| T0988, migrated           | `ci_monitor_ops.rs`, `remote_ci_ops.rs`, `local_ci_history.rs`, `task_retention_ops.rs`: CI/maintenance scheduling. Retention admission coordinates with T0987.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| T0989, migrated           | `dev_process_ops.rs`, `memory_footprint.rs`, `memory_ops.rs`, `screenshot_ops.rs`, `single_instance.rs`, `state_log.rs`, `webview_origin.rs`: native diagnostics/platform services. Platform effects remain outer.                                                                                                                                                                                                                                                                                                                                                                                       |
| T0990 / outer composition | `lib.rs`, `main.rs`, `dev_bridge.rs`, `../build.rs`: Tauri transport/registration, development control, build-time native FFI/configuration. Reconcile all remaining boundary exceptions, not a mandate to move platform code inward.                                                                                                                                                                                                                                                                                                                                                                    |

### Retained adapters and test bindings (not migration exceptions)

- T0982 reconciled Git-sync coexistence: local-ahead classification now consumes
  domain policy in application execution and requests native status-only evidence;
  `is_harness_path` is removed from production. Test-only compatibility bindings
  are retained for unchanged connected fixtures, not pending production migration.
- `task_identity.rs` re-exports consumed identity symbols for native lifecycle
  path validation; T0987 core publication imports domain identity directly. The
  remaining imports are not duplicate parsing functions. Runtime protocol and
  canonical target reads remain necessary native adapters; T0990 reconciles
  composition imports, not removal of those safety observations.
- `workspace_ops::scan_workspace_from_roots` retains the production/test repository
  root distinction and existing lifecycle callers; retained as the native scan
  adapter for T0979 Selection, not duplicate scan policy. T0990 reconciles command
  composition. `workspace_scan` retains its outer-only Git user config reader;
  T0981 found no separate inner policy requiring extraction.
- `task_metadata.rs` is compiled only for retained native regression tests. Its
  bindings exercise the real application reader plus native catalog; there is no
  production forwarding layer. Test-only epic/lock bindings likewise preserve
  existing real-adapter coverage.
- `workspace_ops` command wrappers resolve selected roots and delegate to the core;
  native storage/manifest/canonicalization helpers remain necessary effects, not
  temporary inner-policy copies. Its test-only finalize-clone wrapper preserves
  existing connected fixtures. T0990 reconciles final command composition and the
  cross-capability native edges. T0990 replaced the blanket exception with exact
  reviewed dependency edges. No extra adapter is needed for type symmetry.
- Workspace lexical policy copies are now rejected in outer Rust source. The core
  standard-module allowlist includes pure Cell/RefCell values for deterministic
  in-memory effect fixtures, not synchronization or OS execution capabilities.
- Extracted lexical functions and repository-facts struct no longer have outer
  copies. Core exports are limited to consumed capability functions/values.

Rollback reverts the latest structural PR, or reverse dependency order once later
slices depend on it. Never delete live workspace/session/ledger data as rollback.
