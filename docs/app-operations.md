# App operational interface

Pivan's native application uses `pivan-harness app` as a versioned JSON subprocess
transport. This namespace is independent of the task-oriented agent CLI. It is
an allowlist of domain operations, not a general command executor or a sandbox.
Both adapters use the packaged operational implementation and managed tools.

## Caller and effect inventory

| Production owner                                            | App operation                  | Permitted effects / authority                                                                                                                            | Parity coverage                                                   |
| ----------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `prerequisite_ops::check_harness_validation`                | `workspace.validate`           | Read selected workspace; no repair. Readiness owns 10-second deadline and repair guidance.                                                               | Native readiness and app contract tests; core validator tests     |
| `ci_monitor_ops::run_local_check_command`                   | `workspace.check-and-repair`   | Explicit generated-summary repair followed by validation; existing strict-active-progress and local noise policy. Local scheduler/history remain native. | Native Check tests; generated-progress repair and validator tests |
| `remote_ci_ops` observation                                 | `remote-ci.observe`            | GitHub reads and local evidence writes only; never merge/dispatch/finalize/cleanup. Returns exact delegation identities.                                 | Remote CI tests, observation-no-mutation contract                 |
| `remote_ci_ops` delegated execution                         | `remote-ci.execute-delegation` | Checked PR merge only for persisted merge-pending identity and current authority; local evidence and base-CI enrollment.                                 | Identity/gates/head-match/reconciliation tests                    |
| `git_ops::run_sync_progress`                                | `summaries.regenerate`         | Generated README/INDEX/epic status only, for explicit epic/task. Native conflict allowlist and marker checks remain upstream.                            | Native sync conflict tests; sync-progress tests                   |
| Workspace scanner (journal2 only)                           | `task.evidence-assess`         | Read task/source/log facts; no writes, check execution or delivery permission. Returns the shared Python purpose/provenance assessment.                  | Public CLI/app parity and disposable real Resume smoke            |
| `task_created::ready::verified_digest`                      | `task.ready-verify`            | Read finalized artifacts and return their SHA-256 digest; no publication, consent, claim or launch mutation.                                             | Shared verifier/legacy parity and guided-create claim tests       |
| `dev_process_ops`                                           | `processes.cleanup-safe`       | Existing safe-only process termination policy; explicit mutation intent. Native disabled/missing-workspace/runtime skips and partial errors retained.    | Cleanup parser, safe-only and app contract tests                  |
| `managed_git_tools`, `runtime_cli_tools`, `harness_runtime` | Already separated              | Managed tool selection, runtime constants and readiness are typed internal contracts, not agent command invocations.                                     | Existing managed-tool/runtime tests                               |
| Pi startup `task_scratch`, task identity/created protocols  | Already separated              | Embedded pure path/protocol resources; Pi RPC remains independent.                                                                                       | Existing scratch/protocol/package tests                           |

Inventory searches cover native `pivan-harness` resolution, private `rh-*.py`
paths and runtime references. CLI examples in diagnostics and conflict previews
are intentional operator guidance, not app execution. Test fixtures are not
production callers. Native Git/file operations remain native.

`task_retention_ops` additionally owns `retention.sweep` (`task-local-resource-deletion` effects), with `retention.inspect` as a read-only domain operation. They resolve candidates only from the selected workspace, never frontend-supplied deletion paths. See [terminal-task retention](task-scratch.md#automatic-terminal-task-retention) for eligibility, admission, ownership and evidence-expiry rules. Scheduling is independent of Pi and Remote CI.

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

`task.evidence-assess` accepts only `taskPath` and returns the versioned read-only
local evidence result (`blocked`, `purposes`, `reasons`, `summary`). It uses the same
Python assessor as PR/terminal local consumers; native/frontend do not reproduce
journal2 eligibility. A blocked result is a completed assessment, not an envelope
failure or a pass. Scanner output is runtime-only and canonical writes omit it.
Unavailable projection means unavailable, never inferred green. See the
[journal2 contract](task-recovery.md#durable-script-owned-evidence--explicit-schema-v3-journal2).

`task.ready-verify` accepts only `taskPath` and returns `digest`. It shares the
legacy task-ready verifier without publishing or authorizing a launch. The
originating native channel still owns consent, immutable publication identity,
digest comparison, claims and launch-time revalidation. Verification remains
task-scoped, not a new workspace-wide readiness gate. The shared session-facing
`task-start` API is separate: native session/message or planner publication
provenance authorizes requests and the normal dispatcher owns launch. Coding
models may interpret explicit operator chat; a read-only readiness response is
never consent. See [task chains and session starts](task-successors.md).

`task.ready-inspect` accepts only `taskPath` and reuses the same verifier for display: `{ready: true}` or `{ready: false, reason}` for a completed readiness rejection. IO, unavailable capability and transport failures remain envelope errors, not false absence. Native successor inspection first checks canonical same-workspace paths and unattempted ownership without opening the ledger; frontend dispatcher prefiltering and serialized, debounced, short-circuit probes limit work. No digest/consent/claim is granted by inspection, and launch-time `task.ready-verify` is unchanged.

`retention.sweep` requires `parentPid`, a string generated from the native process ID, which must match a bounded live ancestor chain (Python launchers may intervene). Native retention uses `app --parent-stream`: one newline-terminated JSON request, with stdin kept open as a parent-lifetime capability. EOF requests cancellation and parent loss stops subsequent destructive operations; no guessed launcher/Python PID is signalled. Older runtimes reject the unsupported transport rather than receiving a fallback mutation. `retention.inspect` has an empty payload and neither persists grace nor deletes resources. Both return bounded counts/items; age eligibility is not advance deletion permission.

Other payloads are empty except `summaries.regenerate` (`epic`, `task`) and
`remote-ci.execute-delegation` (`taskPath`, `requestId`, `expectedHead`). The
latter is a reference, not permission: current persisted identity, autonomy,
HITL/stop/guardrail state and authoritative GitHub PR identity are rechecked.
The shared existing task evidence predicate also requires local validation,
final smoke and release-note evidence before merge; explicit hosted-CI policy
remains enforced. The request marker is not permission. Historical A3/PR-prep
labels and generic policy boilerplate use the existing frontend interpretation;
custom prohibitions still win, without blanket re-registration.
Legacy `kanban-remote-ci observe` retains combined observation/delegation behavior
through the same merge implementation and safety checks.

## Lifecycle, delivery and rollback

The native boundary owns bounded subprocess lifetime and bounded diagnostics.
Workspace and task readiness use 10 seconds; task evidence assessment uses 30 seconds;
local Check/summary regeneration/cleanup use 120
seconds; remote sweeps/delegation use 180 seconds. A timeout terminates the owned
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

New app/new runtime is the supported pair; old app/new runtime and old CLI/new
runtime remain supported through unchanged legacy commands. New app/old runtime
fails actionably with compatible installer guidance, without unsafe fallback.
The installer carries the complete package, so the interface does not depend on
a source checkout. Roll back app and runtime together; persisted remote-CI
requests retain their existing backward-readable schema. A later compatible
unified installer is required for operator delivery. This task does not install,
release, restart the operator app or align other workspaces.
