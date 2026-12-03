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
| `remote_ci_ops` observation                                 | `remote-ci.observe`          | GitHub reads and Git-private versioned branch-health writes only; finite task results, never historical task-alarm reconciliation, notification delivery, merge/dispatch/finalize/cleanup. | Remote CI tests, observation-no-mutation contract                 |
| `git_ops::run_sync_progress`                                | `summaries.regenerate`       | Generated README/INDEX/epic status only, for explicit epic/task. Native conflict allowlist and marker checks remain upstream.                                                              | Native sync conflict tests; sync-progress tests                   |
| `task_created::ready::verified_digest`                      | `task.ready-verify`          | Read minimal consumed target files and return a directory-binding SHA-256 digest; no quality certificate, publication, consent, claim or launch mutation.                                  | Shared verifier/legacy parity and guided-create claim tests       |
| `dev_process_ops`                                           | `processes.cleanup-safe`     | Existing safe-only process termination policy; explicit mutation intent. Native disabled/missing-workspace/runtime skips and partial errors retained.                                      | Cleanup parser, safe-only and app contract tests                  |
| `managed_git_tools`, `runtime_cli_tools`, `harness_runtime` | Already separated            | Managed tool selection, runtime constants and readiness are typed internal contracts, not agent command invocations.                                                                       | Existing managed-tool/runtime tests                               |
| Pi startup `task_scratch`, task identity/created protocols  | Already separated            | Embedded pure path/protocol resources; Pi RPC remains independent.                                                                                                                         | Existing scratch/protocol/package tests                           |

Inventory searches cover native `pivan-harness` resolution, private `rh-*.py`
paths and runtime references. CLI examples in diagnostics and conflict previews
are intentional operator guidance, not app execution. Test fixtures are not
production callers. Native Git/file operations remain native.

`task_retention_ops` additionally owns `retention.sweep` (`task-local-resource-deletion` and `origin-branch-deletion` effects), with `retention.inspect` as a read-only domain operation. They resolve candidates only from the selected workspace, never frontend-supplied deletion paths. See [terminal-task retention](task-scratch.md#automatic-terminal-task-retention) for eligibility, admission, ownership and evidence-expiry rules. Scheduling does not depend on Pi or Remote CI readiness. Open/resume sweeps are immediate; subsequent sweeps run one hour after completion. Lifecycle/CI hints and eligibility deadlines never accelerate cleanup or grant deletion authority.

<a id="storage-proof-observation-t1512"></a>

## Storage proof observation

`storage.disposable-inventory` remains a legacy read-only compatibility operation
with an empty payload and no permitted effects. The native storage display no
longer calls it: physical folder membership is observed in its existing
safe traversal, not inferred from deletion permission. The operation reuses the reviewed category
proof semantics, including exact genuine historical markers without a retention override. It only enumerates the exact selected-workspace private category
registration directory (at most 16,384 entries/five seconds), reusing current
`task_scratch_categories.verify`. It returns `{targets: [{path, device, inode}],
complete}`; missing state is a complete empty inventory, while unavailable/bounded
inventory is explicitly incomplete. Stale, foreign, replaced, missing or
malformed registrations/markers yield no disposable target. An exact historical
preserve-recovery-v1 marker under complete genuine disposable proof remains included;
inspection never clears or rewrites it. No task contents/global
ID validation, allocation, adoption, category/receipt/clock write, retention or
cleanup occurs. Its transport deadline remains ten seconds. Older native clients
may still use these identities for proof-based carving; this operation does not
certify the new physical display partition or change cleanup eligibility.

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
intent, never merge/Repair/finite-result or execution authority. Native scheduled
requests coalesce it through the existing admission/cooldown; direct observation
retains its existing single-flight/time bounds. Compatible source/native/helper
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
`task-start` API is separate: native session/message or planner publication
provenance authorizes requests and the normal dispatcher owns launch. Coding
models may interpret explicit operator chat; a read-only readiness response is
never consent. See [task chains and session starts](task-successors.md).

`task.ready-inspect` accepts only `taskPath` and reuses the same target-scoped verifier for display, without scanning unrelated packets or generated INDEX: `{ready: true}` or `{ready: false, reason}` for a completed readiness rejection. IO, unavailable capability and transport failures remain envelope errors, not false absence. Native successor inspection first checks canonical same-workspace paths and unattempted ownership without opening the ledger; frontend dispatcher prefiltering and serialized, debounced, short-circuit probes limit work. No digest/consent/claim is granted by inspection, and launch-time `task.ready-verify` is unchanged.

`retention.sweep` requires `parentPid`, a string generated from the native process ID, which must match a bounded live ancestor chain (Python launchers may intervene). Native retention uses `app --parent-stream`: one newline-terminated JSON request, with stdin kept open as a parent-lifetime capability. EOF requests cancellation and parent loss stops subsequent destructive operations; no guessed launcher/Python PID is signalled. Older runtimes reject the unsupported transport rather than receiving a fallback mutation. `retention.inspect` has an empty payload and neither persists grace nor deletes resources. Both return schema-v1 bounded counts/items distinguishing scratch, physical worktrees and `origin-branch`; eligibility is not advance deletion permission. `nextSweepSeconds` is fixed at 3600, never an arbitrary target or clock override. Current canonical status and owner-written zoned `Closed at` supply inclusive elapsed eligibility: six hours for physical worktrees/registrations, 48 hours for scratch and seven days for associated origin feature refs. Missing or invalid essential closure state retains resources. Physical disposal uses guarded force Git removal, preserving refs, task/scratch and CI history. Independent exact ownership, current association and concrete target safeguards remain; origin refs use observed-SHA conditional deletion to the pinned origin, with server protection/refusals binding. See [canonical retention policy](task-scratch.md#automatic-terminal-task-retention). Only authoritative absence is reported deleted; unknown effects retain a durable reconciliation identity. Branch calls/scans are bounded and cancellation-aware; one branch refusal cannot veto sibling or local-resource processing. Local heads/tracking refs, task/CI history and primary clones remain untouched. Matching native/helper effect inventories are required; old participants reject skew rather than fall back to a different deletion path.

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

Native operations and portable capabilities have no `remote-ci.execute-delegation`
or `remote-ci.merge-handoff`. Old requests refuse with no effects,
including direct helper attempts. Native/application observation has no executor
port, ignores old helper identities, and never merges or starts a session.
Ordinary foreground delivery uses bounded `task-ci-wait` and the independently
checked foreground merge helper; post-merge CI remains asynchronous.

`remote-ci.merge-control` takes string fields `taskPath`, `requestId`, `action`
(`inspect|revoke`; `grant` always refuses), `expectedHead`, `baseBranch`, `generation`, `origin`
(`ui|chat`) and `messageId` (native chat message ID, or `none` for UI).
Its declared effect is `merge-delegation-control`, never merge or launch.
Inspection writes nothing. Native UI/chat producers establish origin; this local
app subprocess interface is not a sandbox against arbitrary same-user code.
The result names the task/request/repository/PR/head/base, generation, current
state, control history, `inFlight` and acknowledgment message. History is bounded
at 128 events; retained histories are never rewritten to make new effect capacity. Capacity never authorizes deleting history or replaying a merge.

Task Details exposes no merge-delegation controls. Legacy controls
and v2 handoffs remain inspectable/revocable through genuine chat, which reuses live
native operator-message membership, not editable message files:
the native `remote-ci.merge-control` operation; the former `pivan-harness task-merge`
CLI command is retired because unattended merging is gone and these records are inert. The model interprets the operator's actual intent;
generated prompts and tool output never supply consent. Native acknowledgment
names the queued effect; unknown/timeout is not acknowledgment or permission to
retry. No new session, launch ledger or foreground-work consent ritual is added.

No new native handoff support is advertised. Stale channel requests without an
outcome receive a retained retirement refusal without calling a helper; existing
unknown/acknowledged outcomes remain unchanged and never replay. Strict historical
v1/v2 readers preserve provenance/opaque fields. Marked/unknown effects reconcile
provider observations only; an already-issued external request can still complete.
For live-effect limits, see [merge compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230);
for installed participants, apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery).

<a id="deterministic-owning-remote-ci-repair-t1545"></a>

## Deterministic owning Remote CI Repair

Repair starts only from a failed protected-run link in Remote CI, with an operator-chosen owning epic (canonical Done owners included); observation never calls these operations.

**`remote-ci.repair-inspect`** (no effects) takes only string `runLocator` (serialized `protected-run-v2`: repository and numeric ID, workflow ID/path/name, event/ref/head/run/positive attempt). It returns current `runId`, `attempt`, `headSha`, `scope: protected-run-v2`, one literal serialized `selection`, identical verified-only `epics` and `availableEpics`, required `destinationDiagnostics: {epicPath, label, kind: "setup-required"|"unavailable", message}[]` and `failures[]` (`jobId`, authoritative `name`, `jobUrl`, `conclusion`), normalized by job ID (successful/skipped jobs are not failures).

- Catalog clone fetch/push identity, exact primary Git root and provider repository/workflow/run/event/head/actually-protected ref/complete attempt jobs must agree, with final attempt, repository and protected-tip rechecks after pagination. PR events and unprotected feature contexts refuse.
- At most 64 failed jobs and 16,000 serialized characters; excess refuses the whole snapshot. Missing, non-failed, unavailable, stale or ambiguous evidence refuses. Provider reads share the bounded attempt owner and a 45-second budget, with no network fallback.
- **No-job runs.** A provider-complete `total_count=0, jobs=[]` on a freshly verified adverse run returns `failures: []` plus exactly `runFailure: {kind: "no-jobs", status: "completed", conclusion: "failure"|"timed_out"|"action_required", runUrl: <canonical run URL>, cause: null}`, frozen in `selection` too; native rejects bare empty or contradictory unions. No cause is inferred and no jobs are invented. A nonempty inventory without eligible failures, missing counts and partial inventories still refuse.
- Inspection errors offer a no-task/no-worker refresh. A newer running, adverse or successful attempt is described without rebinding the selected attempt.

**Epic choice.** Only fully verified candidates are selectable: declared clone/provider identity plus committed clean primary/main saved-CI setup must match the failed repository and exact branch/base. Exactly one candidate may preselect; zero or several need an explicit choice. Unrelated active epics are excluded, there is no default epic and no catalog write. Diagnostics (at most 100, messages up to 512 characters) explain nonselectable matches; verified lists are unique-path, identical and at most 100. Missing diagnostics, mismatched lists or unknown kinds refuse. CI=no contradicting the base's actual failed run refuses to the setup owner. Inspection and Cancel never reopen epics.

**`remote-ci.repair-create`** takes only string `epicPath`, the exact `selection` (at most 16,000 characters) and `action` (`create-only|create-and-start`); the UI offers one final Create and start gesture. The selection's `_destinations` map freezes each verified directory/catalog/base/clone binding, compared again at allocation. The whole snapshot must match fresh provider facts (all failed job IDs, names, URLs, conclusions, attempt, head, workflow) or it refuses before allocation. Effect: `exact-task-publication`, never a worker. It shares the native Git mutex and the helper's creation exclusion, reservation, publication, packet validators and pending recovery. The repair packet freezes run provenance and leaves diagnosis, remedy and validation open: the worker must dispose every originally failed job (or, for a no-job run, the run-level failure), and one passing job or an empty inventory does not prove whole-run repair.

**Records and identity.** Git-private schema-v1 records keyed by `protected-run-v2` (canonical workspace path/inode, provider repository/name/numeric ID, run/positive attempt/scope only) hold immutable sorted failure facts; a changed same-key inventory refuses. Duplicate gestures, parent/job links and different epic choices return the retained owner. Historical job/run-v1 records are unchanged; cross-original/epic and different-attempt overlaps, and unknown records, refuse new allocation. Concurrent duplicates and restart keep the same task/attempt/commit/owner and never replay. Results expose `key`, `taskPath`/`taskId`, `publication.state` (`published|pending|uncertain`), `start.state`, `replayed` and an exact `nextAction`. Create-only gives a Not started task (null scheduler/owner, no source allocation) whose next action is ordinary Kanban Start.

**Start.** Only an initial explicit create-and-start gesture may return `start: authorized`; native keeps that gesture/key/target in bounded live-only memory (lost on restart). The dispatcher passes `repairStartKey` in the normal startup envelope. **`remote-ci.repair-start`** takes string `key`, `taskPath`, `rpcSessionId`, `sessionPath` (effect `repair-start-commitment`): under normal worker/start/resource exclusion, native consumes the live gesture once and the helper re-verifies the protected failure, epic/catalog/base/clone binding, published task readiness, owner controls and scheduler/session linkage, fsyncs once, and returns `status: committed` with those identities. Only the normal prompt acknowledgment promotes the lifecycle. Legacy task-bound/feature payloads and Start keys, and mixed origins, refuse. Unknown spawn keeps the commitment and cannot replay; recovery after publication keeps the task and never deletes it. Nothing re-starts repairs after restart.

No original task is required or synthesized; the new task owns resources, PR, CI and finalization, and historical tasks are untouched. This same-user local interface is not authentication against same-user code. The disposable `remote-ci-repair` fixture substitutes only provider/Pi transport.

## Exact pending task publication

`task.publication-reconcile` accepts only bounded string `requestPath` and `origin`
and declares `exact-task-publication`. The live native creation channel validates
its exact immutable pending request and originating workspace/directory before the
existing workspace Git owner admits it under current root/preference/generation,
dev gate, resource lease and Git mutex. The helper revalidates request schema,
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
agent-CLI fallback. See [pending semantics](pivan-harness-cli.md#opt-in-recoverable-pending-publication).

## Lifecycle, delivery and rollback

The native boundary owns bounded subprocess lifetime and bounded diagnostics.
Workspace and task readiness use 10 seconds; local Check/summary regeneration/cleanup use 120
seconds; remote sweeps/delegation use 180 seconds. Remote observation additionally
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
Concurrent delegated executions serialize per task and re-read persisted state;
remote head matching prevents merging a newly changed PR. Retry after uncertain
merge reconciles authoritative merged metadata and enrolls base CI, rather than
blindly merging again. Local writes retain concurrent-change checks and no-op
write avoidance. Shell startup hooks (`BASH_ENV`/`ENV`) cannot replace the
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
a source checkout. Roll back app and runtime together; persisted remote-CI
requests without explicit controls remain observable but never acquire a grant.
Version-2 session handoffs require matching native app/runtime/readers/guidance;
old strict v1 participants refuse v2. No automatic adoption or operator-message
fallback exists. New controls require matching readers; old strict participants refuse the affected
new representation rather than interpreting it through A3. The generation-bearing
execution payload intentionally rejects old callers, with no legacy merge fallback.
Drain or revoke queued controls before rollback; restore matching readers or forward-fix
rather than erase control/history. An external merge cannot be rolled back by metadata. A later compatible
unified installer is required for operator delivery. This interface grants no authority to install,
release, restart the operator app or align other workspaces.
