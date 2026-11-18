# Evidence — Rust backend boundaries and capability ownership

← [Rust backend boundaries and capability ownership](../backend-architecture.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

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

Inventory (paths relative to src-tauri/src; introduced by T0979):

- `workspace_ops/adapters.rs`, `workspace_ops/lifecycle_tests.rs`.
- `../crates/pivan-domain/src/workspace/files.rs`, `../crates/pivan-domain/src/workspace/lifecycle.rs`.
- `../crates/pivan-application/src/workspace/files.rs`, `../crates/pivan-application/src/workspace/lifecycle.rs`.
- `../crates/pivan-application/src/workspace/file_tests.rs`, `../crates/pivan-application/src/workspace/lifecycle_tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0980):

- `file_watcher/integration_tests.rs`.
- `../crates/pivan-domain/src/source_browser.rs`, `../crates/pivan-domain/src/watching.rs`.
- `../crates/pivan-application/src/source_browser.rs`, `../crates/pivan-application/src/source_browser/tests.rs`.
- `../crates/pivan-application/src/watching.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0981):

- `git_ops/inspection.rs`.
- `../crates/pivan-domain/src/git_inspection.rs`.
- `../crates/pivan-application/src/git_inspection.rs`.
- `../crates/pivan-application/src/git_inspection/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0982):

- `git_ops/sync.rs`.
- `../crates/pivan-application/src/git_sync/execution.rs`.
- `../crates/pivan-application/src/git_sync/execution/tests.rs`.
- `../crates/pivan-application/src/git_sync/manual.rs`.
- `../crates/pivan-application/src/git_sync/manual/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0983):

- `prerequisite_ops/readiness_tests.rs`.
- `../crates/pivan-domain/src/readiness.rs`, `../crates/pivan-domain/src/readiness/validation.rs`.
- `../crates/pivan-application/src/readiness.rs`, `../crates/pivan-application/src/readiness/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0984):

- `pi_history.rs`, `pi_attachments.rs`, `pi_protocol.rs`, `pi_history/tests.rs`, `pi_history/story_tests.rs`.
- `../crates/pivan-domain/src/pi_history/mod.rs`, `../crates/pivan-domain/src/pi_history/settings.rs`, `../crates/pivan-domain/src/pi_history/attachments.rs`, `../crates/pivan-domain/src/pi_history/diff.rs`.
- `../crates/pivan-application/src/pi_history/mod.rs`, `../crates/pivan-application/src/pi_history/settings.rs`, `../crates/pivan-application/src/pi_history/attachments.rs`, `../crates/pivan-application/src/pi_history/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0985):

- `pi_live/wire.rs`, `pi_live/commands.rs`, `pi_live/events.rs`, `pi_live/tests.rs`.
- `../crates/pivan-domain/src/pi_live/mod.rs`.
- `../crates/pivan-application/src/pi_live/mod.rs`, `../crates/pivan-application/src/pi_live/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0986):

- `pi_auth_ops/tests.rs`, `pi_auth_ops/story_tests.rs`; adapter helper `pi_auth_ops/helper.js`.
- `../crates/pivan-domain/src/pi_auth.rs`.
- `../crates/pivan-application/src/pi_auth/mod.rs`, `../crates/pivan-application/src/pi_auth/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0987):

- `task_created/publication.rs`, `task_start/evidence.rs`, `task_successor/evidence.rs`.
- `../crates/pivan-domain/src/task_authority.rs`, `../crates/pivan-domain/src/task_authority/successor.rs`.
- `../crates/pivan-application/src/task_authority/mod.rs`, `../crates/pivan-application/src/task_authority/publication.rs`, `../crates/pivan-application/src/task_authority/ready.rs`.
- `../crates/pivan-application/src/task_authority/start.rs`, `../crates/pivan-application/src/task_authority/successor.rs`, `../crates/pivan-application/src/task_authority/tests.rs`.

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

Inventory (paths relative to src-tauri/src; introduced by T0988):

- `ci_monitor_ops/github.rs`, `ci_monitor_ops/scheduler.rs`, `ci_monitor_ops/delivery.rs`, `ci_monitor_ops/tests.rs`.
- `remote_ci_ops/scheduler.rs`, `remote_ci_ops/delivery.rs`, `remote_ci_ops/tests.rs`.
- `local_ci_history/storage.rs`, `local_ci_history/tests.rs`.
- `../crates/pivan-domain/src/ci_monitor.rs`, `../crates/pivan-domain/src/remote_ci.rs`, `../crates/pivan-domain/src/local_ci_history.rs`, `../crates/pivan-domain/src/task_retention.rs`.
- `../crates/pivan-application/src/ci_monitor.rs`, `../crates/pivan-application/src/ci_monitor/tests.rs`.
- `../crates/pivan-application/src/remote_ci.rs`, `../crates/pivan-application/src/remote_ci/tests.rs`.
- `../crates/pivan-application/src/local_ci_history.rs`, `../crates/pivan-application/src/local_ci_history/tests.rs`.
- `../crates/pivan-application/src/task_retention.rs`, `../crates/pivan-application/src/task_retention/tests.rs`.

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
