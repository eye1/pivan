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
manifest under selected-workspace `tmp/<epic-id>/<task-id>/retention-smoke/`.
Schema-v1 scope names exact workspace/repository/task identities, Pivan-only canonical
targets and origin refs; it can only exclude candidates and always excludes scratch
and participant retirement. Normal lifecycle/age/ownership/provider proofs and all
competitor discovery remain mandatory. Changed/unknown/malformed scope refuses before
effects; old runtimes reject this optional field without fallback. The native
source-test-only `RetentionSmoke` adapter exercises this same operation; no production
UI, new cleanup settings or general arbitrary-path API is added. A manifest is not
live-effect authority. See [registration reconciliation and scope](task-scratch.md#automatic-terminal-task-retention).

T1602 removes `remote-ci.execute-delegation` and `remote-ci.merge-handoff` from
native operations and portable capabilities. Old requests refuse with no effects,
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

Task Details no longer exposes merge-delegation controls (T1425). Legacy controls
and v2 handoffs remain inspectable/revocable through genuine chat, which reuses live
native operator-message membership, not editable message files:
the native `remote-ci.merge-control` operation; the former `pivan-harness task-merge`
CLI command is retired (T1743) because unattended merging is gone and these records are inert. The model interprets the operator's actual intent;
generated prompts and tool output never supply consent. Native acknowledgment
names the queued effect; unknown/timeout is not acknowledgment or permission to
retry. No new session, launch ledger or foreground-work consent ritual is added.

No new native handoff support is advertised. Stale channel requests without an
outcome receive a retained retirement refusal without calling a helper; existing
unknown/acknowledged outcomes remain unchanged and never replay. Strict historical
v1/v2 readers preserve provenance/opaque fields. Marked/unknown effects reconcile
provider observations only; an already-issued external request can still complete.
Source retirement is not installed adoption, live drain/revocation or rollback.
See [compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230).

## Deterministic owning Remote CI Repair (T1545)

T1663 prospectively moves explicit repair to each failed protected-run link in Remote
CI, with operator-chosen owning epic (T1688 includes canonical Done owners). Historical Task Details/feature repair is retired;
observation never calls the action. `remote-ci.repair-inspect` accepts only string
`runLocator` (serialized `protected-run-v2` repository/numeric repository ID,
workflow ID/path/name, event/ref/head/run/positive attempt). It has no effects and
returns current `runId`, `attempt`, `headSha`, `scope: protected-run-v2`, one literal
serialized `selection`, identical verified-only `epics` and `availableEpics`, required
`destinationDiagnostics: {epicPath, label, kind: "setup-required"|"unavailable", message}[]`,
and bounded `failures[]` (`jobId`,
authoritative `name`, `jobUrl`, `conclusion`). All repair-eligible failures, including
aggregate jobs, are normalized by job ID; successful/skipped jobs are not failures. Catalog
declared clone fetch/push identity, exact primary Git root and provider numeric
repository/workflow/run/event/head/actually protected ref/complete attempt jobs must
agree. Final current-attempt, repository and protected-tip rechecks follow pagination.
PR-prefixed events and unprotected feature contexts refuse, including direct calls.
At most 64 failed jobs and 16,000 serialized snapshot characters are exposed; excess
refuses the whole snapshot, never truncates. Duplicate labels retain distinct IDs. Missing/nonfailed/unavailable/stale/ambiguous evidence refuses,
except the explicit complete-zero-job case below. Provider reads reuse the
bounded query/attempt owner and a 45-second task budget, with no network fallback.

T1682 admits a provider-complete `total_count=0, jobs=[]` on that freshly verified
adverse run as `failures: []` plus exactly `runFailure: {kind: "no-jobs", status:
"completed", conclusion: "failure"|"timed_out"|"action_required", runUrl: <canonical
run URL>, cause: null}`. The same object is frozen in `selection`; native requires
matching identity/evidence and rejects bare empty/contradictory unions. Ordinary
nonempty job failures omit `runFailure`, retaining historical records/keys. Known
run conclusion, exact workflow/head and run diagnostics guide investigation, but no
exact cause is exposed by these provider reads. Startup/workflow-file defects remain
possibilities, never an inferred diagnosis; no fictitious jobs or nonexistent job
logs. A nonempty inventory without eligible failures still refuses. Missing counts,
partial/mixed inventories, provider access and real limits remain distinct refusals.
Read-only inspection errors give a no-task/no-worker refresh action, not mutation
reconciliation; creation/Start uncertainty keeps exact retained-request reconciliation.
A newer running/adverse/provider-success attempt is described without rebinding the
selected attempt, issuing stale effects or transferring replacement-coverage proof.

`remote-ci.repair-create` accepts only string `epicPath`, exact bounded run-scoped
`selection` (at most 16,000 characters) and `action` (`create-only|create-and-start`).
The compact UI offers one final Create and start gesture after epic choice. Exactly
one verified catalog candidate may preselect; zero/multiple require explicit choice.
Only fully verified candidates are selectable: normal declared clone/provider and
committed clean primary/main saved-CI setup must match the failed repository and
exact branch/base. Done is eligible alongside supported nonterminal statuses; unrelated
active epics are excluded. Positive repository declarations or exact catalog-declared
clone origins identify setup-defective matches, not admission. Diagnostics are separate,
limited to 100 with messages at most 512 characters; verified lists are unique-path,
identical and limited to 100. Missing diagnostics, mismatched lists or unknown kinds
refuse incompatible responses. Empty verified lists without diagnostics mean no match;
setup-required and unavailable records explain nonselectable matches/uncertainty.
No catalog writes/default epic or invented original receipt is allowed. The selection's
separate `_destinations` map freezes each full verified directory/catalog/base/clone
binding; allocation freshly compares it, including clone identity. CI=no contradicting
that base's actual failed run refuses to the setup owner. Inspection/Cancel never
reopen epics; later canonical publication owns any derived lifecycle change.
The complete normalized snapshot must match fresh provider facts, including all
failed job IDs/names/URLs/conclusions; changed failure sets or attempt/head/workflow
refuse before allocation. No representative job is selected.
Effect: `exact-task-publication`, never a worker. Native shares the existing Git
mutex; the helper shares canonical creation exclusion/reservation/publication,
complete packet validators and attempt/pending recovery. The maintained repair
packet freezes complete verified run provenance while leaving diagnosis/remedy/validation
unknown. Execution diagnoses across the inventory, correlates root causes and records
a repair or causal disposition for every originally failed job; the explicit no-job
packet instead diagnoses/disposes the run-level failure with honest unavailable cause.
Neither an empty inventory nor one aggregate passing establishes whole-run repair. Focused-first sufficient validation remains the default.
No generic template platform, ID allocator, guided origin or new agent CLI is added.

Git-private schema-v1 logical records use `protected-run-v2`: canonical workspace
path/inode, provider repository/name/numeric ID and run/positive attempt/scope only.
Chosen epic, routing snapshot, original task and job ordering are not key fields.
Complete sorted failure facts are immutable; a changed same-key inventory refuses.
Duplicate gestures/parent-job links/different epic choices return the retained owner.
Historical job/run-v1 algorithms remain unchanged; cross-original/epic owners and
all different-attempt overlaps conservatively refuse new allocation with retained
request/task identity. Unknown/incompatible records cannot establish nonoverlap.
Higher attempt never establishes worker settlement or renewed consent. Concurrent
duplicates and restart preserve the same task/attempt/commit/owner and never replay
allocation or unknown publication effects. Results expose `key`, `taskPath`/`taskId`, separate
`publication.state` (`published|pending|uncertain`), `start.state`, `replayed` and an
exact `nextAction`. Creation-only is Not started with null scheduler/owner and no
source allocation; its next action is ordinary Kanban Start, not an inferred worker.

Only an initial explicit create-and-start gesture may expose `start: authorized`.
Native captures that exact gesture/key/target in bounded live-only memory; retained
files cannot restore consent after app restart. That response is not startup: the
normal dispatcher passes `repairStartKey` in the existing native startup envelope. `remote-ci.repair-start` accepts string `key`,
`taskPath`, `rpcSessionId`, `sessionPath`; effect `repair-start-commitment` only. Under
existing native worker/start/resource exclusion, native consumes its live gesture
once (no retained-file fallback), and the helper freshly verifies protected failure,
chosen eligible epic/catalog/exact-base/clone binding, published target-directory/readiness,
actual new-owner controls and normal scheduler/session linkage. It fsyncs once,
then normal native code may spawn. Recovery/change/cancellation after publication
retains the task and refuses or reconciles Start, never deletes it or falls back.
Legacy task-bound/feature inspect/create payloads and legacy Start keys refuse new effects. Its result is exact
`status: committed` plus those three identities, never prompt confirmation. Mixed
origins refuse; unknown response/spawn retains commitment and cannot replay. The
existing normal prompt acknowledgment alone promotes lifecycle. No restart queue or
pending-operation enumeration starts repairs. Old participants reject skew without
ordinary-session, agent-command or guided-receipt fallback.

No original task is required or synthesized; canonical new-task controls are retained
rather than inherited from fictional provenance. Historical lifecycle/controls/failure
history and old nonexclusive receipts remain unchanged; observations stay independent.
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
