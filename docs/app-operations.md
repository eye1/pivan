# App operational interface

Pivan's native application uses `pivan-harness app` as a versioned JSON subprocess
transport. This namespace is independent of the task-oriented agent CLI. It is
an allowlist of domain operations, not a general command executor or a sandbox.
Both adapters use the packaged operational implementation and managed tools.

## Caller and effect inventory

| Production owner                                            | App operation                  | Permitted effects / authority                                                                                                                                               | Parity coverage                                                   |
| ----------------------------------------------------------- | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `prerequisite_ops::check_harness_validation`                | `workspace.validate`           | Read selected workspace; no repair. Readiness owns 10-second deadline and repair guidance.                                                                                  | Native readiness and app contract tests; core validator tests     |
| `ci_monitor_ops::run_local_check_command`                   | `workspace.check-and-repair`   | Explicit generated-summary repair followed by validation; existing strict-active-progress and local noise policy. Local scheduler/history remain native.                    | Native Check tests; generated-progress repair and validator tests |
| `remote_ci_ops` observation                                 | `remote-ci.observe`            | GitHub reads and local evidence writes only; never merge/dispatch/finalize/cleanup. Returns exact delegation identities.                                                    | Remote CI tests, observation-no-mutation contract                 |
| Live native task-delivery channel                           | `remote-ci.merge-handoff`      | Persist one exact pending-only session handoff; no merge, operator message or launch. Current native binding and structured gates required.                                 | Native/helper connected and negative/compatibility tests          |
| `remote_ci_ops` delegated execution                         | `remote-ci.execute-delegation` | Checked PR merge only with an exact current legacy grant or acknowledged v2 session handoff; merge-pending alone grants nothing. Local observations and base-CI enrollment. | Identity/gates/head-match/reconciliation tests                    |
| `git_ops::run_sync_progress`                                | `summaries.regenerate`         | Generated README/INDEX/epic status only, for explicit epic/task. Native conflict allowlist and marker checks remain upstream.                                               | Native sync conflict tests; sync-progress tests                   |
| `task_created::ready::verified_digest`                      | `task.ready-verify`            | Read minimal consumed target files and return a directory-binding SHA-256 digest; no quality certificate, publication, consent, claim or launch mutation.                   | Shared verifier/legacy parity and guided-create claim tests       |
| `dev_process_ops`                                           | `processes.cleanup-safe`       | Existing safe-only process termination policy; explicit mutation intent. Native disabled/missing-workspace/runtime skips and partial errors retained.                       | Cleanup parser, safe-only and app contract tests                  |
| `managed_git_tools`, `runtime_cli_tools`, `harness_runtime` | Already separated              | Managed tool selection, runtime constants and readiness are typed internal contracts, not agent command invocations.                                                        | Existing managed-tool/runtime tests                               |
| Pi startup `task_scratch`, task identity/created protocols  | Already separated              | Embedded pure path/protocol resources; Pi RPC remains independent.                                                                                                          | Existing scratch/protocol/package tests                           |

Inventory searches cover native `pivan-harness` resolution, private `rh-*.py`
paths and runtime references. CLI examples in diagnostics and conflict previews
are intentional operator guidance, not app execution. Test fixtures are not
production callers. Native Git/file operations remain native.

`task_retention_ops` additionally owns `retention.sweep` (`task-local-resource-deletion` and `origin-branch-deletion` effects), with `retention.inspect` as a read-only domain operation. They resolve candidates only from the selected workspace, never frontend-supplied deletion paths. See [terminal-task retention](task-scratch.md#automatic-terminal-task-retention) for eligibility, admission, ownership and evidence-expiry rules. Scheduling does not depend on Pi or Remote CI readiness. Open/resume sweeps are immediate; subsequent sweeps run one hour after completion. Lifecycle/CI hints and eligibility deadlines never accelerate cleanup or grant deletion authority.

## Storage proof observation (T1512)

`storage.disposable-inventory` remains a legacy read-only compatibility operation
with an empty payload and no permitted effects. The native storage display no
longer calls it (T1543): physical folder membership is observed in its existing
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
nonzero validation `exitCode`, failed/unavailable remote counts, or partial
cleanup errors; those are not validation/mutation success. Delegation refusals
persist `merge-refused` observation diagnostics. Interrupted native calls report
cancelled/timed-out with unknown effects; reconcile before retry. Malformed
operation-specific results and unexpected effect declarations are rejected.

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
manifest under selected-workspace `tmp/<epic-id>/<task-id>/retention-smoke/`.
Schema-v1 scope names exact workspace/repository/task identities, Pivan-only canonical
targets and origin refs; it can only exclude candidates and always excludes scratch
and participant retirement. Normal lifecycle/age/ownership/provider proofs and all
competitor discovery remain mandatory. Changed/unknown/malformed scope refuses before
effects; old runtimes reject this optional field without fallback. The native
source-test-only `RetentionSmoke` adapter exercises this same operation; no production
UI, new cleanup settings or general arbitrary-path API is added. A manifest is not
live-effect authority. See [registration reconciliation and scope](task-scratch.md#automatic-terminal-task-retention).

`remote-ci.execute-delegation` takes `taskPath`, `requestId`, `expectedHead` and
`expectedGeneration` (decimal string). This is a reference, not permission: the
executor rereads the exact request's explicit `mergeDelegation`, generation,
Stop/Pause and authoritative GitHub repository/PR/head/base immediately before
its execution marker. Version-2 handoffs also require current A3, no selected human
gate, no canonical forbidden merge-action token, and unchanged task inode. A3 aliases, general policy prose, local reports, guardrail
observations and lifecycle/worker outcomes neither grant nor revoke this effect.
Real provider/check/review/credential refusals remain facts and action limitations.
Legacy `kanban-remote-ci observe` is now fact-only; it cannot obtain implicit A3
merge permission. Ordinary foreground LLM delivery still follows its instructions.

`remote-ci.merge-control` takes string fields `taskPath`, `requestId`, `action`
(`inspect|grant|revoke`), `expectedHead`, `baseBranch`, `generation`, `origin`
(`ui|chat`) and `messageId` (native chat message ID, or `none` for UI).
Its declared effect is `merge-delegation-control`, never merge or launch.
Inspection writes nothing. Native UI/chat producers establish origin; this local
app subprocess interface is not a sandbox against arbitrary same-user code.
The result names the task/request/repository/PR/head/base, generation, current
state, control history, `inFlight` and acknowledgment message. History is bounded
at 128 events; new grants stop at 127 so the current grant always retains one
revocation slot. Capacity never authorizes deleting history or replaying a merge.

Task Details no longer exposes merge-delegation controls (T1425). Legacy controls
and v2 handoffs remain inspectable/revocable through genuine chat, which reuses live
native operator-message membership, not editable message files:
`pivan-harness task-merge <task> inspect --request-id <id>`, then `grant|revoke`
with `--request-id <id> --head <sha> --base <branch> --generation <n>
--operator-message latest`. The model interprets the operator's actual intent;
generated prompts and tool output never supply consent. Native acknowledgment
names the queued effect; unknown/timeout is not acknowledgment or permission to
retry. No new session, launch ledger or foreground-work consent ritual is added.

`remote-ci.merge-handoff` accepts bounded string fields `taskPath`, `requestId`,
`expectedHead`, `baseBranch`, `generation`, `repository` (owner/name), `prNumber`,
`rpcSessionId`, `runId`, `sessionPath`, `taskIdentity` (device:inode), `submissionId`
and `pendingRefusal`. Effect: `merge-delegation-control` only. Native supplies the
session provenance after checking its in-memory admitted worker binding and fresh
scheduler linkage. Optional `mergeHandoff: 1` in the native start context advertises
wire support only; new CLI/old app refuses before publishing, not an unknown
unsupported request or legacy grant fallback. CLI: `task-merge <task> handoff --request-id <id> --repository
<owner/name> --pr <n> --head <sha> --base <branch> --generation <n>
--pending-refusal <actual-foreground-refusal>`. No operator-message field.

Enqueue requires an otherwise eligible exact open PR delayed only by pending
checks, current structured controls and generation CAS. The persisted control is
version 2, with `handoff` / `task-session` history, null messageId and `session`
provenance; existing v1 history stays truthful. Acknowledged result has the same
exact control inspection shape as merge-control. Native refuses invalid binding
before submission; it persists unknown before the effect and retains unknown on
transport uncertainty. Repeated submission IDs never replay. Normal worker
settlement/restart does not cancel acknowledged ownership or claim merge success.
See [admission, execution and compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230).

## Deterministic owning Remote CI Repair (T1545)

Explicit Task Details intent enters native `remote_ci_repair_task`; observation never
calls it. `remote-ci.repair-inspect` accepts string `taskPath`/`requestId`, has no
effects and returns current `runId`, positive `attempt`, `headSha` and bounded
`failures[]` (`jobId`, authoritative `name`, literal serialized `selection`). Catalog
clone fetch/push identity and provider repository/workflow/run/head/branch/complete
attempt jobs must agree. At most 64 failed selections are exposed; duplicate labels
retain distinct IDs. Missing/nonfailed/unavailable/stale/ambiguous evidence refuses,
including startup failure without representable jobs. Provider reads reuse the
bounded query/attempt owner and a 45-second task budget, with no network fallback.

`remote-ci.repair-create` accepts those task/request strings plus the exact bounded
`selection` (at most 16,000 characters) and `action` (`create-only|create-and-start`).
Effect: `exact-task-publication`, never a worker. Native shares the existing Git
mutex; the helper shares canonical creation exclusion/reservation/publication,
complete packet validators and attempt/pending recovery. The maintained repair
packet freezes verified provenance while leaving diagnosis/remedy/validation unknown.
No generic template platform, ID allocator, guided origin or new agent CLI is added.

Git-private schema-v1 logical records bind canonical workspace/original directory,
repository/run/attempt/job before allocation exposure. Concurrent duplicates and
restart preserve the same task/attempt/commit/owner and never replay allocation or
unknown publication effects. Results expose `key`, `taskPath`/`taskId`, separate
`publication.state` (`published|pending|uncertain`), `start.state`, `replayed` and an
exact `nextAction`. Creation-only is Not started with null scheduler/owner and no
source allocation; its next action is ordinary Kanban Start, not an inferred worker.

Only an initial explicit create-and-start gesture may expose `start: authorized`.
Native captures that exact gesture/key/target in bounded live-only memory; retained
files cannot restore consent after app restart. That response is not startup: the
normal dispatcher passes `repairStartKey` in the existing native startup envelope. `remote-ci.repair-start` accepts string `key`,
`taskPath`, `rpcSessionId`, `sessionPath`; effect `repair-start-commitment` only. Under
existing native worker/start/resource exclusion, native consumes its live gesture
once (no retained-file fallback), and the helper verifies the original/current
controls, published target-directory/readiness digest and normal scheduler/session
linkage, fsyncs once, then normal native code may spawn. Its result is exact
`status: committed` plus those three identities, never prompt confirmation. Mixed
origins refuse; unknown response/spawn retains commitment and cannot replay. The
existing normal prompt acknowledgment alone promotes lifecycle. No restart queue or
pending-operation enumeration starts repairs. Old participants reject skew without
ordinary-session, agent-command or guided-receipt fallback.

Original task lifecycle/controls/failure history and old nonexclusive receipts stay
unchanged by repair formation/execution; independent observations remain independent.
New resource/PR/CI/finalization owners are the new task. This same-user local interface
is not authentication against arbitrary same-user code, and grants no historical
adoption, retention effect, install/restart or live repair solely for testing. The
fixed source-only disposable `remote-ci-repair` fixture substitutes provider/Pi
transport only; actual native/helper/Git/normal-Start owners remain exercised.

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
30-second maximum read to remaining time (T1307). Exhaustion preserves retained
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

Terminal evidence is not an app-operation or Pi preparation prerequisite (T1233).
The retired creation initializer/descriptor/global report handshake has no alternate
legacy admission route. Optional utilities refuse only their own damaged input;
absent/present/damaged historical records remain unchanged through ordinary work.
Existing app wire, task identity/publication, Start, target/writer/worker and provider
controls still protect their concrete operations, including unknown mutating formats.
No new universal capability handshake replaces the removed one.

New app/new runtime is the supported pair. For mechanical launch readiness
(T1232), pair the source helper/native participants: existing content-digest ready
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
unified installer is required for operator delivery. This task does not install,
release, restart the operator app or align other workspaces.
