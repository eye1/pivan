# Script-owned validation, repair and delivery

## Durable script-owned evidence — explicit schema-v3 journal2

The coordinated profile uses schema-v3 metadata with `localValidation.version: 2`.
Python owns evidence recording, optional child execution and local applicability.
Publication, merge and close compose these facts through the single action owner
in [task-delivery.md](task-delivery.md). Source delivery does not install the
bundle, migrate a live worker or change that worker's installed-profile gates.

```bash
pivan-harness task-evidence record "$PIVAN_TASK_PATH" --repository pivan \
  --kind final-validation --report-file "$PIVAN_TASK_SCRATCH/final-report.json"
pivan-harness task-evidence run "$PIVAN_TASK_PATH" --repository pivan \
  --kind smoke --timeout 600 -- python3 scripts/task-owned-smoke.py
pivan-harness task-evidence assess "$PIVAN_TASK_PATH" --json
```

The smoke command is illustrative: select a real approved task command. Reports
contain exactly `argv`, clean source `revision`, `logPath` (an absolute regular
file under this task's scratch) and `outcome` (`passed`, `failed`, `incomplete`).
The registered `source-worktrees/<repository>` alias points to its clean source.
Reports cannot supply provenance, acceptance order or actor identity. They remain
**worker-report** declarations; log digests do not authenticate execution.
Optional `--submission <sha256>` refuses duplicates; `--expected-sequence <number>`
refuses stale writes.

`run` records incomplete before launching exact argv, then the actual outcome as
**helper-execution**. A finite timeout is at most 3600 seconds. Only its owned
child group is terminated, including descendants after parent exit. Stop/Pause
refuses new checks and interrupts owned checks. Initial evidence is bound to the
prepared source/task/actor. Final admission rechecks that binding and current
writer/revocation under the same task-directory lease as child spawn; the lease
is released while the command runs. Final observation rechecks revocation even
when the child exits before the first poll. Recording prior facts is observational,
not Resume. Source/task/current-writer identity is checked again at completion;
changed inputs leave incomplete evidence, never false success.
Standalone script work may have `scheduler: null`; no native actor is invented.
Managed-tool selection and repository validation policy still apply.

Final validation and smoke are distinct purposes per repository, not one permanent
mandatory-command catalogue. Writer-assigned sequence orders facts, not caller
clock. A helper result supersedes only its own incomplete start. New failed or
incomplete final/smoke defeats older green for that purpose. A failed focused check
requires later applicable final validation; focused green cannot replace final or
smoke. Smoke-only failure preserves independently applicable final evidence.
Changed source, aliases, logs and known inputs remain stale/unknown. One repository
cannot satisfy another's missing or failed evidence.

Legitimate native Resume/session replacement preserves original observation
identity and does not itself require rerunning checks. Current write ownership is
independent. Read-only `task.evidence-assess` feeds the app projection; unavailable
projection is unknown, not inferred success. `task-evidence assess` returns a
structured result even when blocked: exit zero is not delivery permission.

## Historical artifacts and removed execution

Schema1/2, journal1, old native receipts, recovery contexts and
`historicalExecutionEvidence.deliveredSourceRecovery` remain readable history.
They cannot authorize a new check, close, merge or native launch. No empty-journal
activation, `--adopt-legacy`, old-session adoption or executable journal1 evaluator
remains. `task-check`, `task-recover`, delivered-source recovery and the native
required-check/recovery engine are removed, not wrapped behind a new endpoint.
The replacement never changes historical failed facts into success.

Scoped operator exceptions remain structured, exact-target facts and are reported
as **excepted**, never passed. [Operator overrides](operator-overrides.md) do not
waive independent smoke, source, CI, human, protection or native-authority gates.
Historical exception records retain their codec but grant no current-profile
permission merely by being readable.

## Worker, close and notification boundaries

Repair/checkpointing is ordinary authorized work. The agent interprets logs and
owns bounded repair judgment within task authority, recording concise rationale in
normal task state. No separate retry-permission ledger or checker verdict is needed.
An interrupted check is incomplete without invented named failure identities;
existing script evidence retains truthful outcomes and source/task/actor binding.
Failed/incomplete/stale or missing applicable evidence still blocks delivery, and
focused green never replaces required final validation or independent smoke.
Explicit task limits, Stop/Pause, human gates and owned cleanup remain binding.
Retained old ledgers/logs need no conversion or deletion; actually in-flight older
workers retain their installed-profile restrictions until supported adoption.
A failed check does not require operator continuation, a new worker or cosmetic phase repair. Actual operator
resolution uses [task-continue](task-continuation.md), with original native message
provenance and exact live ownership; it does not clear independent selected gates.
Only disconnected unfinished work uses ordinary Resume.

Once actual delivery and checklist gates pass, ordinary authorized finalization
persists durable closure. Native acknowledgment is separate and best-effort;
missing channels cannot undo Done. Repeated close reads the durable receipt
without replaying effects or requiring cleaned-up source logs/aliases. Independently
approved [successors](task-successors.md) still require original native consent,
identity, readiness and at-most-once settlement. A close receipt is no portable
launch grant. Preserve source/aliases until delivery evidence is consumed.

## Diagnostic fixture boundaries

`task_evidence_rpc_driver.py` substitutes only Pi/provider transport. The actual
app performs Start and disconnected Resume; real helpers record checks, failure,
repair commit, publication assessment, exact Git squash and durable close.
`smoke_task_evidence.py` checks unchanged historical evidence across native Resume,
then closes source work without a helper notification channel and verifies
byte-identical post-cleanup replay. `smoke_task_completion.py` separately composes
actual helper publication, native acceptance and exactly one approved successor.
Neither fixture is a live task migration, installation or final delivery proof.
