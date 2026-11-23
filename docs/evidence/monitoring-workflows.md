# Evidence — Frontend monitoring workflows

← [Frontend monitoring workflows](../monitoring-workflows.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Compatibility, rollout and evidence

Ship producer/store/native/frontend/guidance together. Old unversioned/count-only
participants are unavailable, not adapters that reinterpret branch totals as tasks.
No source/test/dev proof establishes installed behavior. Adoption/release/install/
operator-app restart, live incident observation and historical mutation remain
separate authority. Rollback must not revive old notification/unattended executors
or reset unreadable new facts; prefer a compatible forward repair where needed.

Core regressions: `test_branch_health.py`, `test_branch_health_contract.py`,
`test_branch_health_aliases.py`, retained proof/required-hosted-check/repair tests,
native domain/application/remote operations and frontend branch projection/component/
lifetime/Task Details suites. Deterministic source-bound disposable app fixtures
exercise real helper/store/native/UI with synthetic provider data. Inspected captures
and source/instance-bound records are required for GUI changes; mocked UI or callback
assertions do not prove native assembly, actual provider service or installed adoption.

## Retired historical orchestration anchors — Superseded CI evidence parity (T1225)

Structural lifecycle inspection never certifies hosted proof. Legacy histories stay
readable; branch observation neither settles old requests nor rewrites worker facts.

## Retired historical orchestration anchors — Behavioral evidence and protected expectations

Historical sample timings/totals do not certify current source. Use current qualified
suite/smoke evidence and independent provider results for the actual delivery head.

## Retired historical orchestration anchors — Change-impact probe and successor routing

Local/remote owners remain cohesive and independently testable. Feature ownership
rules still govern inward dependencies; this change creates no automatic successor,
repair/task intake, generic monitor or operator workflow.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/monitoring-workflows.md — Enrollment and canonical identity (baseline L49)

``````````text
Task/PR activity enrolls repository identity with optional finite attribution, not
an indefinite task alarm. Routine polling is limited by read-only task-reference
eligibility (T1639), not perpetual/cold polling: any canonically open referencing task, or a
Done/Cancelled task with an actual valid zoned **Closed at** less than 72 elapsed
hours ago. Exactly 72 hours expires; missing, invalid or future closure dates do
not qualify. No mtime/first-seen fallback or historical backfill exists. Union all
structured references; another open/recent reference keeps the repository active.
Paused/stopped/blocked/legacy Proposed references grant observation, never execution.
``````````

### 2. docs/monitoring-workflows.md — Enrollment and canonical identity (baseline L58)

``````````text
A rotating 256-task batch (10,000-task directory bound, 20-second read budget)
reconciles root checklist lifecycle, structured Kanban repository/PR/remoteCi
identities and durable explicit task associations. Logical catalog names need an
unambiguous repository identity. No prose/clone/epic-wide catalog presence is a task
reference. Failed/no-follow/replaced reads retain last-good input with diagnostics;
unknown is not an empty healthy view. Terminal packets without Closed at are
cached authoritative exclusions, without reading unnecessary repository metadata;
rotating reads notice reopening or a newly supplied canonical closure. The monitor-only reader (T1652) recognizes one canonical `## Status:` while ignoring subordinate `**Status:**` only under Notes → Original proposal metadata; competing canonical/other status declarations still refuse. Shared lifecycle close/write/retention admission is unchanged. A bounded derived `taskReferenceErrors` map records first-invalid attempts separately from valid last-good references, without inventing status or membership. Successful rereads and authoritative removal clear errors; old stores default to an empty map. Unvisited/invalid input keeps global selection incomplete but never assigns relevance to an unassociated repository. Known relevant failed reads retain uncertainty; a positive independent reference wins union membership. Removed authoritative references and closure
are noticed in finite fair sweeps, without restarting the monitor. The archival
identity seed remains read-only and creates no retroactive results/notifications.
``````````

### 3. docs/monitoring-workflows.md — Current revision and retained failure (baseline L91)

``````````text
Normal monitoring is **latest execution reporting** (T1678), not a protected-tip/
event/history audit. Current identity is numeric/canonical repository,
workflow ID and actual protected ref, including release paths. This is not proof
of current HEAD, delivered revision, job coverage or repository-wide health.
Independent [checked merge](pivan-harness-cli.md#saved-repository-ci-setup), explicit
hosted evidence and fresh Repair inspection retain their own stricter readers.
``````````

### 4. docs/monitoring-workflows.md — Current revision and retained failure (baseline L109)

``````````text
Each workflow/ref query has no created/event/status/head selector. The reader
validates each fetched page before selecting its newest eligible non-PR run;
PR/PR-target, foreign/fork and feature scopes cannot supply a winner. Numeric
repository/head identity, exact ref/workflow/path/run/revision, positive current
attempt and safe actual URL remain bound. Per-workflow run_number and creation
chronology order observed executions; update time never promotes an old rerun.
The operator explicitly accepted empirical newest-first collection ordering (T1678):
GitHub's endpoint documentation does not guarantee it. Observed inversion,
duplicate/conflicting identity, changing totals and incomplete acquisition refuse.
An unseen out-of-order newer run remains the disclosed accepted limitation, not a
documented guarantee or permission for a historical scan fallback.
``````````

### 5. docs/monitoring-workflows.md — Persistence and bounded work (baseline L167)

``````````text
Metadata has an accepted 30-minute lifetime and observation starts are spaced at
least 180 seconds apart (T1669). The private optional `monitorMetadata` schema2 binds canonical/numeric repository
and aliases, actual protected refs, current definition ID/name/path/state and
ref-specific path presence. It survives helper/app restart without extending TTL
on reads. Old schema1 is a cache miss, not evidence migration. Limits remain 64
refs, 128 definitions and 256 KiB per repository within the 8 MiB store. Capacity,
integrity, identity, clock rollback/future/expiry, refresh and new-eligibility
failures refuse honestly, never truncate into green or fall back to the retired
audit. Deferred siblings retain refresh intent. Unseen configuration changes can
lag until the next admitted refresh; detected manifest identity/path contradiction
invalidates the affected metadata immediately.
``````````

### 6. docs/monitoring-workflows.md — Wire, presentation and finite task results (baseline L251)

``````````text
The widget appears only for current relevant protected failures or explicit
monitoring errors (T1674); healthy, pending-only, empty and uncertainty-only states have no
widget. Observation and retained evidence continue independently, and hidden is not
a success claim. While visible, the complete-report contract (T1652) applies: the widget
shows only a concise status and the **complete current
report**: repository/protected branch, result, last check, safe run link(s). A pure
feature-owned projection supplies both rendering and the complete clipboard text,
including passing and fourth-plus rows. It folds current protected scoped observations
by branch for presentation only; strict wire counts and exact selected workflow,
run, attempt and actual Repair event identity remain consistent. Result order is Failed →
Unavailable → Pending → Passed, then explicit repository/branch name order. Mixed
adverse/unavailable/pending distinctions remain in the result field; selected
current links remain, without inherited historical failure debt or narration. The same report model
selects meaningful workflow/check labels and safe URLs for display and complete
Copy. Only passed required jobs positively bound to a passed parent in the same
ref/event/revision/run/attempt observation are omitted as redundant. Failed,
pending, unavailable, unbound and distinct evidence stays flat and reachable.
Names come from validated metadata, never URL parsing; missing names use honest
nonordinal fallbacks. Every whole link includes its own verified verdict as
`Name — Failed / Passed / Pending / Unavailable`, never the branch aggregate result.
Duplicate names use existing workflow file/ID or attempt context only as needed,
never trigger disclosure or a repeated verdict. Failed links come first, then meaningful
name and stable semantic identity; each run link occupies its own visual line within
the branch report, never side by side. Report-row ordering is unchanged. Copy includes
the same complete labels and full URLs without row/link cutoffs.
``````````

### 7. docs/monitoring-workflows.md — Wire, presentation and finite task results (baseline L301)

``````````text
New task activity may still enroll a delivered-PR/requested-revision context, but
there is no new automatic finite certification (T1678). Normal polling does not
call `attribute_tasks`, reserve certification time or mutate pending/frozen results.
Task Details shows result-null contexts as **Unassessed**, never a promise of an
automatic retry or a certificate derived from workflow green. No new on-demand
replacement/worker/service is introduced.
``````````

### 8. docs/monitoring-workflows.md — Exact revocable unattended merge (T1230) (baseline L372)

``````````text
Strict legacy v1/v2 controls/history stay readable and inert. The native merge-control
operation retains generation/head/native-origin/CAS controls; the `task-merge` CLI command is retired (T1743).
Marked/in-flight/unknown external effects require provider observation, never replay
or a rollback claim. A confirmed merge does not authorize retrospective task-history
rewrites; explicit current enrollment can record its finite context. Already-running
old participants may still finish an external effect; source delivery cannot undo it.
``````````

### 9. docs/monitoring-workflows.md — Explicit Remote CI Repair (T1250) (baseline L438)

``````````text
Repair is an explicit ordinary owning task, not a branch-monitor effect. It is
offered as an adjacent Repair action on each exact failed protected-run link (T1663),
in place of receipt-bound Task Details/feature repair. Passed/pending/unavailable
links get none; parent/job entries positively bound to one run lead to its whole-run
owner. Preserve each link's verdict/order/href and complete report Copy; action/picker
status never enters copied report data. No action occurs on hover, focus, polling,
Copy or dismissal. The small picker names the workflow and repository/base, explicitly
selects a verified owning epic and offers optional model/thinking controls for the
repair worker, one final Create and start gesture, Cancel and honest local status.
The shared picker keeps its existing default/auth/uncertainty semantics; choices
reset on a fresh inspection and never change global settings. They remain live GUI
intent, forwarded only to normal Kanban Start before its initial prompt, not part of
the inspection token, publication payload or deterministic repair key. Nested picker
Escape returns to repair selection without dismissing the report; cancelling repair
before the final gesture publishes/starts nothing. Canonical Done owners are admissible (T1688) without
reopening them during inspection; unrelated active epics are not options. Exact failed branch selects
the saved base, including slash-containing branches, never a default-main fallback.
Single verified catalog candidate may preselect; multiple/zero never default to an
arbitrary epic. Matching incomplete/ambiguous setup and unavailable verification are
separate nonselectable diagnostics; no owner has distinct setup guidance. No catalog write.
``````````

### 10. docs/monitoring-workflows.md — Explicit Remote CI Repair (T1250) (baseline L459)

``````````text
Native/helper inspection freshly binds selected workspace/directory, provider numeric
repository/workflow/event/ref/head/run/current positive attempt, actual protection
and complete failure/timed-out/action-required job inventory. Complete pagination,
final attempt/protection/repository rechecks and bounded snapshots remain mandatory.
No original task/receipt is required or fabricated. PR/feature/unprotected, stale,
recovered, ambiguous, partial or incompatible input refuses before affected effects.
A complete empty job inventory on an adverse run is distinct from unavailable
inventory (T1682): an explicit bounded no-job run failure (cause unavailable) can form the
ordinary owning task. The existing picker names the failed attempt, links exact run
diagnostics and offers the same explicit epic/Create and start/Cancel controls. No
startup cause, job identity, passing result or rerun authority is invented. Newer
running/provider-success attempts get current-state/refresh refusals without replacing
the selected failure; inspection-only errors state that no task or worker was created.
Chosen eligible epic/catalog/declared clone and exact-base saved-CI setup are revalidated
before allocation; the full inspected destination directory/catalog/base/clone snapshot
must agree. Destination substitution refuses.
``````````

### 11. docs/monitoring-workflows.md — Explicit Remote CI Repair (T1250) (baseline L493)

``````````text
The repair owns source/scratch/PR/CI and normal completion; no historical task is
reopened, presumed causal or made the new resource owner. Whole-run urgency grants no emergency permissions.
Diagnose every original failure and retain causal disposition; for a complete zero-job
run, diagnose/dispose the run-level failure instead of iterating nonexistent jobs.
An empty inventory or one passing job does not prove run-wide repair. Focused-first sufficient validation and ordinary affected
platform/build/smoke gates bind. Production/UI/native/config/resource changes need
appropriate integration evidence; emergency status waives none. A workflow
rerun is authorized only by the conditional scheduled-workflow post-fix verification (T1757): for a
scheduled workflow, after the correction is on the affected branch, the worker may start one fresh
same-workflow run on that fixed branch and must prove its relevant coverage succeeded and the warning
cleared. Cancellation, arbitrary reruns, release/deploy, installed patch/restart, historical migration
or cleanup do not follow.
See [typed repair operations](app-operations.md#deterministic-owning-remote-ci-repair-t1545).
``````````

### 12. docs/monitoring-workflows.md — Retired historical orchestration anchors (baseline L553)

``````````text
The following compatibility headings preserve existing links. Their historical
routine task-alarm orchestration, count projections and restart-settlement claims
were replaced by protected-branch health above (T1625); they describe no current
runtime behavior. Original fixture
captures/provenance remain unchanged. Independent per-job/attempt/coverage contracts
remain at their named owners, not as an active historical task alarm engine.
``````````
