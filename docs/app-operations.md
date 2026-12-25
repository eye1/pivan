# App operational interface

Pivan's native application uses `pivan-harness app` as a versioned JSON subprocess
transport. This namespace is independent of the task-oriented agent CLI. It is
an allowlist of domain operations, not a general command executor or a sandbox.
Both adapters use the packaged operational implementation and managed tools.

## Caller and effect inventory

| Production owner                                            | App operation                | Permitted effects / authority                                                                                                                                                              | Parity coverage                                                   |
| ----------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `prerequisite_ops::check_harness_validation`                | `workspace.validate`         | Read selected workspace; no repair. Readiness owns 10-second deadline and repair guidance.                                                                                                 | Native readiness and app contract tests; core validator tests     |
| `ci_monitor_ops::run_local_check_command`                   | `workspace.check-and-repair` | Explicit generated-summary repair followed by validation; existing strict-active-progress and local noise policy. Local scheduler/history remain native.                                   | Native Check tests; generated-progress repair and validator tests |
| `remote_ci_ops` observation                                 | `remote-ci.observe`          | GitHub reads, Git-private branch-health writes, finite task results and merged-PR measurements; no alarm reconciliation, notifications, merge, dispatch, finalize or cleanup. | Remote CI tests, observation-no-mutation contract                 |
| `git_ops::run_sync_progress`                                | `summaries.regenerate`       | Generated README/INDEX/epic status only, for explicit epic/task. Native conflict allowlist and marker checks remain upstream.                                                              | Native sync conflict tests; sync-progress tests                   |
| `task_created::ready::verified_digest`                      | `task.ready-verify`          | Read minimal consumed target files and return a directory-binding SHA-256 digest; no quality certificate, publication, consent, claim or launch mutation.                                  | Shared verifier/legacy parity and guided-create claim tests       |
| `task_created::ready`                                       | `task.ready-produce`         | Generated summaries and one exclusive ready request bound to the exact live origin and receipt; never claims or launches a worker.                                                         | Shared producer and native idle claim tests                       |
| `pi_rpc_ops::task_sessions::save`                           | `task.session-copies-save`   | Add or replace [saved session copies](kanban-workflows.md#saved-session-copies) in finished tasks' `kanban.json`; no Git, resource or lifecycle effect.                                   | Native saver and helper merge tests                               |
| `dev_process_ops`                                           | `processes.cleanup-safe`     | Existing safe-only process termination policy; explicit mutation intent. Native disabled/missing-workspace/runtime skips and partial errors retained.                                      | Cleanup parser, safe-only and app contract tests                  |
| `managed_git_tools`, `runtime_cli_tools`, `harness_runtime` | Already separated            | Managed tool selection, runtime constants and readiness are typed internal contracts, not agent command invocations.                                                                       | Existing managed-tool/runtime tests                               |
| Pi startup `task_scratch`, task identity/created protocols  | Already separated            | Embedded pure path/protocol resources; Pi RPC remains independent.                                                                                                                         | Existing scratch/protocol/package tests                           |

Inventory searches cover native `pivan-harness` resolution, private `rh-*.py`
paths and runtime references. CLI examples in diagnostics and conflict previews
are intentional operator guidance, not app execution. Test fixtures are not
production callers. Native Git/file operations remain native.

`remote-ci.observe` can record [change size](cli/source.md#pr-change-size-breakdown)
(`pr-change-size-record`) and [CI time](cli/source.md#pr-ci-time) (`pr-ci-time-record`)
for provider-merged task PRs within the observation budget.

`task_retention_ops` additionally owns `retention.sweep` (`task-local-resource-deletion`, `origin-branch-deletion` and `system-temp-deletion` effects), with `retention.inspect` as a read-only domain operation. Task resources come from the selected workspace's ownership records; the [system temp folder pass](task-scratch.md#system-temp-folder) uses the application environment. Neither operation accepts frontend-supplied deletion paths. See [terminal-task retention](task-scratch.md#automatic-terminal-task-retention) for eligibility, admission, ownership and evidence-expiry rules. Scheduling does not depend on Pi or Remote CI readiness. Open/resume sweeps are immediate; subsequent sweeps run one hour after completion. Lifecycle/CI hints and eligibility deadlines never accelerate cleanup or grant deletion authority.

## Wire contract v1

One request on stdin and one response on stdout. Request fields are `version: 1`,
`id` (nonempty correlation string), `operation`, `workspace` (exact absolute
workspace root), and `payload` (operation-specific object). Unknown fields and
operations are rejected before effects. `capabilities` needs no workspace and
returns the supported version and operation names. Every operation validates v1
before work; consumers must reject a mismatched or uncorrelated response rather
than falling back to agent commands.

Results contain `version`, `id`, `operation`, `ok`, `result`, `effects`, and
`error`. Effects describe the operation's permitted effect classes, not a claim
that every possible write occurred. Domain results retain actual exit status,
bounded diagnostics and structured counts/partial errors where applicable.
Envelope errors use `invalid-request`, `incompatible`, `unavailable`, `conflict`
or `failed`. Completed domain evaluations can be `ok: true` while reporting a
nonzero validation `exitCode`, failed/unavailable branch facts, or partial
cleanup errors; those are not validation/mutation success. Retired delegation
routes refuse without new execution effects. Interrupted native calls report
cancelled/timed-out with unknown effects; reconcile before retry. Malformed
operation-specific results and unexpected effect declarations are rejected.

`remote-ci.observe` retains its empty payload and additionally accepts only
`{"refreshMetadata": true}` (or `false`) with a strict boolean. This is monitoring data
intent, never merge/Repair/finite-result or execution authority. Observation retains
its single-flight/time bounds. Compatible source/native/helper
adoption is required; old participants reject the new field without fallback.

`task.ready-verify` accepts only `taskPath` and returns `digest`. It shares the
legacy task-ready verifier without publishing or authorizing a launch. The digest
binds canonical directory path/device/inode, not packet prose. A bounded regular
UTF-8 checklist and supported optional Kanban JSON are consumed; active creation,
explicit Proposed/Done/Cancelled and task lock remain exclusions. Missing/empty
plan, trace, spec/exemption, navigation or generated INDEX/progress are advisory,
not required inputs. Those unused files are not read. Existing checklist/plan lint
and workspace validation remain separately invoked diagnostics. The
originating native channel still owns consent, immutable publication identity,
digest comparison, claims and launch-time revalidation. Verification remains
task-scoped, not a new workspace-wide readiness gate. The shared session-facing
`task-start` API is separate: [live session authority or verified planner handoff](task-successors.md)
authorizes requests and the normal dispatcher owns launch. A read-only readiness
response is never consent.

`retention.sweep` requires `parentPid`, a string generated from the native process ID, which must match a bounded live ancestor chain (Python launchers may intervene). Native retention uses `app --parent-stream`: one newline-terminated JSON request, with stdin kept open as a parent-lifetime capability. EOF requests cancellation and parent loss stops subsequent destructive operations; no guessed launcher/Python PID is signalled. Older runtimes reject the unsupported transport rather than receiving a fallback mutation. `retention.inspect` has an empty payload and neither persists grace nor deletes resources. Both return schema-v1 bounded counts/items distinguishing scratch, physical worktrees and `origin-branch`; eligibility is not advance deletion permission. `nextSweepSeconds` is fixed at 3600, never an arbitrary target or clock override. Current canonical status and owner-written zoned `Closed at` supply inclusive elapsed eligibility for task resources, using the captured App Settings periods. Scheduled apply also reports best-effort `systemTemp` counts separately when admitted outside an exact-resource smoke scope. Missing or invalid essential closure state retains resources. Physical disposal uses guarded force Git removal, preserving refs, task/scratch and CI history. Independent exact ownership, current association and concrete target safeguards remain; origin refs use observed-SHA conditional deletion to the pinned origin, with server protection/refusals binding. See [canonical retention policy](task-scratch.md#automatic-terminal-task-retention). Only authoritative absence is reported deleted; unknown effects retain a durable reconciliation identity. Branch calls/scans are bounded and cancellation-aware; one branch refusal cannot veto sibling or local-resource processing. Local heads/tracking refs, task/CI history and primary clones remain untouched. Matching native/helper effect inventories are required; old participants reject skew rather than fall back to a different deletion path.

Source-native retention diagnostics may add only the string `smokeScope` to a
`retention.inspect` or `retention.sweep` payload. It identifies a bounded, nonredirected
manifest under selected-workspace `scratch.noindex/<epic-id>/<task-id>/retention-smoke/`.
Schema-v1 scope names exact workspace/repository/task identities, Pivan-only canonical
targets and origin refs; it can only exclude candidates and always excludes scratch
and participant retirement. Normal lifecycle/age/ownership/provider proofs and all
competitor discovery remain mandatory. Changed/unknown/malformed scope refuses before
effects; old runtimes reject this optional field without fallback. The native
source-test-only `RetentionSmoke` adapter exercises this same operation; no production
UI, new cleanup settings or general arbitrary-path API is added. A manifest is not
live-effect authority. See [registration reconciliation and scope](task-scratch.md#automatic-terminal-task-retention).

`remote-ci.merge-control`, `remote-ci.merge-handoff` and `remote-ci.execute-delegation`
are unsupported app operations. Old app-interface requests refuse before effects.
Native/application observation never merges or starts a session. The task-start
channel ignores leftover merge and handoff request or outcome files without writing
new outcomes. See [merge compatibility](monitoring-workflows.md#exact-revocable-unattended-merge)
for historical records, foreground delivery and how to reconcile unknown effects.

## Saved session copies

`task.session-copies-save` (effect `task-session-copies`) takes string `batch`, at most 512 KiB: `{tasks: [{taskPath, sessions}]}`, where each session is a [saved copy](kanban-workflows.md#saved-session-copies) computed by the app. Per task it takes the Kanban writer without waiting, checks that the task is still finished, merges entries by `file` into the bytes it read and writes only if they are unchanged. It returns `{written, skipped: [{taskPath, reason}]}`; a skipped task does not stop the batch. It does not bump the resource generation, because no resource is admitted and a bump after closing would block worktree settlement.

## Guided ready production

`task.ready-inspect` accepts `taskPath` and optional `intent: "idle-handoff"`. It reuses the target verifier without scanning unrelated tickets or generated INDEX. It returns `{ready: true}` or `{ready: false, reason}` for a completed check; IO, capability or transport failures remain envelope errors. The idle intent requires explicit finalization and excludes dependent tickets, just as idle production does. Native successor inspection checks canonical same-workspace paths and unattempted ownership without opening the ledger; frontend dispatcher prefiltering and serialized, debounced, short-circuit probes limit work. Inspection returns no digest, consent or claim.

`task.ready-produce` accepts only `taskPath`, `channel`, `origin` and `eventId`.
The native caller checks live consent and the selected workspace before invoking it
for a validated receipt. The shared creator producer returns `retained`, `skipped`,
`sync-failed` or `unavailable`; only native claim can consume a written request.
See [guided autostart](guided-publication-events.md#opt-in-verified-implementation-handoff).

## Deterministic owning Remote CI Repair

Repair starts from a failed Remote CI run link (operator-chosen owning epic, Done included) or [duty](#duty-run-facts-and-decline); observation never calls these.

**`remote-ci.repair-inspect`** (no effects) takes only string `runLocator` (serialized `protected-run-v2`: repository and numeric ID, workflow ID/path/name, event/ref/head/run/positive attempt). It returns current `runId`, `attempt`, `headSha`, `scope: protected-run-v2`, one literal serialized `selection`, identical verified-only `epics` and `availableEpics`, required `destinationDiagnostics: {epicPath, label, kind: "setup-required"|"unavailable", message}[]` and `failures[]` (`jobId`, authoritative `name`, `jobUrl`, `conclusion`), normalized by job ID (successful/skipped jobs are not failures).

- Catalog clone fetch/push identity, exact primary Git root and provider repository/workflow/run/event/head/actually-protected ref/complete attempt jobs must agree, with final attempt, repository and protected-tip rechecks after pagination. PR events and unprotected feature contexts refuse.
- At most 64 failed jobs and 16,000 serialized characters; excess refuses the whole snapshot. Missing, non-failed, unavailable, stale or ambiguous evidence refuses. Provider reads share the bounded attempt owner and a 45-second budget, with no network fallback.
- **No-job runs.** A provider-complete `total_count=0, jobs=[]` on a freshly verified adverse run returns `failures: []` plus exactly `runFailure: {kind: "no-jobs", status: "completed", conclusion: "failure"|"timed_out"|"action_required", runUrl: <canonical run URL>, cause: null}`, frozen in `selection` too; native rejects bare empty or contradictory unions. No cause is inferred and no jobs are invented. A nonempty inventory without eligible failures, missing counts and partial inventories still refuse.
- Inspection errors offer a no-task/no-worker refresh. A newer running, adverse or successful attempt is described without rebinding the selected attempt.

**Epic choice.** Only fully verified candidates are selectable: declared clone/provider identity plus committed clean primary/main saved-CI setup must match the failed repository and exact branch/base. Exactly one candidate may preselect; zero or several need an explicit choice. Unrelated active epics are excluded, there is no default epic and no catalog write. Diagnostics (at most 100, messages up to 512 characters) explain nonselectable matches; verified lists are unique-path, identical and at most 100. Missing diagnostics, mismatched lists or unknown kinds refuse. CI=no contradicting the base's actual failed run refuses to the setup owner. Inspection and Cancel never reopen epics.

**`remote-ci.repair-create`** takes only string `epicPath`, the exact `selection` (at most 16,000 characters) and `action` (`create-only|create-and-start`); the UI offers one final Create and start gesture. The selection's `_destinations` map freezes each verified directory/catalog/base/clone binding, compared again at allocation. The whole snapshot must match fresh provider facts (all failed job IDs, names, URLs, conclusions, attempt, head, workflow) or it refuses before allocation. Effect: `exact-task-publication`, never a worker. It shares [Git locking](git-workflows.md#managed-git-mutation-locking), reservation, publication, validators and pending recovery. The repair packet freezes run provenance and leaves diagnosis, remedy and validation open: the worker must dispose every originally failed job (or, for a no-job run, the run-level failure), and one passing job or an empty inventory does not prove whole-run repair.

**Records and identity.** Git-private schema-v1 records keyed by `protected-run-v2` (canonical workspace path/inode, provider repository/name/numeric ID, run/positive attempt/scope only) hold immutable sorted failure facts; a changed same-key inventory refuses. Duplicate gestures, parent/job links and different epic choices return the retained owner unless the record proves a no-effect refusal. Records with issued effects are reconciled or returned, never recreated. Historical job/run-v1 records are unchanged; incompatible records and other overlapping owners still refuse new allocation.

A protected-run record proves a no-effect refusal only with `start.state: refused`, a nonempty `error`, explicit null `attemptPath` and `taskPath`, no publication result (empty or absent `result`), and no `reconciliationError`. Such a record does not own the run for overlap checks. A fresh Repair for that key rechecks overlap, provider facts and destination under the same creation lock before reusing the record in place. It keeps up to five prior errors in `refusals: [{error}]` (1,200 characters per error). An interrupted request without a recorded refusal still replays.

Results expose `key`, `taskPath`/`taskId`, `publication.state` (`published|pending|uncertain`), `start.state`, `replayed` and `nextAction`. Only a no-effect refusal adds `retryable: true` and a next action to try Repair again after resolving the cause. A new attempt under that key returns `replayed: false`. Create-only gives a Not started task (null scheduler/owner, no source allocation) whose next action is ordinary Kanban Start.

**Start.** Only an initial explicit create-and-start gesture may return `start: authorized`; native keeps that gesture/key/target in bounded live-only memory (lost on restart). The dispatcher passes `repairStartKey` in the normal startup envelope. **`remote-ci.repair-start`** takes string `key`, `taskPath`, `rpcSessionId`, `sessionPath` (effect `repair-start-commitment`): under normal worker/start/resource exclusion, native consumes the live gesture once and the helper re-verifies the protected failure, epic/catalog/base/clone binding, published task readiness, owner controls and scheduler/session linkage, fsyncs once, and returns `status: committed` with those identities. Only the normal prompt acknowledgment promotes the lifecycle. Legacy task-bound/feature payloads and Start keys, and mixed origins, refuse. Unknown spawn keeps the commitment and cannot replay; recovery after publication keeps the task and never deletes it. Nothing re-starts repairs after restart.

No original task is required or synthesized; the new task owns resources, PR, CI and finalization, and historical tasks are untouched. This same-user local interface is not authentication against same-user code. The disposable `remote-ci-repair` fixture substitutes only provider/Pi transport.

## Duty run facts and decline

[`duty repair`](session-event-workflows.md#duty) uses `repair-inspect` and `repair-create` with `create-only` and the duty session's own epic.

**`remote-ci.run-facts`** (no effects) takes string `query`: JSON `{epics, runs: [{repository, runId, attempt}]}`. It reads catalogs and repair records only, never a provider. It returns per epic `{repositories}` (lowercase `owner/name` listed under `repositories`) or `{error}`, and per run `repair: {taskPath, open}|null` (`open`: created without a start and not started since) and the `declined` reason or null.

**`remote-ci.run-decline`** (effect `repair-decision-record`) takes string `decision`: JSON `{repository, repositoryId, runId, attempt, reason}`, the reason one nonblank line of at most 120 characters. Under the creation lock it refuses when a repair task exists for any attempt of the run, otherwise writes the record of that attempt with `start.state: declined`. A declined record never owns the run: a later Repair proceeds as on a fresh run.

## Exact pending task publication

`task.publication-reconcile` accepts only bounded string `requestPath` and `origin`
and declares `exact-task-publication`. The live native creation channel validates
its exact immutable pending request and originating workspace/directory before the
existing workspace Git owner admits it under current root and generation,
dev gate, resource lease and [native Git owner](git-workflows.md#managed-git-mutation-locking). The helper revalidates request schema,
origin, local identity/artifacts, fresh remote state, collision/ancestry and saved
Stop/Pause before a single pinned-SHA push. No staging/reset/rebase, arbitrary Git,
source delivery, sync enablement, generic queue or Start is available through it.

The result is the additive typed helper outcome, never publication success merely
because the envelope is `ok`. A durable exact claim precedes the one effect;
unknown or known-refused effects retain that claim/result and never push again.
Fresh proof may later recover the original publication receipt. Off/unavailable
before admission retains creator responsibility. A 120-second native transport
limit preserves unknown effects for same-request observation, not blind replay.
Matching app/helper capability is required; unsupported old operations fail without
agent-CLI fallback. See [pending semantics](cli/task.md#opt-in-recoverable-pending-publication).

## Lifecycle, delivery and rollback

The native boundary owns bounded subprocess lifetime and bounded diagnostics.
Workspace and task readiness use 10 seconds; local Check/summary regeneration/cleanup use 120
seconds; remote sweeps use 180 seconds. Remote observation additionally
limits provider work to 150 seconds per sweep and 45 seconds per task, clipping each
30-second maximum read to remaining time. Exhaustion preserves retained
requests/history and reports deferred unavailable observations without blind replay;
subsequent normal sweeps rotate toward the tail. Optional rerun-safe terminal-job
reuse never caches admission/control or grants delegation. The unchanged hard
timeout can still interrupt filesystem/transport work and requires reconciliation.
A timeout terminates the owned
process group and reports an unknown effect for mutations, never success.
Retention sweeps have a 1,800-second outer safety deadline, with shorter per-probe/Git deadlines. Ordinary retention cancellation closes the parent's request stream without signalling processes: already-started work finishes/reports, and EOF is checked before each subsequent mutation. Hard timeout still reports uncertain partial effects requiring reconciliation. Scheduling remains serial and rate-conscious. Stop/workspace replacement must
suppress stale publication. Local and remote snapshot events carry workspace
identity and their frontend listeners reject foreign/cancelled results; no
global worker or Pi polling loop is introduced.
Local writes retain concurrent-change checks and no-op write avoidance. Shell startup hooks (`BASH_ENV`/`ENV`) cannot replace the
explicit workspace/interpreter. App local Check ignores inherited agent/CI
change-scope selectors; legacy CLI scope options remain supported.

For isolated contributor smoke, debug builds accept an absolute
`PIVAN_APP_OPERATIONS_CLI` launcher implementing this same contract. Release
builds ignore it. Mutation smoke must use fixture GitHub/signal adapters, never
unrelated real PRs or processes.

Terminal evidence is not an app-operation or Pi preparation prerequisite.
The retired creation initializer/descriptor/global report handshake has no alternate
legacy admission route. Optional utilities refuse only their own damaged input;
absent/present/damaged historical records remain unchanged through ordinary work.
Existing app wire, task identity/publication, Start, target/writer/worker and provider
controls still protect their concrete operations, including unknown mutating formats.
No new universal capability handshake replaces the removed one.

New app/new runtime is the supported pair. For mechanical launch readiness,
pair the source helper/native participants: existing content-digest ready
requests are retained and rejected as incompatible target bindings, never migrated
or replayed. Old participants may still refuse packet gaps; report that limitation,
not a legacy-helper fallback. Public command/DTO shapes remain unchanged. New app/old runtime
fails actionably with compatible installer guidance, without unsafe fallback.
The installer carries the complete package, so the interface does not depend on
a source checkout. Roll back app and runtime together. Old strict v1 readers refuse v2 merge records;
restore compatible readers or forward-fix rather than erase history. An external
merge cannot be rolled back by metadata. A later compatible unified installer is
required for operator delivery. This interface grants no authority to install,
release, restart the operator app or align other workspaces.
