# Effective hosted CI and historical recovery artifacts

Hosted evidence, informational notifications and delivery are separate
responsibilities. A historical cancellation is not necessarily the current
result; a pending replacement is never a passing check.

## Effective evidence

The packaged `remote_ci_evidence.py` policy is shared by the observer and delivery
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

Snapshots retain raw `runHistory`, shared-policy `effectiveHistory` and historical
`recoveryEvidence` comparison pairs. These are evidence, not execution grants.
Observation does not settle workers, rewrite phases or authorize repair, merge or
close. `task_delivery.assess` owns action eligibility; checked provider APIs still
enforce branch/review protection. See [task delivery](task-delivery.md).

## Removed schema1 execution engine

T1110 removes the old `hosted-ci-recovery-protocol.json` capability, native
`ci_recovery` execution/storage writer, fresh-Start capture, CI-stop sealing,
private `ResumeGrant`, machine-prompt lane and observer-triggered automatic
resumption. Its schema1-only eligibility and phase/worker rewrites are not
upgraded into another new-profile recovery engine. No `ci-failed` checkpoint or
historical receipt can restore that capability.

An active current worker can diagnose within its actual run authority using
[script-owned local evidence](task-recovery.md). Disconnected work uses ordinary
explicit native Start/Resume. Genuine operator continuation and independently
approved successors retain their own consent, ownership, readiness, Stop/Pause and
at-most-once protections. CI history does not substitute for those grants.

Informational `ci_notifications` remains separate and unchanged in purpose:
original history binding, current recipient readiness and correlated acceptance
are checked. Its messages cannot acquire repair, task completion or successor
permission, and Done-task notifications cannot reopen work. The notification
transport no longer has a non-informational recovery mode.

## Historical compatibility and rollout

`pivan-domain::ci_recovery` now contains only strict bounded historical codecs for
`hosted-ci-recovery-v1` ledger, authority-description, episode and revocation
artifacts. Original queued, claimed, committing, accepted, rejected, uncertain and
revoked outcomes remain readable, including original failed metadata and missing
log references. The 8 MiB/256-record ledger limits remain. Malformed or oversized
artifacts refuse rather than being reset or silently treated as permission.
These codecs do not write files, renew budgets, project metadata, query expired
source/history or launch anything.

Existing app-owned artifacts are not deleted, migrated or replayed. Read-only
historical compatibility does not preserve an executable old workflow. Adopt a
matching new app/helper bundle separately; this source change does not upgrade,
restart or patch an actually in-flight installed worker.

Qualification retains shared coverage, current merge restrictions, native
notification/Start/continuation/successor safety tests, historical round-trip and
malformed/budget controls, plus explicit absence of old native execution consumers.
Old hosted-recovery execution tests retire with their removed engine, not as a
quarantine of the current workflow. Final synchronized validation and actual-app
smoke remain required.
