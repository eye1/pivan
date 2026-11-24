# Frontend monitoring workflows

Local Check and protected-branch Remote CI have independent owners. Remote CI
reports repository facts, not historical task alarms or delivery authority.
There is no global Network recovery timer/outage slice, generic monitor, automatic
repair worker or CI-driven Git sync.

## Contracts and single owners

| Boundary                   | Owner / contract                                                                                                                                                                             |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Durable remote facts       | `tools/pivan-harness/runtime/agent/branch_health_store.py`: selected-workspace Git-private atomic state, short persistence lock, generation checks and independent single-flight observation |
| Provider evidence          | `branch_health_provider.py` and private `branch_health_transport.py`: bounded fresh GitHub repository/protection/tip/workflow/run/attempt/job acquisition                                    |
| Enrollment/reduction       | `branch_health.py` / `branch_health_latest.py`: canonical repositories, fair latest reporting and retained legacy/frozen facts                                                               |
| Routine portable entry     | `rh-kanban-remote-ci.py` registration and `observe_workspace_result`; app operation `remote-ci.observe` is observation-only                                                                  |
| Native projection/lifetime | Domain/application remote CI plus `src-tauri/src/remote_ci_ops`: validate versioned facts, retain the existing scheduler, no executor/notification callback                                  |
| Remote frontend lifetime   | `features/monitoring/application/remoteMonitor.ts`, hooks/state: selected workspace root, subscribe before start, reject late/foreign snapshots                                              |
| Pure remote decisions      | `features/monitoring/domain/branchHealth.ts`, indicator/policy helpers: versioned projection, branch attention and unavailable/freshness semantics                                           |
| Local lifetime/history     | `application/localMonitor.ts` and existing local owners; no remote fact can clear a local failure                                                                                            |
| UI                         | Existing monitoring indicators/details; Task Details separately projects finite checked results and read-only historical records                                                             |
| Wire values                | `shared/monitoring.ts`; exact public feature entrypoints/dependencies in `tooling/frontend-ownership.json`                                                                                   |

Application capabilities expose clocks, subscription/start/stop and facts, not
Redux/React/native implementation. Monitoring never changes task selection,
lifecycle, worker outcome, Stop/Pause, launch consent or checked-merge admission.
Repair builders remain bounded presentation inputs consumed by session-launch;
remote snapshots do not invoke them.

The local Check widget presents one concise, path-free failure explanation in its
details, accessibility text and Copy. Raw snapshots and bounded repair-session
inputs remain separate and unchanged; opening, copying or dismissing the message
never starts repair. Unknown causes remain explicitly unavailable.

The local Check scheduler starts immediately and waits three minutes between
scheduled runs; requested reruns share its cooldown. Remote polling has its own
native lifetime: immediate first admission, then at least 180 seconds between
starts (not 180 seconds after completion). A 57-second observation leaves 123 seconds;
an overrun admits at most one next opportunity after completion/control checks,
without overlap or stacked catch-up. Requested intervals below 180 seconds clamp;
larger intervals retain their requested start spacing. Requested runs coalesce
into one metadata-refresh intent at the next admitted opportunity. Neither timer requests Git
sync. Missing workspace stops its lifetime; empty remote enrollment does not stop
workspace observation or mean CI passed.

<a id="protected-branch-health-t1625"></a>

## Protected-branch health

Read [Contracts and single owners](#contracts-and-single-owners), then
[enrollment/identity](#enrollment-and-canonical-identity) and
[revision/verdict](#current-revision-and-retained-failure) for any protected-health
change. Provider/store/scheduling changes add [persistence and bounds](#persistence-and-bounded-work).
Wire/consumer changes add [wire compatibility](#wire-presentation-and-finite-task-results);
widget work adds [report presentation](#protected-health-report-presentation), and
Task Details or attribution work adds [finite results](#finite-task-results-and-historical-evidence).
Shared reductions affect wire and presentation too; union those reads. The complete
[fixture scenario](dev-bridge/git-ci-fixtures.md#protected-branch-monitoring-t1625)
is selected for validation, not an unrelated runtime prerequisite.

## Enrollment and canonical identity

Task/PR activity enrolls repository identity with optional finite attribution, not
an indefinite task alarm. Routine polling is limited by read-only task-reference
eligibility, not perpetual/cold polling: any canonically open referencing task, or a
Done/Cancelled task with an actual valid zoned **Closed at** less than 72 elapsed
hours ago. Exactly 72 hours expires; missing, invalid or future closure dates do
not qualify. No mtime/first-seen fallback or historical backfill exists. Union all
structured references; another open/recent reference keeps the repository active.
Paused/stopped/blocked/legacy Proposed references grant observation, never execution.

A rotating 256-task batch (10,000-task directory bound, 20-second read budget)
reconciles root checklist lifecycle, structured Kanban repository/PR/remoteCi
identities and durable explicit task associations. Logical catalog names need an
unambiguous repository identity. No prose/clone/epic-wide catalog presence is a task
reference. Failed/no-follow/replaced reads retain last-good input with diagnostics;
unknown is not an empty healthy view. Terminal packets without Closed at are
cached authoritative exclusions, without reading unnecessary repository metadata;
rotating reads notice reopening or a newly supplied canonical closure. The monitor-only reader recognizes one canonical `## Status:` while ignoring subordinate `**Status:**` only under Notes → Original proposal metadata; competing canonical/other status declarations still refuse. Shared lifecycle close/write/retention admission is unchanged. A bounded derived `taskReferenceErrors` map records first-invalid attempts separately from valid last-good references, without inventing status or membership. Successful rereads and authoritative removal clear errors; old stores default to an empty map. Unvisited/invalid input keeps global selection incomplete but never assigns relevance to an unassociated repository. Known relevant failed reads retain uncertainty; a positive independent reference wins union membership. Removed authoritative references and closure
are noticed in finite fair sweeps, without restarting the monitor. The archival
identity seed remains read-only and creates no retroactive results/notifications.

All routine provider paths require an active repository reference. Normal polling
produces no finite attribution. Unassociated registration cannot bypass selection. Inactive
repositories retain original identities, errors, failures, history and frozen finite
results but do not add stale archival 404s to current unavailable counts. Unresolved
inactive failures remain in durable facts, outside the current-report widget; expiry is not recovery. Reopening
resumes from retained evidence. Outside eligibility, new regressions are not detected.
No configuration/dismissal ceremony or permanent watchlist is introduced.

At first eligibility and metadata refresh, fresh provider numeric identity and
canonical full name bind repository scope; fresh scoped run manifests positively
rebind that identity during warm monitoring. Detected contradictions invalidate
the affected metadata and refuse, then rediscover on its next admitted opportunity.
Provider-proven aliases coalesce empty archival entries before branch reads,
avoiding duplicate polling and stale-name alarms. A proven same-entity rename can
carry existing branch evidence and stable task-context IDs; original receipt URLs
and task packets are not rewritten. Numeric identity replacement refuses. Two
independently observed alias contexts are retained unavailable rather than
lossy-merged. Unproven transfer/rename/deletion never silently discards failures.
Aliases are monitoring facts, not permission to rewrite saved merge setup.

## Current revision and retained failure

Normal monitoring is **latest execution reporting**, not a protected-tip/
event/history audit. Current identity is numeric/canonical repository,
workflow ID and actual protected ref, including release paths. This is not proof
of current HEAD, delivered revision, job coverage or repository-wide health.
Independent [checked merge](pivan-harness-cli.md#saved-repository-ci-setup), explicit
hosted evidence and fresh Repair inspection retain their own stricter readers.

At metadata refresh, complete Actions workflow inventory supplies current ID,
name, path and state. Only active definitions participate. Complete ref-specific
workflow-directory inventories bind path presence, without trigger/YAML/job
classification. Ordinary README/assets entries are not workflow definitions;
workflow files require an unambiguous active ID and cannot be symlink/submodule
entries. A 404 needs complete positive parent-directory absence proof, not a
malformed listing. Unknown state, ambiguous/branch-only paths, permission/refusal
or incomplete listings are unavailable, not absent success.
Renames use the current definition label; disabled/deleted/removed definitions
stop contributing current results without rewriting original evidence.

Each workflow/ref query has no created/event/status/head selector. The reader
validates each fetched page before selecting its newest eligible non-PR run;
PR/PR-target, foreign/fork and feature scopes cannot supply a winner. Numeric
repository/head identity, exact ref/workflow/path/run/revision, positive current
attempt and safe actual URL remain bound. Per-workflow run_number and creation
chronology order observed executions; update time never promotes an old rerun.
The operator explicitly accepted empirical newest-first collection ordering:
GitHub's endpoint documentation does not guarantee it. Observed inversion,
duplicate/conflicting identity, changing totals and incomplete acquisition refuse.
An unseen out-of-order newer run remains the disclosed accepted limitation, not a
documented guarantee or permission for a historical scan fallback.

Only the winning run's current attempt supplies the verdict: success is Passed,
queued/running is Pending, actual adverse conclusion is Failed, and cancelled,
skipped, neutral or unsupported/incomplete is non-green Unavailable. A same-run
immutable identity or terminal conclusion cannot change without an appropriate
new run/attempt. Newer non-PR triggers replace one another; newer pending or
non-green results do not inherit older failure debt. A genuinely latest old run
can pass despite a different current HEAD. Complete no-match means nothing to
assess and is omitted, not failed, unavailable or freshly passed.

A refused acquisition preserves the prior scoped check time/evidence and becomes
Unavailable; useful independent siblings survive. Run creation/update time,
metadata validation time, attempted poll and last successful check stay distinct.
Legacy branch/context/history subtrees and frozen finite results remain stored,
not reclassified as recovered or replayed into current rows/Copy. Eligibility
expiry or definition retirement is not historical recovery.

Exact trusted CI=no still comes only from canonical task bindings and committed
clean selected-primary/main catalogs. Only an actually protected configured ref
is omitted. Contradictions use the same current active definition/ref latest
reader, including its positive scope binding and accepted metadata lifetime,
not a repository-wide scan of retired workflow history. Fresh eligible Actions
evidence contradicting omission refuses and stays visible; empty runs or API
refusal never infer no-CI. Separate external required-check/
status reporting is intentionally retired from normal polling, not from merge,
Repair or explicit hosted safety. No monitor receipt authorizes those actions.

## Persistence and bounded work

The version-2 store is `<selected workspace Git dir>/pivan-branch-health/state.json`,
not task metadata, task scratch or the retired disposable detail cache. Exact Git
root and workspace/directory identity are pinned. Inherited Git routing is ignored;
no ancestor repository is selected. Bounded regular-file/no-follow directory-fd IO,
a short persistence flock, generation/CAS checks and atomic pending-file replacement
with file/directory synchronization protect writes. Missing/corrupt/unknown state
refuses without resetting to empty green. Provider I/O stays outside short locks;
concurrent enrollment survives observation. An independent observation lock prevents
overlapping sweeps without excluding registration.

Bounds remain 150 seconds per observation, 45 seconds per repository and 30
seconds per provider group/read. Four eligible repositories rotate fairly; local
reference/archival/catalog work shares the deadline and leaves native return
headroom. Latest queries use 25-row pages, at most ten pages. More than 100
leading excluded rows are supported; an exhausted page/time budget is unavailable,
not a convenient older green. There is no run-age window, per-event recovery
queue, job/log scan, ancestry comparison or finite-certification reservation.

Metadata has an accepted 30-minute lifetime and observation starts are spaced at
least 180 seconds apart. The private optional `monitorMetadata` schema2 binds canonical/numeric repository
and aliases, actual protected refs, current definition ID/name/path/state and
ref-specific path presence. It survives helper/app restart without extending TTL
on reads. Old schema1 is a cache miss, not evidence migration. Limits remain 64
refs, 128 definitions and 256 KiB per repository within the 8 MiB store. Capacity,
integrity, identity, clock rollback/future/expiry, refresh and new-eligibility
failures refuse honestly, never truncate into green or fall back to the retired
audit. Deferred siblings retain refresh intent. Unseen configuration changes can
lag until the next admitted refresh; detected manifest identity/path contradiction
invalidates the affected metadata immediately.

A separate optional private `latestResults` schema1 map holds at most 256 selected
workflow/ref winners and distinguishes complete absence from acquisition refusal.
Each selected row remains single-revision with a positive run/attempt binding.
Original legacy branches, event contexts, histories and finite results are not
rewritten. Snapshot strips both private maps and constructs the current projection
below. There is no public root-version migration or task-packet backfill.

`MonitorCatalog` privately amortizes equivalent observation-local no-CI trust:
canonical tasks still bind separately; shared selected-primary/main/root/HEAD,
clean catalog status, bounded committed blob identity/content and final real
change detection are read once per shared view. Each initial/final proof obtains
exact Git root, full HEAD commit and full symbolic main ref in one ordered
`rev-parse` process, rather than three. Both fresh proofs still run; clean status,
bounded committed-blob preflight/content and final HEAD/content equality remain
independent requirements. This removes four Git startups per catalog-bearing
observation without caching trust across observations. Failed reads are not repeated per
reference. Untrusted local hints can only decline omission. No stat-only or
cross-observation authority cache exists; independent `repo_ci_expectations.Snapshot`
merge/Repair admission is unchanged.

Valid warm observations do zero repository/protection/rules/definition-name
rediscovery. Current first pages are grouped at most six exact endpoints; only
this latest-manifest path permits at most three independent reads concurrently,
within the same group/repository/whole deadline and 2 MiB response cap. Each
response has isolated byte framing and exact URL/status validation; healthy
siblings survive partial refusal. Existing independent full-reader groups remain
sequential. No generic scheduler, background historical worker or request spray
is introduced; later eligible-run pages stay bounded scalar reads.

Configured `gh auth token --hostname github.com` is acquired once before worker
admission. `curl -q --config -` sends credentials only through stdin to fixed
`api.github.com` URLs, never argv/files/diagnostics. Ambient curl config, redirects
and retries remain disabled; missing support refuses. Scalar reads retain `gh api`.
Normal polling does not reconstruct required checks/statuses or create finite
results under another phase. Independent merge/Repair/explicit hosted readers
retain fresh complete proof. Source measurements and fixtures are not an
installed latency guarantee.

## Wire, presentation and finite task results

The existing snapshot `raw` keeps branch-health `schemaVersion: 2`, workspace/poll
time, protection anchors, selected workflow/ref rows, frozen/pending finite task
contexts and diagnostics. Original audit history remains in the durable store,
not current-report rows. Deprecated task-count envelope fields remain
zero compatibility placeholders, never branch totals. Native/application/frontend
readers reject incompatible or contradictory payloads, duplicate repositories,
empty positive proof and wrong-revision outcomes rather than synthesize success.
Required wire boolean `selectionIncomplete` carries unread/failed initial reference
coverage independently of positively eligible repositories. Missing/invalid wire
facts refuse old producers rather than assume completeness; existing persisted
stores remain readable and the next normal observation derives the fact.
It adds one unavailable coverage unit while preserving observed successes; after
cache convergence it clears. Older strict readers refuse inconsistent partial
totals rather than infer green. Repository `eligibility` carries
active/inactive/unknown, selection time and reference provenance. `branches` carries
only actual protection anchors with `current=false`, null revision and empty
proof/history; `contexts` carries one selected non-PR execution per workflow/ref,
including push. Actual event is transport/Repair identity, never the reduction key.
Both containers remain. Native/frontend honor anchors, enforce one latest winner
across triggers and retain each row's single-revision proof and strict finite
validation. Summary derives from exactly the same current set, omitting no-CI and
no-execution anchors. An explicit no-CI anchor binds the compact saved setup to
its exact repository and base: `hostedCi: false`, empty `checks`, and a recognized
`origin` (`operator-declared` or `provider-discovered`). Native and frontend
readers reject missing or contradictory setup; neither exposes provenance in
report rows or treats no-CI as a passed check. Legacy stores without latest facts
are unassessed, not old
branch/event failure debt replayed as current results.
A validated v1 store upgrades only derived state in memory/on its next normal atomic
write; all evidence remains intact. Old participants refuse v2; corrupt/unknown
versions never reset to green. Matching helper/native/frontend adoption is required.

## Protected-health report presentation

Read with [enrollment](#enrollment-and-canonical-identity),
[revision/verdict](#current-revision-and-retained-failure) and the
[wire contract](#wire-presentation-and-finite-task-results).

The widget appears only for current relevant protected failures or explicit
monitoring errors; healthy, pending-only, empty and uncertainty-only states have no
widget. Observation and retained evidence continue independently, and hidden is not
a success claim. While visible, the complete-report contract applies: the widget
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

Unknown eligibility alone is not membership: zero-reference historical repositories
never appear. A known qualifying last-good association may show Unavailable. Unknown
global coverage makes concise status Unavailable without inventing an identity. A
relevant scope without discovered protection has an absent branch/time/link, not an
invented main. Exact no-CI and all excluded contexts remain absent. Empty is neutral.
No diagnostic/provenance/eligibility/discovery/attempt/poll prose, task identities,
historical trees, hidden historical DOM/ARIA, arbitrary row cutoffs or collapsed
identity lists belong anywhere in the widget or Copy. Durable evidence and existing
non-widget diagnostics/history consumers remain unchanged; no replacement diagnostic
screen is introduced.

The wrapping list scrolls within the existing bounded popover. Keyboard/focus/hover,
Escape/Close, safe links and Copy success/failure semantics remain at their existing
owners. A failed observation retains actual last-check time, never substitutes attempt,
discovery or poll time. Folded rows use the oldest valid contributing check; any absent,
invalid or future contribution makes that field absent. A local 30-second clock advances
relative age while the widget is visible without rewriting evidence; accessible exact time
and complete Copy agree. Stable healthy/pending/empty hidden states have no idle clock or
clock-driven validation/report serialization. Unknown eligibility with last-good terminal
references retains periodic reevaluation for the 72-hour window, future dates and clock
rollback. Snapshot/error updates still project immediately using current time; no unchecked
summary shortcut or persistent projection cache is used. Workspace switch/unmount disposes
the timer and clears foreign facts.

## Finite task results and historical evidence

Read with [revision/verdict](#current-revision-and-retained-failure) and
[wire compatibility](#wire-presentation-and-finite-task-results); finite results
are not the widget's latest-execution report.

New task activity may still enroll a delivered-PR/requested-revision context, but
there is no new automatic finite certification. Normal polling does not
call `attribute_tasks`, reserve certification time or mutate pending/frozen results.
Task Details shows result-null contexts as **Unassessed**, never a promise of an
automatic retry or a certificate derived from workflow green. No new on-demand
replacement/worker/service is introduced.

Existing frozen results retain their actual checked time, revision, scope and
exact-versus-later-included-recovery meaning. A later failure never rewrites that
result or worker/lifecycle history. Independent fresh checked merge, explicit
hosted coverage and Repair retain their existing full readers and actual effect
gates; no latest-monitor outcome can substitute for their admission proof.

Legacy requests/history stay readable under **Historical CI evidence**. The shared
Kanban/Cockpit Details view explains that observations may include pre-existing runs,
not executions launched by the task, and labels receipt times **Observed at**.
Grouping and raw receipt details are unchanged; historical success is not a finite
revision result. Done, merged, empty requests and enrollment alone never imply
checked=true. Historical records have no Repair affordance; exact failed protected-run actions belong to the current report, without inventing historical provenance.

<a id="equivalent-post-merge-enrollment-t1609"></a>

## Equivalent post-merge enrollment

Ordinary direct/PR/finalizer registration returns a durable repository-enrollment
receipt and optional finite context. Duplicate activity coalesces; it does not
reconcile old task failure history. Registration is neither CI completion nor
coverage proof. Inspect partial/busy/refused effects before retrying accepted work.

Explicit saved hosted-CI gates retain their independent legacy contract. Missing
provider-bound workflow identity refuses with monitoring enrolled but hosted gate
unresolved, not an enrollment-as-coverage shortcut. Legacy sparse/rich workflow
binding, immutable `enrollmentIdentity`, additive required checks and typed coverage
receipts remain where those separate consumers require them. Unknown/ambiguous
identity refuses, and raw historical receipts are never retrofitted.

<a id="concurrent-close-and-observation-persistence-t1444"></a>

## Concurrent close and observation persistence

Routine branch observation writes only its Git-private state, not historical
Kanban. Finalization and explicit legacy registration/control writes retain their
existing task completion lock, ownership, current controls and compare-and-swap
boundaries. No provider read belongs inside those short commit locks. Original
scheduler/opaque fields and adverse history remain unchanged; no observer carries
lifecycle or authority updates across a close.

Finalizer tail failures retain accepted closure as `finalized-partial` with exact
unfinished enrollment facts. Use the printed supported recovery only after current
controls/ownership and prior effects are inspected. Do not unlink locks, blindly
retry or reaccept lifecycle. [Attributed completion](terminal-evidence.md#attributed-completion-t1229)
owns that ceremony. Per-file atomic writes are not a multi-file transaction or
worker/merge certificate.

<a id="exact-revocable-unattended-merge-t1230"></a>

## Exact revocable unattended merge

This is a compatibility anchor, not a handoff recipe. No new v1 grant/v2 handoff,
background executor or timeout fallback exists. Native/application observers have
no mutation port; direct helpers and stale submissions refuse. Foreground delivery
alone owns authorized checked merge and provider confirmation.

For managed delivery, apply [task's unified run contract](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract).
The [foreground observer](pivan-harness-cli.md#bounded-foreground-ci-observation)
and [checked-merge contract](pivan-harness-cli.md#foreground-pr-merge-and-primary-sync)
own saved setup, trusted exact-head/current-attempt results and progressing-timeout
handling. Branch health, enrollment and historical coverage are not those delivery
checks; post-merge branch health remains asynchronous.

Strict legacy v1/v2 controls/history stay readable and inert. The native merge-control
operation retains generation/head/native-origin/CAS controls; the `task-merge` CLI command is retired.
Marked/in-flight/unknown external effects require provider observation, never replay
or a rollback claim. A confirmed merge does not authorize retrospective task-history
rewrites; explicit current enrollment can record its finite context. Already-running
old participants may still finish an external effect; source delivery cannot undo it.

<a id="registered-asynchronous-failure-lifecycle-t1192"></a>

## Registered asynchronous failure lifecycle

Lifecycle judgment, engineering validation, worker result, provider CI and action
consent are independent. Explicit Start/Resume can authorize diagnosis despite
adverse facts; no snapshot/notification supplies it. Completion preserves actual
scheduler outcomes, Stop/Pause, failures and historical records, never manufactures
worker success. Terminal inspection is structural, not a coverage certificate.
Ordinary agent close requires all agreed delivery PRs confirmed merged and remaining
work complete unless the operator explicitly accepts that particular unfinished
delivery. No lifecycle state grants merge, repair, Start, release or cleanup.

<a id="incremental-obligation-resolution-t1238"></a>

## Incremental obligation resolution

This section is retained **independent historical per-job hosted coverage**, not
routine branch monitoring or current checked-merge admission. Its consumers include
explicit hosted requirements and retained/worktree proof readers. They must not
accept repository enrollment, branch green or an outcome-only legacy receipt as
per-job proof. `require_job_coverage=True` remains independent.

Actual failed/timed-out executable jobs need actual successful replacements,
including sparse enrollment/previously unlisted failures. Missing unaffected jobs
may inherit a real earlier pass only after complete supported provider input trees
prove unchanged source/config/dependencies. Reviewed workflow/classifier Git blob
bindings define this old per-job mapping; unknown versions, malformed/truncated
inputs, changed shared inputs, incomplete topology and missing failed-job replacement
refuse. Input equality is not revision inclusion. Conditional skips remain raw skips
and require the applicable original/replacement proof; no synthetic jobs are added.

<a id="successful-same-run-reruns-t1373"></a>

### Successful same-run reruns

`remote_ci_attempts.py` binds exact repository/workflow/run/head/branch, positive
attempt and complete attempt-scoped jobs. Nullable legacy attempts require unique
actual job URL/name/status/conclusion association among at most four attempts;
missing/ambiguous/evicted identity refuses rather than guessing attempt one. Job
pagination is bounded to ten 100-job pages with complete totals and unique IDs.
Same-repository PR runs need actual `head_repository`; forks/unknown events and
`pull_request_target` refuse. Distinct runs require creation order and inclusion.
Later adverse attempts cannot borrow older success.

<a id="complementary-incremental-repair-witnesses-t1297"></a>

### Complementary incremental repair witnesses

An actual intermediate passing job can satisfy its own earlier failure only with
supported input, complete matrix/job identity, single-attempt/order and inclusion
proof. A later applicable failure invalidates that pass. Other failed jobs remain
raw failures; unknown inputs, incomplete jobs or retry ambiguity stay unresolved.
Frozen [repair cohort](../tools/pivan-harness/tests/fixtures/incremental-repair-cohort.md)
and [captured incidents](../tools/pivan-harness/tests/fixtures/remote-ci-incidents.md)
retain their provenance, not new current-task alarm obligations.

<a id="canonical-coverage-reader-compatibility-t1275"></a>

### Canonical coverage reader compatibility

Legacy v1 `coverage` contains version, required SHA, timezone-aware created time,
required checks and optional exact feature/merge/PR binding. Typed readers preserve
it and compatible opaque data; absent witnesses stay absent. Representation is not
proof, consent or success. Ordinary metadata writers preserve original timing and
adverse/unknown fields; no render-time or historical recovery migration occurs.

<a id="explicit-remote-ci-repair-t1250"></a>

## Explicit Remote CI Repair

Repair is an explicit ordinary owning task, not a branch-monitor effect. It is
offered as an adjacent Repair action on each exact failed protected-run link,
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
before the final gesture publishes/starts nothing. Canonical Done owners are admissible without
reopening them during inspection; unrelated active epics are not options. Exact failed branch selects
the saved base, including slash-containing branches, never a default-main fallback.
Single verified catalog candidate may preselect; multiple/zero never default to an
arbitrary epic. Matching incomplete/ambiguous setup and unavailable verification are
separate nonselectable diagnostics; no owner has distinct setup guidance. No catalog write.

Native/helper inspection freshly binds selected workspace/directory, provider numeric
repository/workflow/event/ref/head/run/current positive attempt, actual protection
and complete failure/timed-out/action-required job inventory. Complete pagination,
final attempt/protection/repository rechecks and bounded snapshots remain mandatory.
No original task/receipt is required or fabricated. PR/feature/unprotected, stale,
recovered, ambiguous, partial or incompatible input refuses before affected effects.
A complete empty job inventory on an adverse run is distinct from unavailable
inventory: an explicit bounded no-job run failure (cause unavailable) can form the
ordinary owning task. The existing picker names the failed attempt, links exact run
diagnostics and offers the same explicit epic/Create and start/Cancel controls. No
startup cause, job identity, passing result or rerun authority is invented. Newer
running/provider-success attempts get current-state/refresh refusals without replacing
the selected failure; inspection-only errors state that no task or worker was created.
Chosen eligible epic/catalog/declared clone and exact-base saved-CI setup are revalidated
before allocation; the full inspected destination directory/catalog/base/clone snapshot
must agree. Destination substitution refuses.

Canonical complete packets/validators and new ordinary controls/resources are reused.
`protected-run-v2` keys exclude epic and original-task association; same attempt
coalesces across clicks and parent/job entries, with immutable sorted failure facts.
Old job/run-v1 identities stay unchanged. Cross-original/epic legacy, incompatible,
unknown and higher-attempt overlaps conservatively refuse a new owner rather than
adopt/broaden consent or infer settlement. Partial/uncertain publication reconciles
the exact retained attempt, never blindly reserves/pushes again.

The final gesture consumes live-only native intent once under existing worker,
resource, directory/readiness and actual owning-task Stop/Pause/current controls.
Fresh protected failure and chosen epic/catalog/clone are checked again before exact
scheduler/RPC/session commitment and normal spawn. Only positive prompt acknowledgment
promotes In progress. Cancellation/root change or recovery after publication retains
the task without pretending Start happened. Legacy feature/task-bound payloads and
Start keys refuse new effects. Lost/rejected/uncertain Start retains exact identities;
commitment is neither confirmation nor restart replay.

The repair owns source/scratch/PR/CI and normal completion; no historical task is
reopened, presumed causal or made the new resource owner. Whole-run urgency grants no emergency permissions.
Diagnose every original failure and retain causal disposition; for a complete zero-job
run, diagnose/dispose the run-level failure instead of iterating nonexistent jobs.
An empty inventory or one passing job does not prove run-wide repair. Focused-first sufficient validation and ordinary affected
platform/build/smoke gates bind. Production/UI/native/config/resource changes need
appropriate integration evidence; emergency status waives none. A workflow
rerun is authorized only by the conditional scheduled-workflow post-fix verification: for a
scheduled workflow, after the correction is on the affected branch, the worker may start one fresh
same-workflow run on that fixed branch and must prove its relevant coverage succeeded and the warning
cleared. Cancellation, arbitrary reruns, release/deploy, installed patch/restart, historical migration
or cleanup do not follow.
See [typed repair operations](app-operations.md#deterministic-owning-remote-ci-repair-t1545).

<a id="remote-failure-notifications-t1041"></a>

## Remote failure notifications

The task-history candidate/executor/storage worker and scheduler callback are
removed from the active source path. Branch failures do not feed old notification
queues, resume historical sessions, create tasks or grant repair consent. Retired
readiness/control routes refuse effects. Existing on-disk notification ledgers,
claims/receipts and uncertain history-resume effects are left untouched, not read,
replayed, reset or retroactively settled. Retained native historical-session safety
adapters do not revive notification delivery. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery)
to old installed participants.

<a id="repair-diagnostic-presentation-t1485"></a>

## Repair diagnostic presentation

The maintained pure `lib/repairDiagnosticPresentation.ts` formatter treats supplied
headings/fences/placeholder-looking content as indented literal data, substitutes
once and never mutates original evidence. Each generated section is capped at
16,000 UTF-16 units with fixed identity/error/list allocations and omission markers;
surrogate pairs are not split. Missing evidence and shortened/omitted evidence are
distinct. Current limits include eight failed/pending local checks, eight remote
requirements, twelve sync files and 2,400-unit errors. This is presentation, not
security enforcement or ticket/Start/delivery authority; live rechecks still bind.

<a id="deliberate-indicator-details-t1530"></a>

## Deliberate indicator details

Existing widget-owned nonmodal details open after 1000 ms hover or immediately on
keyboard focus without invoking an action. Pointer/focus travel has 1200 ms grace;
Escape/Close/outside pointer cancels admission and restored focus does not reopen a
dismissed widget. Actual links/actions retain their semantics. Local failure delay,
warning-only filtering, raw history and repair admission remain independent.

## Preserved lifecycle and error semantics

Subscribe before start; dispose late registrations and ignore late/foreign events.
Selected-workspace remote lifetime does not depend on old request counts/keys.
Errors preserve original facts/messages/stages and do not claim global connectivity.
Remote last-known receipt/time survives a failed observation only within its own
workspace; current failure is explicitly unavailable. Local history append remains
best-effort and cannot replace the visible orchestration error. No snapshot navigates
or starts sessions; only separately admitted explicit gestures may act.

## Compatibility, rollout and evidence

Moved to [evidence](evidence/monitoring-workflows.md#compatibility-rollout-and-evidence).

## Retired historical orchestration anchors

The following compatibility headings preserve existing links. Their historical
routine task-alarm orchestration, count projections and restart-settlement claims
were replaced by protected-branch health above; they describe no current
runtime behavior. Original fixture
captures/provenance remain unchanged. Independent per-job/attempt/coverage contracts
remain at their named owners, not as an active historical task alarm engine.

<a id="local-remote-ci-validator-reuse-t1390"></a>

### Local Remote CI validator reuse

Legacy explicit readers reuse code only, validating fresh records. Routine branch
observation does not scan/validate every old Kanban; no validator-result cache.

<a id="outcome-based-historical-alarm-retirement-t1465"></a>

### Outcome-based historical alarm retirement

Outcome-only legacy proof remains for independently retained readers; there is no
ordinary historical alarm retirement writer, retrospective bridge or task counter.
It is not independent per-job coverage or current checked-merge approval.

<a id="proven-pending-replacement-t1164"></a>

### Proven pending replacement

Retained readers preserve positive identity/order rules. Current branch pending and
retained adverse facts are owned by the new reducer, not task metadata updates.

<a id="superseded-ci-evidence-parity-t1225"></a>

### Superseded CI evidence parity

Moved to [evidence](evidence/monitoring-workflows.md#retired-historical-orchestration-anchors--superseded-ci-evidence-parity-t1225).

<a id="stranded-feature-reconciliation-t1245"></a>

### Stranded feature reconciliation

Removed from routine observation. Old feature failures remain historical; unrelated
base/nightly green cannot invent original provider evidence or current branch debt.

<a id="captured-real-data-proof-reconciliation-t1255"></a>

### Captured real-data proof reconciliation

Frozen exact provider receipts remain test inputs for surviving proof readers.
Metadata-only exact lookup is not complete attempt/job proof or retrospective repair.

<a id="current-cohort-cancellation-applicability-t1265"></a>

### Current-cohort cancellation applicability

Independent coverage retains original/replacement applicability checks and actual
matrix obligations. Cancelled/skipped alone is not passing evidence.

<a id="recovered-ci-alarm-diagnostics-t1460"></a>

### Recovered-CI alarm diagnostics

Old per-request diagnostic/count production is removed. New rows distinguish actual
current branch state, retained failure, recovery pending and unavailable evidence.

<a id="workflow-startup-repair-t1378"></a>

### Workflow-startup repair

Retained zero-job binding requires exact push/repository/head/branch/single-attempt
and canonical workflow ID/path/name plus complete zero jobs. A path-as-name startup
fallback needs that positive binding. Per-job coverage still needs actual nonempty
successful replacement and every applicable obligation; unsupported retries refuse.

### Behavioral evidence and protected expectations

Moved to [evidence](evidence/monitoring-workflows.md#retired-historical-orchestration-anchors--behavioral-evidence-and-protected-expectations).

### Change-impact probe and successor routing

Moved to [evidence](evidence/monitoring-workflows.md#retired-historical-orchestration-anchors--change-impact-probe-and-successor-routing).
