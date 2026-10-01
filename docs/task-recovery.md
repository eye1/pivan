# Local validation, same-worker repair and delivery

## Durable script-owned evidence — explicit schema-v3 journal2

Compatible source helpers support `localValidation.version: 2` on schema-v3 tasks.
Python owns recording, optional child execution and one read-only applicability
assessment. This is an explicit source profile, not production default adoption or
a migration of an already-running task. Production defaults remain journal1 until
the coordinated delivery/close consumer rollout.

An ordinary shell result can be recorded without a native recovery channel:

```bash
pivan-harness task-evidence record "$PIVAN_TASK_PATH" --repository pivan \
  --kind final-validation --report-file "$PIVAN_TASK_SCRATCH/final-report.json"
pivan-harness task-evidence run "$PIVAN_TASK_PATH" --repository pivan \
  --kind smoke --timeout 600 -- python3 scripts/task-owned-smoke.py
pivan-harness task-evidence assess "$PIVAN_TASK_PATH" --json
```

The smoke command is illustrative; select a real approved task command. The report
contains exactly `argv` (the actual argument array), `revision` (the clean current
source SHA), `logPath` (an absolute regular file under this task's scratch root)
and `outcome` (`passed`, `failed`, `incomplete`). The source alias must be registered
under `source-worktrees/<repository>` and point to a clean repository root. Reports
cannot supply provenance, acceptance order or actor identity. They remain
**worker-report** declarations; digesting a log does not authenticate a past
execution. Optional `--submission <sha256>` rejects duplicate submissions;
`--expected-sequence <number>` rejects stale journal writes.

`run` records incomplete before launching its exact argv, then the real child
outcome as **helper-execution**. Its finite timeout is at most 3600 seconds. It
owns and terminates only that child's process group, including descendants when
the parent exits. Stop/Pause refuses new execution and interrupts an owned check;
recording a prior result is observational, not Resume. Task/source/current-writer
identity is rechecked at completion; changed inputs leave incomplete evidence,
never a false pass. Existing CLI managed-tool selection and project environment
choices still apply. No new native execution service is required.

The command catalogue is not a permanent mandatory-check list. Final validation
and smoke are separate required purposes for each registered evidence repository;
focused commands remain diagnostic. Writer-assigned sequence, not caller time,
orders facts. A completed helper run supersedes only its own initial incomplete
fact. Later failed/incomplete final or smoke observations defeat older green facts
for that purpose. A later focused failure requires subsequent applicable final
validation; focused green cannot erase it. A smoke-only failure does not invalidate
independent final evidence. Changed source, aliases, logs or known validation
inputs remain stale/unknown; unrelated repository failures are isolated.

Legitimate worker/run/session replacement preserves original observation identity
and does not invalidate evidence by itself. Current write ownership is still
checked independently. The assessor returns versioned purpose results, stable
reason codes, provenance, `blocked` and a summary. Assessment is read-only and its
CLI returns a result even when blocked: consumers must inspect `blocked`, not
interpret exit zero as publication/merge/Done permission. The app's read-only
`task.evidence-assess` operation and frontend runtime projection use this same
Python verdict. Missing projection displays unavailable, never inferred success.
Canonical task writes do not persist that UI projection.

An empty journal1 can activate journal2 through the supported writer. A nonempty
journal requires explicit `--adopt-legacy`; its exact original object is retained
as `legacyJournal`, including exceptions and failures. The transitional executable adapter
is conservative for the in-flight slices: unresolved legacy failures are not
cleared by unrelated new green observations. Completed historical artifacts are
read/display compatibility only, not active migration or recovery consumers.
T1110 owns deletion of `--adopt-legacy`, retained-journal executable eligibility,
old session/generation policy and native check/recovery routing after integrated
replacement proof; historical schemas, facts and provenance remain readable. Valid
scoped final-validation exceptions remain **excepted**, never passed; smoke and
all independent delivery/human gates remain required.

Journal2 `task-check`/report calls route to scripts, not native repair admission.
Native check/recovery explicitly refuses this profile and directs the caller to
`task-evidence record/run`. The remaining native executor, global generation,
immutable mandatory command and exact-session predicates below are **journal1
transitional executable adapters**, not historical-read compatibility requirements.
New-profile diagnostics/checkpointing are ordinary task work, not
`task-recover`/`task-continue` mediation. T1110 owns final cross-chain deletion of
these executable paths, associated legacy prompt routes and duplicate frontend
policy. Completed history does not justify an indefinite support window. Current
in-flight installed gates still bind; source merge cannot upgrade running channels.

## Transitional journal1 native adapters — deletion owned by T1110

Local check outcomes are not worker lifecycle outcomes. On coordinated native
`taskRecover: 2` channels, an ordinary local failure leaves the exact worker running
and able to record truthful checkpoints under existing repair authority. Failed,
incomplete and stale evidence still blocks publication and close unless a scoped
[`local-validation.final` operator override record](operator-overrides.md) accepts a
deterministic validation-environment exception for the exact repository revision.
That exception is reported as operator-approved/excepted local validation, never as
passed validation. Stop/Pause, cancellation, ownership changes, unknown execution
failures, independent guardrails, hosted CI and selected human gates retain their
own refusals.

This is distinct from Start, disconnected Resume, operator-gated
[task-continue](task-continuation.md) and finalization. No operation here creates a
worker, resolves arbitrary operator decisions, expands repair scope or grants a
retry budget, merge, deploy, release or Done permission.

Schema-v3 source [task-state checkpoints](task-state.md) record phase/condition
independently of worker outcome and preserve this entire journal/gate contract.
They need no `task-recover` solely for bookkeeping. The native bookkeeping adapter
refuses v3; genuine native checks/operator continuation remain separately bound.
Production default adoption and evidence/close simplification are later slices;
source support does not migrate live tasks or upgrade installed channels.

## Ordinary checks — no launch-time contract

Commit the source to be checked and use its canonical task source alias. Declare an
immutable check ID, purpose, repository and exact argv when executing it:

```bash
pivan-harness task-check "$PIVAN_TASK_PATH" --requirement final \
  --kind final-validation --repository pivan -- npm run ci:local-full
pivan-harness task-check "$PIVAN_TASK_PATH" --requirement smoke \
  --kind smoke --repository pivan -- python3 scripts/task-owned-smoke.py
```

The smoke command is illustrative, not an existing repository helper. Select the
actual approved check; never label focused diagnostics as final or execute a
release/production mutation as a check. Subsequent runs may use only
`--requirement <id>`; changing that ID's command, repository or purpose is refused.
`focused` observations remain diagnostic and cannot replace final validation/smoke.
The model owns semantic sufficiency and task/repo policy; native exit status does
not prove that an incorrectly chosen command is an adequate test.

Requirement IDs are immutable. If a repeated `task-check` changes the kind,
repository or argv for an existing requirement, native refuses the request instead
of pretending a different command superseded the old one. Rerun the original
definition unchanged to replace that requirement's observation, or choose a new
requirement ID for a genuinely different purpose. Focused diagnostics remain
helpful for repair but cannot replace `final-validation` or `smoke` evidence.

Native records an incomplete observation before execution, runs the child in the
clean committed source worktree and retains its log under task scratch
`recovery/check-<request-id>.log`. Only the owned child process group is cancelled;
the task worker is not killed. Source and task identity are rechecked at completion.
A failed/interrupted check remains visible while checkpointing stays available.
Repair under the existing bounded policy, commit and rerun the checks. A newer
failure invalidates older successful generations; a source revision change makes
old passes inapplicable. Final validation and smoke are required for each evidence
repository before local delivery can become eligible.

## Existing ordinary shell results

A check already run through Bash can be reported using `--report-file <json>` with
the same check definition. The report has exactly `revision` (clean source SHA),
`logPath` (existing task-scratch log) and `outcome` (`passed`, `failed`, `incomplete`).
Native binds the request to current task/run/RPC/session/directory and source, but
**does not authenticate the log, prior command execution or source during that
execution**. The observation remains `worker-report`, never `native-execution`.
The model must truthfully supply the actual command, revision, log and outcome;
editable logs or invented reports cannot clear unrelated gates. Prefer native
execution when that stronger observation is needed. Reports cannot backfill a
foreign source revision or resurrect an interrupted worker.

## Legacy generic Validation failed

A compatible v2 channel may reconcile its own unfinished schema-v1
Review/PR + Validation failed + failed state:

```bash
pivan-harness task-recover "$PIVAN_TASK_PATH" --phase implementation \
  --next-action "Repair the diagnosed task-owned failure" \
  --evidence "Existing task authority permits bounded repair; delivery remains blocked"
```

This restores only same-worker bookkeeping and archives the original metadata.
The returned `legacyFailure` digest remains an unresolved validation fact. To
supersede that exact failure, the corresponding final check must additionally cite
`--supersedes-legacy <digest>`. Native verifies the reference and final purpose;
the model remains responsible for the truthful correspondence. Smoke, a bare phase
or passing prose cannot resolve it. Remaining required smoke is still pending
when final validation succeeds. No prelaunch contract, disconnect, duplicate Start
or new permission turn solely for local repair is required.

Unknown failure shapes and independent unresolved guards still refuse. Rejections
include the current lane/substate/run-state when available: operator-gated
`Review/PR` + `Needs operator` tasks route to `task-continue` only after an explicit
same-conversation operator decision; disconnected unfinished tasks route to normal
Resume; terminal tasks, failed guardrails/CI and unknown failures stay hard stops.
Explicit human decisions use native operator-message provenance through
task-continue, not this evidence operation. Saved HITL configuration is never
cleared.

## Representation and owners

Kanban schema v2 requires `localValidation` version 1. It contains immutable
`requirements`, append-only `observations`, optional scoped validation `exceptions`
and an optional `legacyFailure` digest. Each observation records request/check
identity, task/run/RPC/session, source worktree/revision, log, time, failure
generation, outcome, provenance and optional legacy supersession. Initial
incomplete and subsequent completed observations are both retained; current
applicable results are derived from the latest observation per definition, never
maintained as a second writable pass flag.

A validation exception is not a pass receipt. It is a versioned,
schema-validated record for deterministic source-unrelated validation
environment/tooling failures. It must reference an existing failed or incomplete
final-validation observation at the same repository revision, explicit operator
approval, focused repeat evidence and tool-selection proof, plus its allowed
scope (`publication` and/or `merge-close`). Missing approval, source/test
failures, stale revisions, unrelated focused evidence, ambiguous causes and
unsupported scopes fail closed. When valid, helpers report final validation as
operator-approved excepted/waived for that scope and preserve all other delivery
gates.

Native owns evidence recording and exact-worker reconciliation. Application policy
owns repair admission; Python owns read-only delivery assessment and helper phase
writes; frontend codecs preserve facts and projections explain active repair plus
failed checks. Checkpoints do not mutate evidence. The PR helper and terminal/done
paths deny failed, missing, stale, dirty, unsynchronized or foreign local evidence.
They still apply existing PR/CI/HITL and finalizer gates; a running worker or a set
of recorded passes alone is not delivery permission.

Writers retain the existing inode lease, expected digests and
`checkpoint-incomplete.json` fence. Native also compares its in-memory journal with
persisted facts. A partial write, external evidence edit, stale request or ownership
change refuses without superseding newer data. Logs and retained channel files do
not reconstruct native authority after restart. Task-start provisioning may remove
only stale inactive retained channels whose records are terminal and unambiguous;
active, recent, malformed or incomplete evidence remains protected. Capacity that
is still full after conservative cleanup requires reviewed retention, not
pruning/resetting protected history to force continuation.

## Delivered-source stale failed gate settlement

When a dispatcher task is already source-delivered but retains a stale failed local/CI projection, use the source helper rather than editing task JSON or asking `task-recover`/`task-continue` to waive the failure:

```bash
pivan-harness task-delivered-recover "$PIVAN_TASK_PATH" --repo pivan \
  --source-worktree "$PIVAN_SOURCE_WORKTREE" --pr-json "$PIVAN_TASK_SCRATCH/pr-123.json" \
  --validation-evidence "final local validation npm run ci:local-full passed on delivered source" \
  --smoke-evidence "final nonvisual smoke passed: terminal verifier routed close-eligible" \
  --release-note-evidence "Release notes: not required — internal recovery settlement"
```

The helper is fail-closed: it requires an unfinished dispatcher-managed task, no selected human/guardrail/Stop/Pause gate, a clean task-owned source worktree whose HEAD is contained in current `origin/main`, a merged task PR with current checks successful/skipped, and explicit final validation, smoke and release-note evidence. It archives stale scheduler/remote-CI/repository projections in `historicalExecutionEvidence`, appends a `deliveredSourceRecovery` record, and moves only the current projection to Review/PR + Done evidence pending for the normal terminal verifier/finalizer path. It refuses open PRs, current failed/pending PR checks, dirty/foreign source, missing evidence and unsupported shapes without mutation.

This is not a native execution receipt, failed-check bypass, deploy/release gate, or retroactive upgrade for already-installed incompatible helpers. Historical failures remain visible; terminal/finalizer eligibility is derived from the newer delivered-source record plus all remaining gates.

## Merged PR proof for the source Done declaration

After squash delivery, the validated feature head need not contain the advanced
base. The canonical source wrapper can transport exact merged PR proof to the
existing schema-v2 source-delivery assessment:

```bash
python3 scripts/kanban_session_transition.py "$PIVAN_TASK_PATH" --phase done \
  --pr-json "$PIVAN_TASK_SCRATCH/pr-123.json" \
  --next-action "Run terminal verifier and authorized finalizer." \
  --evidence "PR #123 merged; final validation and nonvisual smoke passed; fragment delivered."
```

The UTF-8 JSON may be one object or a list of objects from `gh pr view/list`.
Include `number`, canonical GitHub `url`, `state`, `headRefName`, full
`headRefOid`, `baseRefName`, and `mergeCommit: {"oid": "<full SHA>"}`. Capture
`mergedAt`, review and check facts for the subsequent verifier/finalizer too.
Every supplied proof must match exactly one already-recorded repository/PR
URL and number (when recorded), plus its feature/base branches. List entries
are repository-scoped; foreign or ambiguous identities are refused, not
cross-applied. The existing evaluator still requires merged state, the exact
validated revision and a merge commit contained in current base. Dirty/stale/
foreign source or observations and missing/failed requirements still refuse.
Malformed/unreadable input fails before canonical writes.

The input is scratch evidence, not canonical repository fields or a journal
mutation. `done` declares only Review/PR + Done evidence pending; it does not
mark the checklist Done, clear approval/CI gates, or authorize close. The same
optional proof seam applies to schema-v2 `runner-merge-pending`; ordinary
synchronized open-PR routing needs no merged proof. No-input and schema-v1
behavior remain compatible. Terminal verification and authorized finalization
still consume their own `--pr-json` input and enforce remaining gates.

This interface is source-owned and requires compatible installed packaging to
use in an installed app/session. Source merge alone does not upgrade an older
helper; do not patch installed helpers or restart the operator app to adopt it.

## Outcomes and compatibility

- `checking`: accepted incomplete observation, not a pass.
- `evidence-recorded`: inspect outcome/provenance; a nonpassing check returns nonzero.
- `applied`: repair bookkeeping reconciled; reread both canonical files and continue
  digest-bound checkpoints. It is not approval, validation success or completion.
- `rejected` / `already-consumed`: inspect retained evidence; no new accepted write.
- `unknown` / `committing` / `uncertain`: never blindly replay or start another worker.

Unchanged schema-v1 records remain supported. Upgrade to v2 occurs only through
native ordinary-check/reconciliation admission; no bulk migration is performed.
Compatible v3 readers retain these restrictions for journal1; explicit journal2
uses the script-owned contract above, not the legacy session/generation policy. Older strict writers reject v2/v3 rather than dropping safety facts. Adopt app,
packaged helpers, schema and prompt/scaffold together in a separately authorized
installation. Source merge cannot upgrade this installed app or already-running
channels. Do not patch installed files, backfill channels or restart operator apps.

`taskRecover: 1` remains an explicit compatibility adapter: it requires the captured
`content/recovery-contract.json`, native required-check receipts and exact recorded
failure before recovery; final and smoke requirements must all be current. Its
explicit operator-message smoke cancellation remains cancelled, never passed.
It is not the ordinary v2 path. The ordinary path does not provide a smoke-waiver
operation. Existing hosted-CI auto-recovery grants remain v1-only and refuse v2/v3
rather than silently expanding recovery authority. Genuinely disconnected unfinished
tasks retain exact-history Resume and saved gates. Compatible v2 native startup may
bind the exact saved session file only when no task owner is present in the native
registry and the canonical task is unfinished. Checks still refuse until normal
acknowledged Resume records the new RPC owner. Previous observations remain history
and must be revalidated for that owner; operator messages, receipts and completion
grants are not reconstructed from files. V1/unbound channels keep their old limits.

## Evidence boundaries

Native disposable tests execute real child failures, repair commits, reported-shell
observations, helper checkpoints and unchanged-on-refusal controls without launching
another worker. Python tests cover delivery denial versus repair checkpointing and the shared
operator-override validation model; frontend tests cover preservation/projection,
not native authority. Isolated app smoke substitutes only provider transport and
separately proves native/helper/UI integration. Final synchronized local CI and
inspected screenshots remain delivery requirements for the implementation itself.
