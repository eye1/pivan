# Structured task delivery and durable close

The coordinated schema-v3 bundle uses script-owned journal2 evidence and one
Python action owner, `task_delivery.assess`, for publication, merge and close.
A lifecycle phase, worker outcome, narrative claim or native channel is not a
passing check or consent. Source delivery does not install the bundle or migrate
an actually in-flight task.

## Public contract

- `task-evidence run|record|assess` records helper execution or truthful worker
  reports and projects current repository/revision-bound local purposes. Reports
  are declarations, not authenticated native execution. Failed history stays
  retained; a focused pass cannot stand in for final validation or smoke.
- `task-delivery record` records bounded task-inode/revision-bound release-note
  and inspected visual/nonvisual decisions, or concrete no-source rationale.
  These declarations cannot approve an action or authenticate checks.
- `task-delivery assess --action publication|merge|close --pr-json <scratch>`
  composes the same facts for all callers. Provider proof must match recorded
  repository, PR URL/number, feature/base, validated head and actual Git origin.
  Publication binds the caller's actual `--source-root`, `--base-branch` and
  `--feature-branch`; another repo or no-source facts cannot authorize that target.
  Close requires exact merged containment, including squash delivery. Missing
  provider snapshots and unrelated or malformed coverage remain unknown/refused.
  Close requires proof for every recorded task PR, not a supplied subset; duplicate
  proof is refused. Recorded summaries are not provider evidence and omission is
  not a historical exclusion. The current record has no superseded-PR exclusion
  field. Publication remains PR-optional; source/CI/approval gates still apply.
- `kanban-terminal-state` is read-only routing of that close assessment. Canonical
  PR summaries are not reconstructed into provider proof. Completed historical
  profiles report `historical-read-only`, never executable close authority.
- `task-finalize --close-authorized` directly assesses complete work under the
  current writer lease. No succeeded-worker or Done-evidence declaration is
  needed. It persists bounded accepted inputs/targets/effect progress in
  `close-operation.json`, performs idempotent dependency/index synchronization,
  persists the completed operation and closed `closure.json` and only then
  releases the task lock. The closed receipt is the commit point. An interrupted
  unlock retries only the retained exact-owner/lock-digest/metadata-bound tail,
  without source assessment or notification replay. A replaced lock or newer
  canonical edit refuses cleanup. Public output separates `Closure: closed`
  from `Cleanup: pending|refused`: `RESULT: closed-cleanup-pending` (exit 5)
  means verified closure committed but lock cleanup did not finish, not an open
  lifecycle or successful notification. Resolve cleanup and retry only the unchanged
  owned tail; do not reopen, replay notification or launch. Ordinary completed
  cleanup prints `Cleanup: complete`; dry-run/unattempted cleanup is `not-attempted`.
  Invalid/mismatched proof or changed checklist/lifecycle cannot claim closed.
  Older records without a lock digest remain
  readable but cannot authorize removal of a retained lock.
- `task-finalize --dry-run` performs no registration, summary, lock or notification
  effects, including enrolled merged-PR input and committed-tail inspection. Missing
  prospective CI registration may remain an assessment finding until ordinary close.
- Native notification is best-effort after durable close. `published` is not
  native acceptance or successor startup. Missing/invalidated channels cannot
  reopen a durably closed task. Optional `--retry-ack` uses retained original
  channel/proof and cannot reconstruct consent or repeat close effects.
- Completed closure survives supported source-alias/log cleanup. Repeated close
  and inspection read the committed task-bound receipt without source inspection,
  timestamp/event replay or duplicate notification/launch. Canonical Done/Cancelled
  scans preserve journal history without invoking the live evidence helper; source
  aliases and logs may have expired. A cosmetic terminal lane on unfinished work
  still uses the live assessor and unavailable remains unknown. An incomplete close
  always reassesses delivery; newer conflicting edits are never rolled back.

Actual Stop/Pause, current ownership, selected human gates, failed checks, exact
PR/review/merge proof and physical branch/API protection remain independent.
Registered asynchronous pending CI remains pending, not green. Supersession
requires exact task/provider/workflow/request/check coverage and newer attempt/run
proof; cross-branch coverage additionally binds this PR and merge. A scoped
hosted-CI close exception cannot waive local failures, merge gates or another
repository. Physical worker activity is owned by native settlement, not close.
The remote runner retains role/profile admission and exact checked provider
transport only; shared merge assessment owns action restrictions and guardrails.
It no longer interprets approval prose or exempts forbidden-action boilerplate.
Outer app-interface tests exercise real current source/evidence/squash inputs,
not a historical profile made eligible by a narrative success marker.

## Lifecycle record storage and explicit adoption

Fresh record sets use `<task>/state/delivery-facts.json`, `close-operation.json`
and `closure.json`. Root Markdown and `kanban.json` stay at task root. Existing
root-only sets continue reading **and writing at root**, without silent conversion
or loss of close/cleanup replay. Any presence in both layouts, including identical
duplicates or a split set, refuses ordinary operations. State directories and
records must be regular/no-alias paths; unknown siblings do not choose a layout.

Operational Git sync enrolls only those three exact canonical paths and, during
compatibility, their exact legacy-root counterparts. It never recursively enrolls
`state/`, content reports, screenshots, unknown JSON or nested records. A native
snapshot holds the same task-directory writer lease through validation, staging
and path-limited commit. Dirty checklist/Kanban and lifecycle companions join a
touched task snapshot; unrelated staged entries and authored task files remain
untouched. Busy writers, incomplete checkpoints/migration markers and incomplete
or conflicting close records refuse before staging. A closed receipt requires its
completed operation, original task identity and matching canonical checklist and
Done/Complete metadata. External/old writers do not participate in this lease.

After a compatible app/helper bundle is explicitly adopted, an operator can
identify the layout by inspecting only these exact locations and request a
**single reviewed inactive closed task** migration:

```bash
pivan-harness task-delivery migrate /absolute/workspace/epics/E0005-example/T0123-task
```

Migration requires the full legacy set, verified completed closure, original task
inode, unchanged canonical files, no task lock and no active worker ownership.
It holds the writer lease, retains an identity/byte-bound interruption marker at
`state/.lifecycle-migration.json`, copies unchanged bytes, then removes only the
three originals and fsyncs before releasing the marker. The marker is excluded
from operational sync; ordinary readers/sync refuse while it exists. On interruption,
inspect the retained originals/destinations/marker and rerun this exact operation
only if ownership and bound inputs are unchanged. Newer edits, copied identities,
unsafe paths and ambiguous duplicates refuse for reviewed recovery; do not delete
the marker or rewrite records to force acceptance. This is not an automatic or
bulk migration tool and never edits unknown state/content files.

Git history is backup, not portable close/start/successor authority. Restoring or
copying records does not recreate original inode/channel/consent bindings. Ship
readers, writers and native sync together; an older reader cannot consume a new
state-only set. Source delivery does not install/restart the app or authorize live
migration. Roll back the bundle before new-layout writes, or use a reviewed
compatible forward fix; do not downgrade an in-flight record set.

Qualification: `scripts/smoke_lifecycle_records.py` uses disposable source helpers,
real native completion/legacy consumption, exact-file automatic Git sync and a
byte-preserving migration, retaining unknown files and unrelated staged content.
It starts only source-owned provider fixtures through visible app controls and
cleans only its owned dev-app process group. See [disposable launch](dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures).

## Ownership and retirement inventory

| Boundary          | Kept replacement / historical reader                                                                               | Removed executable owner                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local evidence    | `task_evidence`, `durable_validation`; journal1/schema codecs for retained artifacts                               | `rh-task-check`, `rh-task-recover`; native `task_start/recovery` execution/ordinary/recovery modules and capability marker                                                 |
| Action policy     | `task_delivery`, exact source proof helpers, `ci_projection`, shared `remote_ci_evidence` projection               | terminal prose/pass/failure/approval, CI and delivered-recovery eligibility engines; journal1 runnable delivery evaluator; duplicate Rust local-validation/recovery policy |
| Close             | `task_close`; thin `rh-task-finalize` effect orchestration                                                         | old channel-gated finalizer, succeeded-mutating `set_kanban_done` and prose verdict transport                                                                              |
| Delivery recovery | retained `historicalExecutionEvidence` including old settlement records                                            | `rh-task-delivered-recover` and its command/eligibility adapter                                                                                                            |
| Native launch     | original native Start, same-worker operator continuation and independently approved successor admission/settlement | native check/recover request ingestion and frontend executable recovery warning/admission adapters                                                                         |
| Completion        | matching v3 durable receipt plus original channel/consent/identity checks; historical codecs                       | historical succeeded scheduler outcome as new completion grant                                                                                                             |
| Worker projection | physical events, preserved phase/gates/evidence; first actual Start initializes phase                              | `effectiveSchedulerRequest`, success/PR prose tests and tuple-based phase/condition rewriting                                                                              |
| Checkpoint        | v3 `declare_phase`, current-writer/digest checks and incomplete-pair recovery; old metadata codecs                 | schema1/2 executable checkpoint branch, `PHASE_DEFAULTS`, `validate_declaration`, raw worker tuples, phase-as-first-start and Done/index mutation                          |
| Rehearsal         | `task_evidence_rpc_driver` for real fresh Start/Resume/checks/source closure; current completion/successor fixture | `task_recovery_rpc_driver`, old recovery launch mode and native-check/legacy-repair/pending-CI completion emulation                                                        |

The schema1-only hosted-CI `ci_recovery` engine is also removed: native grant/seal,
ledger writer, private automatic Resume, observer execution and non-informational
machine-prompt lane. `pivan-domain::ci_recovery` retains bounded ledger/episode/
revocation codecs only. Structured CI observation, shared effective coverage and
informational notifications remain; no old receipt creates new launch authority.
See [hosted CI history](hosted-ci-recovery.md).

The removal inventory is source ownership, not permission to delete live task
state, retained artifacts, aliases before evidence consumption, physical
worktrees or operator-installed runtime. Historical logs/receipts remain truthful
history and cannot be copied into a new portable launch grant. Matching app/helper
versions are required; unsupported writers refuse rather than losing fields.

## Qualification and rollout boundary

Focused public/helper/provider/close tests and disposable native/UI fixtures are
necessary diagnostic evidence, not final synchronized delivery evidence. Fresh
v3/journal2 defaults are now used for fresh metadata and guided Create, after actual
C1 same-worker continuation, C2 approved successor and native Resume/source-close
qualification. A further actual app story starts without metadata: Start creates the
profile before helpers run, then Resume preserves evidence through repair/squash/close.
Existing profiles are not silently adopted; historical checkpoint/evidence/delivery
execution refuses while codecs preserve history. Final delivery must include current
base synchronization, applicable local validation, inspected smoke, release
fragment and normal checked PR/merge. Installation/restart and any live migration
require separately authorized adoption. Do not patch an installed worker to use
source fixture receipts or force an old task through the replacement profile.

Rollback is bundle-level before new-profile writes, or a reviewed compatible forward
fix afterward. Never downgrade a v3 journal/closure into old fields or run an old
strict writer against it. Operational workspace skills still matching the installed
runtime need separately approved guidance/adoption work when installation is authorized;
this source PR does not edit the operator workspace's skills or live task state.
