# Effective hosted CI and bounded native recovery

Hosted evidence, informational notifications, recovery admission and delivery are
separate responsibilities. A historical cancellation is not necessarily the
current result; a pending replacement is never a passing check.

## Effective evidence

The packaged `remote_ci_evidence.py` policy is shared by the observer and terminal
projection. Raw run history remains intact. Supersession requires matching task,
repository, workflow, source contract and required check coverage. Distinct runs
use provider creation time, not observation/update time. Reruns of one run ID
require positive increasing attempts. A PR rollup without attempt identity cannot
be cleared by another attempt of that same ID.

Optional schema-v1 history coverage records contain `version: 1`, `requiredSha`,
`createdAt` and `requiredChecks`. A base receipt may additionally contain `merge`
with `featureRequestId`, `featureSha`, `featureBranch`, `mergeSha` and `prUrl`, after
provider PR metadata confirms the exact merged head/base linkage. Retired feature
history can supply the source contract, but never the merge proof itself.

A newer applicable pending or successful run replaces an older failed assessment.
A replacement that fails remains blocking, as do independent workflows/checks.
Missing checks, ambiguous attempts and missing source/merge proof do not erase
failure. Retained completed snapshots prevent a stale pending listing from
regressing current evidence. Existing nonfailed feature-to-base enrollment remains
compatible; base registration is still pending, not provider-confirmed success.

Snapshots expose fresh `recoveryEvidence` pairs plus raw `runHistory` and the shared
policy's `effectiveHistory`. Native admission compares the raw snapshot to current
canonical history before accepting its projection; it does not implement a second
coverage engine. Completed success can survive a busy-recipient deferral after an
active request retires, but must still be current in a later matching snapshot.
Pending/failure recovery requires fresh observation. Observation never resets a
failed scheduler or grants repair/merge/finalization permission.

The existing workspace cadence stays stable across request/status changes. Retained
history on an unfinished running or CI-stopped run keeps observation alive after
successful requests retire, including busy-recipient deferral. This UI wakeup hint
is not a grant. Terminal/inactive history alone stays idle; workspace disposal and
native cancellation checks retain their existing authority.

## Separate native authority

Matching app and packaged `hosted-ci-recovery-protocol.json` support are required.
Only a fresh native A3 Start can capture this capability. Saved human gates, action
restrictions and custom deadlines conservatively refuse automatic recovery. The
grant binds workspace/task directory identity, original run/RPC/history and the
approved AGENTS/epic/repos/plan packet. Legacy or manually resumed channels are not
silently upgraded.

The original worker must authoritatively settle with a structured CI-only failure,
not a question, cancellation or operator wait. Native rechecks provider failure
identity/attempt/time and clean committed task-branch sources in managed worktrees,
including GitHub origin linkage. A writable stop string or old failed Kanban record
alone cannot create this receipt. Explicit operator input, Stop/Close, changed
policy/ownership/history/source and incomplete task writes fence admission.

A quiet live original worker is reused. A disconnected worker can be resumed only
under a private exact-history grant, shared task startup exclusion and confirmed
history ID/name. Native retains the original run lineage and publishes session
facts without selecting a tab. A still-live original PID prevents a duplicate
worker even if its GUI mapping disappeared. Manual Resume uses the same exclusive
startup claim; uncertain launch outcomes remain excluded rather than auto-retried.

The machine recovery prompt does not mint operator-message provenance and does not
use the informational notification lane. Its authority is the captured original
execution grant. Informational notifications, including Done-task notifications,
remain no-repair/no-reopen/no-completion messages.

## Budgets, durability and failure outcomes

Native receipts live in the bounded app-owned `hosted-ci-recovery-v1` store, not
expiring task scratch. Ledger locking and atomic fsynced replacements retain queued,
claimed, committing, accepted, rejected and uncertain outcomes. A bounded independent
revocation store avoids losing Stop/operator revocation behind a delivery lock.
Capacity/corruption refuses admission instead of evicting replay protection.

An episode begins at the provider's original completed-failure timestamp. It permits
at most three corrective admissions within 3600 seconds across resumes, heads and
provider attempts. An unchanged failure fingerprint/source condition, incomplete
claim or exhausted deadline stops automatic replay. Each corrective admission
instructs the worker to classify first, record diagnosis/changed condition and allow
at most one corrective validation execution, retaining its command/head/log/result.
Native bounds admission; model/tool execution must still obey the task's validation
contract. Pure pending/success reconciliation does not consume a corrective
admission. It is not permission to poll or to invent green evidence.

Claims precede spawn/write/send. Cooperative task-writer exclusion starts before
admission facts, claims and recipient preparation; an existing writer defers without
consuming an admission. Strict equality still rejects non-cooperative edits without
rebasing authority. Writer fencing retains original/candidate snapshots during
commitment, and bounded diagnostics identify the specific pre-send refusal. Accepted RPC input is not completed repair. Definite
rejection retains failure and releases only known startup exclusion; uncertain send
or interrupted commitment remains retained and must not be replayed. Newer operator
writes are never rolled back. Revoked, foreign, malformed or unsupported receipts
cannot authorize another worker.

After admitted continuation, ordinary truthful checkpoints, final synchronized
validation, required smoke, PR/protection/HITL checks and the canonical finalizer
still apply. No release/deploy, protected push, test skip, approval backfill, successor
launch or Done shortcut is added. See [local check recovery](task-recovery.md) and
[operator-gated continuation](task-continuation.md) for their distinct contracts.

## Compatibility and evidence

Adopt app and packaged helpers together. Older history without coverage remains
readable but cannot prove supersession; old readers that reject new optional coverage
must not silently drop it. Source delivery does not install/restart the operator app,
upgrade existing channels or authorize recovery against live operator tasks.

Helper tests cover projection, source/check/attempt mismatches and schema behavior.
Native tests use actual fresh startup, a disposable Pi/provider subprocess, the
packaged CI-stop transition and authoritative settlement, then exercise grants,
claims, persistence, exact-history resume, revocation and refusals. Frontend tests
cover schema round-trip, manual Resume exclusion and unchanged notification/session
projection. Focused tests are not the required final profile or actual-app smoke.
