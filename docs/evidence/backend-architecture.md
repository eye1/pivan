# Evidence — Rust backend boundaries and capability ownership

← [Rust backend boundaries and capability ownership](../backend-architecture.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior. Module
ownership is `src-tauri/backend-ownership.json`, enforced by the backend guardrail.

## Storage-observation history

The [current storage-observation contract](../backend-architecture.md#read-only-storage-observation-t1512)
owns permissions, cache compatibility and invalidation behavior.

- T1566 added owned derived-cache writes without permission to mutate measured roots.
- T1595 replaced the whole-map JSON checkpoint with a count-derived binary boundary.
- T1645 added comparison of a scratch sample's persisted mutable root stamp with fresh catalog admission.
- T1650 added a sample-bound immediate-entry fingerprint for the four non-scratch recursive categories and a bounded resumable shallow observer.

These are provenance, not additional rules layered onto the current contract.

## Git-sync capability contract (T0975) — Behavioral evidence and local reasoning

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

“Why does unsafe local-ahead sync refuse?” The decision and allowlist are read and
tested in the two `git_sync` capability modules with no Tauri/process setup; command
wiring is the outer entrypoint. Two-tip observation semantics and exact
warning/recovery effects need the adapter. The execution boundary is described below
(T0982).

## Task metadata and workspace scanning (T0978) — Evidence and local reasoning

Native `workspace_ops::tests::test_scan_story_preserves_inputs_and_rescans_only_explicit_edit`
uses the real selected-root command, scanner and filesystem adapter, then the
supported native editor write (with stale-write comparison), then rescans. It
checks creating/finalized status, progress, malformed metadata, alias projection
and task/association bytes; only the explicit edit changes task content.
Existing 29 metadata and workspace/identity adapter regressions remain, including
shared frontend/harness serde fixtures. Added association tests protect oversized
and symlink refusals plus first-error precedence. Core tests supplement these with
content-only parser cases, full serialized task-summary parity, fake-catalog
refusals/rescans and lazy-read checks.

“Why is this task creating?” is answered by domain marker/stub rules and application
`read_task_creation_state`, with core-only tests for precedence and scan result. Root
selection, real read failure and filesystem alias diagnosis need the native adapter.

## Workspace lifecycle and bounded files (T0979) — Evidence and local reasoning

All pre-existing native workspace/prompt/diagnostic tests remain. Added native
`workspace_ops/lifecycle_tests.rs` characterizes selection/create/write/read/clear/
reselect/delete, rejected outside/stale writes, unrelated bytes and unknown fields,
persist-before-scan failure, every scaffold byte and retained collision artifacts,
compiled prompt inventory/provenance and ignored hostile legacy bytes/symlinks, and real Git clone with a local-only URL
rewrite (including unchanged selection on clone failure). Core lifecycle tests
prove failed storage/process outcomes and partial effects; core file tests prove
prompt and search results; they supplement the native fixtures.

“Why was a workspace file write rejected?” Command wiring starts at `lib.rs`;
application `files::write_file` shows the decision/error order and lease lifetime.
Native `FileRead::resolve` selects the exact path authority and the canonical
helpers prove symlink rejection. OS errors, race windows and retention sidecars
need those adapters.

## Source browsing and watch routing (T0980) — Evidence and local reasoning

The six native source fixtures retain real filesystem CRUD/preview/topology tests,
including identity disappearance, group aliases and protected unrelated bytes.
Core source tests add request/result serialization, refusal precedence, unchanged
content and adapter failure propagation. Native watch regressions retain all
scope/ignore/root discovery assertions; `file_watcher/integration_tests.rs` adds
actual notify subscriptions with workspace/Git delivery, external/noisy suppression,
replacement/stop/failure lifetime and exact native payload assertions. Pure route
tests assert non-events before observation, deleted metadata and old-root rejection.
Frontend Sources and watcher tests still own the independent explicit-refresh and
clean/dirty-tab lifecycle; no frontend policy lives in Rust.

“Why does external source churn emit no workspace event?” `watching::route` and
domain scope answer it with core-only tests. Native subscription discovery and
callback shutdown need the adapter and real subscription test. There are no
policy copies or production forwarders; test-only catalog/admission bindings serve
existing connected fixtures.

## Read-only Git inspection (T0981) — Evidence, local reasoning and coexistence

The existing native Git and raster fixtures remain connected. Added
`test_inspection_story_preserves_refs_index_and_authored_bytes` runs actual command
entrypoints against control/clone/real Git worktree fixtures, checks exact serialized
fields, modified/deleted/missing/binary/oversized results and before/after refs,
HEAD, staged entries and authored bytes. Raster fixtures preserve HEAD/index bytes
across deleted-image reads. Core tests supplement them with absent upstream,
unavailable Git, admission refusal, detached URL and exact serialized image/status
outcomes.

“Why is HEAD content missing for a deleted file?” `git_inspection::read_head` shows
the missing-root/unsuccessful-show/UTF8 outcomes (core test without Tauri or Git).
A tracked deletion returns its committed content; only an absent blob returns `None`.
Exact OS/Git stderr and canonical admission need `NativeDiff` and the path helpers.

Status assembly/filtering, text policy, parsing, URL normalization and sort keys
exist only in the domain. `collect_git_changes` serves only the manual commit
adapter's change count, through the domain parser. Shared `current_branch`, `run_git`,
root admission and discovery helpers are native with real sync/inspection callers.
The workspace scanner's current-user Git config reader is outer-only, not an
unfinished inspection API.

## Git synchronization execution (T0982) — Evidence, local reasoning and remaining indirection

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
or Git. These are safety-ordering tests alongside the native fixtures.

“Why cannot mixed authored/generated conflicts auto-resolve?”
`execution::resolve_generated_summary_conflict_set` and its caller show the
classification/refusal/abort sequence (core-only failure tests); domain eligibility
is the single policy source. Exact OS/Git errors, status-only conflict parsing,
lease admission and helper behavior need the native adapter and connected tests.

Retry/recovery/selection/alignment have no production copies outside the
application. The seven `sync_test_bindings` functions and test-only allowlist import
serve existing real fixtures only. Command composition wrappers retain leases;
shared Git/root/status/diff helpers have real inspection or mutation callers.

## Runtime readiness and operational adapters (T0983) — Evidence, local reasoning and coexistence

All 25 original native readiness tests retain their expectations. Two connected
fixtures in `prerequisite_ops/readiness_tests.rs` exercise actual selected fake Pi,
version/RPC/auth/report wiring and actual v1 validation transport. They protect
settings/auth/workspace bytes while changing only fixture executable availability
or response. Existing managed-tool, environment and runtime fixtures remain; app
transport tests additionally protect oversized output and nonzero evaluation versus
successful transport, alongside retained timeout/cancellation/parent-stream tests.
Core-only tests exercise missing/version/RPC/auth failures, lazy target selection,
probe/report order, serialization fields/nulls, compatibility and bounded failure
text, supplementing real native wiring.

“Why does an invalid managed tool not silently fall back?” Python compatibility is
`readiness::evaluate_managed_python`, consumed directly by About and readiness.
Native exact selection and `managed_python::owned_command` explain execution
refusal; Git/gh fallback is the Python-owned selector with its adapter tests (no
Rust policy copy). OS errors, runtime selection and generated wrappers need adapter
reading.

Compatibility/readiness/aggregation policy has no native copy. Report/diagnostic
re-exports keep composition imports without duplicate types. Discovery and helper
adapters are permanent outer owners. Auth/RPC JSON decoding is native. The remaining
explicit setup-git confirmation/mutation stays in its native command and is not
reachable through either read-only probe contract.

## Persisted Pi history, settings, attachments and diffs (T0984) — Evidence, local reasoning and coexistence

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
“Why does a recovered historical failure not become a current failure?” `lib.rs` →
`pi_history` → application `load_session_activity` exposes only retained entries
through a read-only cursor; no settlement or sync port exists. Native
`append_assistant_activity` produces a retained status entry, not a live error.
Core tests prove the orchestration; connected fixtures hold real parsing and
filesystem evidence. Raw-provider decoding is `pi_protocol`; current-failure
reconciliation is frontend-owned.

Native type re-exports keep composition imports without duplicate models. The live
state machine (T0985) owns the rest and consumes shared protocol/image
adapters rather than copying them. The ratchet rejects native copies of migrated
policy and live/sync imports in persisted adapters. Core explicitly permits only
qualified `serde_json::json!` value construction; bare/foreign macros and effects
inside macro arguments remain rejected by fixtures.

## Live Pi lifecycle (T0985) — Evidence and local reasoning

“Why does agent_end not settle?” Domain facts and application `project`/`run` expose
terminality and ordered effects without JSON, Tauri or child ownership. Core tests
cover admission failure/transfer, missing pipes/registration failure, acceptance
versus completion, cancellation, settlement failures and distinct EOF/read errors.
Exact framing, error text, scheduling, lock and file-diff semantics need the native
adapter.

Native protocol/shell/diff/command and `lib.rs` connected tests remain. Native lifecycle characterization proves real duplicate-child
cleanup and EOF shell-context cleanup. The raw-driver story executes actual native
start/send/abort/close commands through real admission, runtime selection, child
JSONL, application and Tauri delivery: failed preparation releases admission;
stream/retry remains active; rejected prompt preserves correlation; recovery and
abort each settle once; idle retains admission; close removes context/child and
releases admission. Authored bytes and retained transcript reads remain unchanged.
The external driver adds lifecycle/hold scenarios without contacting a provider.

`handle_stdout_line` exists only under cfg(test) for decoder/projection assertions;
production uses the stream adapter. Native type imports avoid duplicate models. The ratchet rejects outer copies
of normalized event/accumulation policy, UI/channel authority in wire adapters and
channel authority in Tauri projection; Cargo/source guards continue independently.

## Provider authentication (T0986) — Evidence, local reasoning and coexistence

The original seven native auth tests moved intact to `pi_auth_ops/tests.rs`.
`pi_auth_ops/story_tests.rs` adds actual commands, registry, helper subprocess,
application and Tauri delivery with a disposable synthetic ModelRuntime: list,
manual-code/select/text/secret login, stale-ID ignore, logout/re-list retaining
ambient status, unknown provider/redacted errors, concurrent cancellation and
unchanged config/environment/unrelated credentials. Adapter tests exercise real
helper timeout/cancel and malformed child output, cleanup and batch error parity.
Core-only tests protect result defaults, lazy ID generation, registry/write errors,
remove-before-cancel, stream ordering, absent-result failure and lost event delivery.
In the frontend, exact prompt identity and live operation correlation prevent a late
write acknowledgment/error from clearing a newer prompt or overwriting
terminal/cancelled state (operator-approved; see
[session interaction](../session-interaction.md#auth-response-settlement-t0986)).

“Why cannot logout remove environment credentials?” Application `logout` exposes
only the typed provider request and outcome; its transport has no arbitrary config
deletion capability. The adapter helper explains Pi's precise storage/refresh
behavior, and the connected story proves ambient status/config survive logout.

There are no native DTO or ID-policy copies; native result re-exports keep
composition names without duplicate models. Helper/process/Tauri adapters are
permanent outer owners.

The two JavaScript resources are real Rust `include_str!` consumers, not unused
frontend files. `.knip.json` explicitly declares them as native entrypoints alongside
`src/main.tsx`; no broad ignore or disabled unused-file check is needed. Native tests
execute the helper and copied fixture runtime, preserving their integration evidence.

## Task publication, start and continuation authority (T0987) — Evidence and local reasoning

The pre-extraction and post-extraction native task filter both pass the same 87
connected/adapter tests, including real Git publication objects, actual ready
helper validation, strict shared fixtures, replaced directories, revoked claims,
legacy records, failed finalizer tails, kernel exclusion and commitment-before-spawn.
Ten framework-free use-case tests add foreign provenance, declaration-versus-approval, digest/snapshot order,
failed persistence/spawn, exact confirmation, revoked continuation, immutable binding
and replay invariants, alongside the real provenance/storage adapters.

“Why is a ready task not authorized to launch?” `ready::verify`,
`start::{validate_request, apply_request, launch}` and `successor::{operation, launch}`
expose distinct publication, consent, readiness, claim, commitment and confirmation
stages, testable without Tauri or real helpers. Native registration, retained-record
validation and OS lock/identity failures need adapter inspection. Command wrappers
and native evidence adapters are necessary owners; re-exports keep composition imports.

## CI monitoring, local history and retention (T0988) — Evidence, local reasoning and coexistence

The original native CI/history/retention tests are preserved, with existing helper
transport bounds and parent-stream tests. New connected stories exercise actual
native query, scheduler, v1 subprocess, application, JSONL history and Tauri delivery:
failed Check → recovery → cancelled stale result, and exact remote delegation with
aggregate partial facts. Unrelated authored bytes are preserved. Core tests add
unavailable/unknown outcomes, ordered repair, failed append/sequence/latch semantics,
uncertain delegation, bounded contention, replacement observations, stale delivery,
and fake-clock non-stacking/cancellation; they supplement real-adapter coverage.

“Why cannot remote observation itself authorize a merge?” `remote_ci::observe_only`
exposes no execution capability; core negative tests prove even old helper identities
cannot request a merge. Native `NativeRemote` calls observation only; foreground
delivery separately re-evaluates fresh provider requirements and declared coverage.
Local and remote timer loops are deliberately separate native mechanisms. The remote
runner test binding exists only under cfg(test); type re-exports keep composition stable.

## Native diagnostics and platform services (T0989) — Evidence and local reasoning

Retained native tests cover footprint/pipe bounds, process classification,
stable-cohort/birth validation, screenshot payload/output preservation, asset
headers and state-log failures. Native singleton process tests separately cover
one-winner admission, stable inode identity, exit/crash/restart and fail-safe storage;
see [production admission](../git-workflows.md#production-singleton-admission-t1471).
Transport's connected diagnostic story samples memory and writes a fixture capture
without modifying authored files. Dev bridge tests retain production allowlist and
identity-bound Inspector refusal/revocation coverage. There are no cleanup/restart
effects to test (removed by T1285).

“Does a memory sample authorize killing a process?” No: `memory_ops`
only observes and assembles diagnostics; the domain values classify display facts.
Normal explicit session close is a separate live Pi lifecycle owner. The retained
inner inventory is `../crates/pivan-domain/src/native_diagnostics.rs`; no empty
application cleanup facade or replacement native command remains.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/backend-architecture.md — Git-sync capability contract (T0975) (baseline L53)

``````````text
Selected-root authorization, source/worktree exclusion, missing-path handling,
rename parsing, orphan-lock filesystem checks and status-only Git diff inspection
remain outer responsibilities. New decisions are not serialized or durable
mutation permits. There is no cached authorization, shortened lease, moved
subprocess mutation, new recovery attempt or protocol. History reads and
cause-first error copy are diagnostic-only (T1402), not eligibility or retry authority.
Retry/recovery sequencing lives in the application capability below (T0982);
concrete Git operations and summary-helper execution remain native.
``````````

### 2. docs/backend-architecture.md — Task metadata and workspace scanning (T0978) (baseline L122)

``````````text
Task summaries also carry additive read-only `briefSources` (T1715): complete
cleaned checklist Goal/Notes and plan Goal/Approach text. Existing excerpt fields
retain their 220-character/first-paragraph semantics. The frontend selects from
those unchanged excerpts once, using the matching full candidate only in Details;
older summaries without full candidates fall back to their existing text. No new
command, persisted task field or lifecycle/state owner is introduced.
``````````

### 3. docs/backend-architecture.md — Workspace lifecycle and bounded files (T0979) (baseline L181)

``````````text
`workspace_selection_diagnostics.rs` remains outer-only: actual filesystem read
outcomes, OS errors, bounded process-local snapshots and legacy restoration are
storage-adapter evidence. Reads/rejected operations preserve unknown workspace.json
fields; successful selection has always replaced that file with workspaceRoot,
not merged unknown fields. No migration or backfill behavior was added. Watcher
replacement and maintenance cancellation stay in Tauri composition with unchanged
ordering; source browser/watch lifecycle belongs to T0980.
``````````

### 4. docs/backend-architecture.md — Source browsing and watch routing (T0980) (baseline L235)

``````````text
Explicit shallow physical `tmp` directory interests (T1694) default to empty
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
``````````

### 5. docs/backend-architecture.md — Git synchronization execution (T0982) (baseline L421)

``````````text
The outer Git-local `src/git_background.rs` (T1264) is the selected-workspace owner:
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
``````````

### 6. docs/backend-architecture.md — Git synchronization execution (T0982) (baseline L435)

``````````text
Static wiring: unchanged `lib.rs` commands → `git_ops` native admission →
application `git_sync::{execution, manual}` → `git_ops/sync.rs::NativeSync`.
Native sync retains `GIT_SYNC_LOCK`, selected-root lookup and the resource lease
around the **entire** synchronous use case. Manual commits share that same app-local
mutex through their mutation interval, releasing it before pinned response reads.
A helper-shared Git-common-directory creation-mutation flock (T1533) surrounds
native managed mutations, with root/preference/generation revalidation after waiting.
Background work skips a busy owner; manual/interactive acquisition stays bounded.
The pending-publication child acquires the flock itself under the native mutex, so
native admission must not also hold that flock across the child call. Kernel
release on crash/cancellation never requires unlinking a lock. This is narrow
managed mutation exclusion, not new permission, a general queue or a change to
whole-index sync policy; unmanaged Git still needs existing interference guards. No Tauri,
process, filesystem, runtime environment or lease implementation leaks inward.
``````````

### 7. docs/backend-architecture.md — Git synchronization execution (T0982) (baseline L450)

``````````text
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
``````````

### 8. docs/backend-architecture.md — Persisted Pi history, settings, attachments and diffs (T0984) (baseline L550)

``````````text
- **`HistoryRead`** opens a read-only `HistoryCursor`. The application owns stop-message inclusion, tail bounding and hydration selection; the native cursor keeps physical line numbers and skips malformed/unsupported records. Tool hydration matches line number **or** message ID, then checks type, tool ID and block index (a stale line may win over a different ID: legacy behavior). Operator hydration requires every supplied line/message fact to agree. User entries carry a reference and SHA-256 of the displayed text after attachment-context redaction. Additive reply companions: `operatorEntries` (compact user references before the tail, which the frontend prepends), `editEntries` (correlated successful edit/write pairs with prompt context, for Cockpit reconstruction) and `savedSettings` (provider-qualified model and thinking along the last-entry parent chain, captured before startup can append fallbacks; settings-only history counts as absent). None rewrites bytes, reads current files/Git as history, or is a second store.
- **`SessionCatalog`** keeps legacy list/name/history readers (at most 30 candidates before metadata reads) separate from the New AI Session picker. The picker uses durable records in `pi_history/catalog.rs`: schema v1 at `HOME/.pi/agent/pivan-session-catalog-v1/records/<sha256(exact UTF-8 absolute path)>.json` with `schemaVersion`, `path`, nullable `sessionId`, nullable authoritative `name` (null clears), bounded `fallback` and nullable `cwd`, never messages or authority. HOME matches native `pi_agent_dir`, independent of `PI_CODING_AGENT_DIR`. Discovery enumerates regular files under `HOME/.pi/agent/sessions` by mtime (exact-path tie order); complete records mean zero transcript reads, and only a missing record triggers full extraction plus create-only durable repair (a racing live replacement wins). Invalid existing records are errors, not repairs. 100-row continuations are bound to query, membership and displayed facts, and changed views refuse with Retry. Matching is trimmed, case-insensitive and literal; Resume reads its explicit file and never resolves by name. Complete records are not freshness-checked on append, so a failed live rename can leave a stale name. `pi_history/picker.rs` keeps scoped native generation/gate admission; development builds log one non-secret read-accounting line per request.
- **`pi_session_grouping`** owns optional display-only epic/type sidecars under Pi's agent directory, validated by workspace/path/header/device/inode and current epic membership and written atomically under a directory-inode lock with monotonic generations. Live context and saved-path observations record known associations (revoked on identity change/close). The history reply adds an optional `savedEpicGrouping`; failures stay diagnostic. The four-value display category (T1714) comes from a separate optional startup input. V2 reads and upgrades v1 epic-only facts; strict old writers refuse v2 rather than erasing it. No task, launch role, prompt, credentials or consent is stored. See [launch placement](session-launch-workflows.md#public-contracts-and-single-owners).
- **`SettingsStore`** resolves one global settings path per operation. App Settings exposes six typed boolean controls (T1261); the domain maps canonical nested Pi keys, rejects malformed content and preserves unknown keys and model/thinking defaults. Native holds Pi's `settings.json.lock` for the whole read/modify/write (never stealing a busy lock) and replaces atomically, preserving permissions. Only a genuinely missing file starts empty. Thinking commands go to live RPC, never to the settings file.
- **`AttachmentStorage`** exposes opaque decoded images and sizes. The application checks supported MIME before decode, then empty/50 MiB bounds. The native app-owned temp child is pinned and verified; untrusted sources open no-follow; writes and session cleanup are descriptor-relative and exclusive, removing partial writes; deletion revalidates the root and never removes foreign files. See the [screenshot path contract](session-launch-workflows.md#screenshot-intake). Ordinary prompt batches reuse the guided image-copy primitive (T1383) and keep UI history human-only without rewriting transcripts.
- **`pi_rpc_diff`** decodes raw Pi argument aliases and numbered diff lines; domain `pi_history::diff` projects replacements and hunks with Unicode byte caps and truthful provenance (tool-result context is never shown as a full file). `pi_protocol` owns shared decoding and diagnostic redaction, including resolving relative tool paths against the selected workspace. Command discovery is outer-only: shallow `.agents/commands/*.md`, first H1, native order, legacy `.claude` ignored.
``````````

### 9. docs/backend-architecture.md — Live Pi lifecycle (T0985) (baseline L570)

``````````text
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
``````````

### 10. docs/backend-architecture.md — Task publication, start and continuation authority (T0987) (baseline L712)

``````````text
Static wiring remains `lib.rs` / `task_start_ops.rs` → native channels and ledger
transactions → application `task_authority::{publication, ready, start, successor}`.
Domain `task_authority` owns the existing strict serde evidence values; no duplicate
wire models, schema changes or persisted permission tokens were introduced.
``````````

### 11. docs/backend-architecture.md — Task publication, start and continuation authority (T0987) (baseline L717)

``````````text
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
``````````

### 12. docs/backend-architecture.md — Native diagnostics and platform services (T0989) (baseline L816)

``````````text
Static wiring remains `lib.rs` → `transport::get_memory_snapshot` → `memory_ops`.
Domain `native_diagnostics` owns plain process/usage facts, Pi/defunct classification
and stable-cohort validation. No native handles, Tauri, clock reads, process/cache
state or FFI enters the core. T1285 removes About's exclusive stale-child cleanup
command, application effect port/result and memory-reclaim restart adapter/handoff;
there is no alternate cleanup/restart entrypoint. Ordinary Pi session shutdown and
workspace effect coordination remain independently owned; production startup has no singleton gate.
``````````

### 13. docs/backend-architecture.md — Native diagnostics and platform services (T0989) (baseline L824)

``````````text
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
  main-document reload facts. It retains numeric totals and same-sample Backend and
  Frontend components, times and safe identities, not process payloads. Component
  sums must match the safe total; there is no collector, disk IO or user-content ownership.
  Existing serialized snapshot responses carry a revision-bound chart cut; full
  native restart clears it. See [caps and projection rules](preferences-diagnostics.md#memory-indicator-visibility-and-current-run-history-t1347).
- **Authority limit:** sampling is read-only. Cached footprint and domain process
  facts grant no termination, restart or session-close authority. The separate
  [frontend recovery checkpoint owner](frontend-reset-recovery.md) preserves genuine
  document-loss recovery; it has no memory-threshold admission or attempt latch.
``````````

### 14. docs/backend-architecture.md — Native diagnostics and platform services (T0989) (baseline L849)

``````````text
| Module                       | Why it stays outer / lifetime and authority                                                                                                                                                                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev_process_ops.rs`         | Environment/root/runtime admission and v1 cleanup transport/result presentation. Safe stale-group eligibility and execution belong to the external harness, not a duplicate Rust policy. Disabled/missing-root/runtime skips, partial errors and RSS report fields remain unchanged.          |
| `screenshot_ops.rs`          | PNG data-URL decoding/signature check and concrete output write; no independent business use case. Parent creation still precedes payload validation, valid signature-only bytes remain accepted, existing output is preserved on rejected payload. No new path authority or size constraint. |
| `state_log.rs`               | Diagnostic filesystem adapter: real date, environment routing, 10 MiB rotation, ten-file pruning, append/flush lock and release/force exposure. Rotation-before-write-lock ordering and partial failures remain unchanged; no new persistence abstraction.                                    |
| `webview_origin.rs`          | Tauri asset resolver and HTTP/CSP/header encoding. Framework resolver owns asset path handling; fixed origin, missing 404 and invalid-header omission stay unchanged. No new filesystem asset reader or permission policy.                                                                    |
| `dev_bridge.rs`              | Loopback HTTP, bounded request/result correlation, Tauri events and debug/full/capture-only exposure are transport mechanics. No additional command or production exposure.                                                                                                                   |
| `dock_icon.m`, `../build.rs` | Objective-C/AppKit icon lifetime, native compilation and build resource wiring; no domain policy. `lib.rs` remains registration/composition (final reconciliation T0990).                                                                                                                     |
``````````

### 15. docs/backend-architecture.md — Native diagnostics and platform services (T0989) (baseline L858)

``````````text
This outer composition has two narrow native bridge routes (T1239):
`web-inspector-status` and disable-only `web-inspector-revoke`. The bridge obtains
fresh app birth identity through `memory_ops::current_app_identity` (no cache or
process discovery), validates a closed identity-bound request, and delegates only
read/disable to `web_inspector_ops`. `dev_bridge` is its own `dev-bridge`
capability: its single `native-platform` pair in `backend-ownership.json` exists
for these two routes, the exact `nativeOpsEdges` entries limit it to those two ops
modules, and only `composition` may reference the bridge. Other ops edges remain
rejected. Native acknowledged
state, not a DOM button or frontend event, owns admission/cleanup. There is no
inspection-enable route or generic production invocation. About can be closed.
``````````

### 16. docs/backend-architecture.md — Final composition and local reasoning (T0990) (baseline L876)

``````````text
`lib.rs` owns modules, managed-state registration, plugins, the invoke registry,
window/menu/dock setup and selected-workspace runtime wiring. `main.rs` calls
`run` only after production singleton admission (development omits that guard).
Process-lifetime admission is minimal (T1471, replacing T1441's overlap-only coordination);
normal release and dev-isolation process smoke remain required. `transport.rs` owns the unchanged
Tauri command signatures, off-thread delegation, wire responses and static
cross-capability wiring. Its About payload is deliberately outer: it contains
build/environment/runtime diagnostics rather than an inner business model.
`test_support.rs` is reachable only through explicit `cfg(test)` registration;
no inner API exports process/environment fixtures.
``````````

### 17. docs/backend-architecture.md — Final composition and local reasoning (T0990) (baseline L887)

``````````text
All shared values now import their actual domain owner directly, rather than
passing through native re-export facades. The historical references to T0990
import reconciliation below are resolved by this completion; no temporary
production migration adapter remains. Native selected-root, canonical-path,
Git-diff, live-session/channel and scheduler adapters remain necessary effects.
Their capability-pair dependencies and justification are checked, not a universal
exception for `workspace_ops`. Native Pi/start-channel authority remains explicit:
spawn rechecks the live claim through the acyclic native seam described below,
not through command transport or a service locator.
``````````

### 18. docs/backend-architecture.md — Final composition and local reasoning (T0990) (baseline L897)

``````````text
Inputs/results/errors/effect ordering for each capability are documented above.
Tauri names, argument names and registration order are pinned against the merged
predecessor in `src-tauri/command-contract.json` (91 commands), with the T1701 optional picker argument explicitly added to the existing snapshot command; omitted arguments retain the predecessor behavior. Native connected
serialization/failure tests supplement this static registration regression.
Existing command/event bodies, resource/lock lifetimes and managed-state setup
are preserved; the original connected transport tests moved without changing
assertions. This is not a protocol version, UI-intent or persistence change.
``````````

### 19. docs/backend-architecture.md — Final composition and local reasoning (T0990) (baseline L905)

``````````text
The `remote_ci_repair_task` command takes optional `run_locator` and `epic_path`
arguments (T1663). Its strict registration/argument
snapshot is intentionally updated for that approved protected-run boundary;
old task-bound inputs refuse new effects. All other command entries and the
strict equality guard remain unchanged.
``````````

### 20. docs/backend-architecture.md — Final composition and local reasoning (T0990) (baseline L911)

``````````text
The final Git-sync investigation starts at `lib.rs` registration, then
`transport::sync_workspace_on_pi_start` → native `git_ops` admission → application
`git_sync::execution` and domain paths. Unsafe local-ahead refusal can be explained
and tested in the core; the two-tip observation, exact diagnostic and retained
partial effects still need the native adapter/real-Git story. Compared with the
pilot, execution policy is not mixed with process mechanisms. Compared with
T0989, explicit transport adds one named file but removes root/type re-export
indirection. The same trade-off holds for the other capability investigations
above: OS errors, transaction/lock ownership and external helper policy still
require adapter reading. No speed or stronger atomicity claim is made.
``````````

### 21. docs/backend-architecture.md — Native Pi/task-start seam (T1020) (baseline L924)

``````````text
Before: `task_start_ops → pi_rpc_ops::RpcGlobalState` and
`pi_rpc_ops → task_start_ops::{StartClaim, channel}` formed a reciprocal dependency.
After:
``````````

### 22. docs/backend-architecture.md — Native Pi/task-start seam (T1020) (baseline L936)

``````````text
Creator delegation renewal (T1763) lives in `pi_live/delegation.rs`. Each handle
records the identity commands it has written. The stdout loop correlates Pi's
success response for the newest one. Renewal then provisions a delegation-only
channel outside the registry lock and installs it only while that generation and
that channel are still current. Revoked origins stay in the handle, bounded to 16,
for exact-request observation.
``````````

### 23. docs/backend-architecture.md — Native Pi/task-start seam (T1020) (baseline L961)

``````````text
`pi_live/start_tests.rs` characterizes real pending/claim commands, wire parity,
registry/channel lock scope, claim precedence, refusal with protected bytes, poisoned
locks, and owned-child cleanup after process-record failure. Existing raw-driver,
transport and successor stories remain. Exact ops edges plus focused negative
fixtures reject returning command-transport dependencies and a reverse dependency
from native task-start authority into the registry. T1022 additionally resolves
non-ops names and import/re-export routes, as described below.
``````````

### 24. docs/backend-architecture.md — Maintaining edges and regression evidence (baseline L1083)

``````````text
Before T1022, non-ops dependencies such as a newly named authority/command module
could evade the ops token rule. Fixtures now demonstrate rejection for direct,
grouped/renamed/qualified, nested and multi-hop re-export routes, while allowing
same-owner helpers, inward references, repeated references on a declared pair and
the native claim seam. They also protect cfg unions, comments/literals, basename
collisions, unknown owners, stale/unjustified/implicit pairs, declared core → outer
pairs, owner drift and unsupported constructs. Real-inventory tests exercise the
protected seams above. All preexisting Cargo/core/composition fixtures remain.
The unchanged local fast/final Rust and hosted Rust guardrail
entrypoints execute this suite; the exact script paths retain Rust classification.
``````````
