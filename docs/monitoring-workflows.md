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
| Enrollment/reduction       | `branch_health.py`: canonical repositories, fair continuation, retained failures/history and finite task checked results                                                                     |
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

## Protected-branch health (T1625)

### Enrollment and canonical identity

Task/PR activity enrolls repository identity with optional finite attribution, not
an indefinite task alarm. T1639 prospectively replaces perpetual/cold polling with
read-only task-reference eligibility: any canonically open referencing task, or a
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
rotating reads notice reopening or a newly supplied canonical closure. T1652's monitor-only reader recognizes one canonical `## Status:` while ignoring subordinate `**Status:**` only under Notes → Original proposal metadata; competing canonical/other status declarations still refuse. Shared lifecycle close/write/retention admission is unchanged. A bounded derived `taskReferenceErrors` map records first-invalid attempts separately from valid last-good references, without inventing status or membership. Successful rereads and authoritative removal clear errors; old stores default to an empty map. Unvisited/invalid input keeps global selection incomplete but never assigns relevance to an unassociated repository. Known relevant failed reads retain uncertainty; a positive independent reference wins union membership. Removed authoritative references and closure
are noticed in finite fair sweeps, without restarting the monitor. The archival
identity seed remains read-only and creates no retroactive results/notifications.

All routine provider paths, including pending finite attribution, require an active
repository reference. Unassociated registration cannot bypass selection. Inactive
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

### Current revision and retained failure

For each eligible repository discover actual protected branches, including release
paths such as `release/foo`. Effective rules/classic requirements use the bounded
monitor-only metadata policy below; current tips and scoped run/check/status
manifests remain fresh. Access, pagination or protection ambiguity
is unavailable, never an empty healthy set. Branch discovery is separate from
[saved checked-merge setup](pivan-harness-cli.md#saved-repository-ci-setup).

Current branch-change observations use exact repository, branch, workflow/check
producer, revision, run and positive attempt identity. Applicable optional push
workflows matter as well as required contexts. Schedule/manual/PR-feature green
cannot cover a protected-branch failure. There is no second YAML/path classifier
or perpetual historical job-name inventory. A past passing optional workflow does
not become expected on every later path-filtered change; unresolved actual failed
scope and independently discovered required contexts remain obligations.

Protected branch-tip push/required proof remains separate from independently bound
non-PR event contexts on positively discovered protected refs (including schedule
and workflow_dispatch). Repository eligibility never widens the protected-ref set.
PR/PR-target and nonprotected pushes are excluded before association parsing,
detail work or recovery reads, even when a PR base names main. The same predicate
excludes persisted legacy contexts from current counters without changing their
original bytes; they remain historical evidence outside the current-report widget. Protection
removal stops current/recovery work; failed discovery retains last-known scope and
honest uncertainty. No default-branch-name assumption establishes protection.
Schedule/manual green cannot clear a push failure or certify a delivered revision.
Recovery needs the same canonical workflow/event/ref scope and positively newer
creation order, or a strictly higher attempt of the same run, with ancestry proof.

States are **Passed**, **Pending**, **Failed** and **Unavailable**. Exact scoped
CI=no is retained internally but omitted from normal rows, monitored totals,
ARIA and Copy; an empty monitor is neutral, never Passed. The no-CI reader consumes `repo_ci_expectations.Snapshot` from referenced
canonical tasks and committed clean primary/main catalogs, not provider absence or
a feature-controlled catalog. Missing/conflicting setup remains unknown. Only the
configured base gets N/A; runs, check-runs, statuses or retained adverse evidence
contradicting CI=no refuse to mask it. Configuration discovery is never refreshed or
written by this reader. A configured main cannot certify undiscovered other scopes.

No observations,
no applicable proof or no discovered protected branches is not passed. Actual
applicable failure/timed-out/action-required/error is adverse. Skipped/neutral/
cancelled alone is neither passing proof nor an invented executable failure.
Conditional skipped jobs can coexist with a genuinely successful workflow, but a
skipped required result does not satisfy that required context.

Current revision and unresolved failures are separate. A newer pending result
retains the original failure as **Recovery pending**. Provider/transport/persistence
errors retain known evidence and show **Unavailable**, overriding a stale pending
flag. Only positively ordered same-scope success establishes recovery. Distinct
runs use provider creation chronology; same-run recovery needs a strictly higher
provider attempt. Update/arrival time, numeric run magnitude, an old-head rerun or
unrelated green cannot erase a newer failure. Tip/attempt rebinds and inclusion
proof prevent cross-revision green. Force-push/non-ancestor/ambiguous order remains
unavailable or correctly bound current evidence, never assumed recovery.

History retains original adverse and real recovery references. Unresolved failures
are outside bounded history eviction and never expire with recency, task closure,
scratch cleanup or an unavailable provider.

### Persistence and bounded work

The version-2 store is `<selected workspace Git dir>/pivan-branch-health/state.json`,
not task metadata, task scratch or the retired disposable detail cache. Exact Git
root and workspace/directory identity are pinned. Inherited Git routing is ignored;
no ancestor repository is selected. Bounded regular-file/no-follow directory-fd IO,
a short persistence flock, generation/CAS checks and atomic pending-file replacement
with file/directory synchronization protect writes. Missing/corrupt/unknown state
refuses without resetting to empty green. Provider I/O stays outside short locks;
concurrent enrollment survives observation. An independent observation lock prevents
overlapping sweeps without excluding registration.

Default bounds: 150-second whole observation, 45-second repository quantum,
30-second maximum provider read, finite validated pagination and rotating
repository/branch/task continuation. Local reference/archival/catalog work shares
the deadline, leaving native-cap return/commit headroom. Archival import also rotates
256-task batches. A bounded, nonsymlink local catalog hint may only decline a CI=no
omission candidate, avoiding irrelevant Git proof. Every actual omission still uses
the unchanged committed clean primary/main Snapshot and final content/trust rechecks;
local hints never establish setup truth or modify independent checked-merge readers.
Equivalent trusted catalog/scope reads are reused only within an
observation (including failed reads), retaining canonical-task checks and final
clean-main/committed-catalog change detection; Git reads use the remaining deadline. Two pending finite task contexts receive a bounded attribution
opportunity. Missing expected proof is pending only within the five-minute grace,
then unavailable. Seven-day recency selects healthy detail work, not failure expiry;
eligible repositories still receive fair tip/discovery opportunities. Ineligible
repositories receive no routine provider reads. Event discovery rotates two
validated 100-run pages per repository opportunity over exact protected-ref/non-PR
event queries and a seven-day window. Common schedule/manual opportunities alternate
with the supported Actions trigger rotation; positively bound stored kinds remain included. Scope-bound
continuation survives protection changes. Feature/PR floods never occupy these
windows or produce their coverage warnings. Each actual protected query is capped
at ten pages/1,000 scoped runs with explicit incomplete/deferred diagnostics.
Observation is last-known health with bounded fair detection latency, not a claim
that every possible new event has already been observed.
Known unresolved contexts receive independent rotated workflow/event/ref recovery
reads (four contexts per opportunity, first 100 relevant candidates), even outside
the window. Unused slots refresh known current healthy contexts; a context already
discovered in that observation receives no duplicate manifest read. Limits do not evict adverse facts. Branch/event work alternates priority
to prevent a branch quantum from permanently starving event observation.

T1669 prospectively replaces only T1658/T1659's every-poll metadata audit, under
the operator-approved incremental monitoring/180-second follow-up. First eligibility
and a 30-minute maximum metadata window bind actual protected refs, effective
requirements and canonical workflow paths. A private optional `monitorMetadata`
record in the same store survives helper/app restart; there is no new service,
settings product or second authoritative scope. Schema 1 binds canonical/numeric
repository identity and aliases under the store's existing workspace/directory
identity/CAS. Bounds are 64 refs, 128 workflows, 256 run fingerprints and 256 KiB per
repository within the unchanged 8 MiB store limit. These bound the optimization,
not coverage: over-capacity refs use the existing cache-free full/fair observation;
workflow/byte overflow declines cache publication without truncating actual scope.
Missing, unsupported, malformed,
integrity-mismatched, oversize, future/expired/clock-reversed or identity-mismatched
metadata refreshes/refuses without resetting durable facts. New eligibility and
explicit refresh invalidate; deferred eligible siblings retain refresh intent as
a cache miss for their next fair opportunity. Undetectable external configuration
changes are noticed at the next fair refresh opportunity; metadata is never usable
past 30 minutes even when that opportunity is later. Fresh tip protection/classic
summary or manifest producer/path/numeric-identity contradictions invalidate/refuse.
A failed refresh is Unavailable with prior evidence/check time, not stale fallback-green.

Normal unchanged warm monitoring does zero repository/protected-list/effective-rules/canonical-workflow
rediscovery. Fresh exact-tip/recent scoped manifests and required check/status reads
remain bounded and fair; no unsupported updated-since filter or SHA-only cursor is
used. The existing seven-day event/ref discovery and explicit incomplete/page bounds
remain. Known current/unresolved scopes still get creation-unfiltered recovery;
retained run IDs missing behind an incomplete first page additionally get exact
current-attempt reads. No globally complete per-poll/history guarantee is invented.

Unchanged verified completed outcomes reuse digest-bound existing job proof after a
fresh fingerprint of repository/producer/event/ref/revision/run/positive attempt/path/
name/created+updated/status/conclusion/URL. They do not reread unchanged jobs, canonical
workflow names or run details. New, changed, pending, unknown or invalid chronology
gets fresh detail/rebinding; identical verified adverse proof need not be reread just
to retain it. Historical push failures, including recovered failures, locate the
original payload in existing outcomes, unresolved failures, settled facts or bounded
history. Only the reducer's disposition annotation is removed; the complete original
digest must still match. Evicted/mutated/missing proof reacquires details, without
new retention or backfill. Every adverse manifest retains identity/ancestry checks;
monitoring acquires only the existing newest-per-workflow historical reduction's
details, independent of manifest order. Cold/expired metadata reacquires full proof.
Existing independent full readers retain their original fresh detail/refusal path. Successful lightweight
revalidation advances health checkedAt, never run execution times; refusal/deferment
retains the prior checkedAt. Failed discovery/recovery marks affected unvisited known
contexts Unavailable rather than leaving them fresh Passed. No cached result approves
a merge, certifies hosted coverage/finite delivery or ages out an unresolved failure.
Budget exhaustion retains facts/diagnostics; ordinary polling continues fairly,
without a new worker or unbounded retry loop.

Selected branch first-page overviews (effective rules, exact-tip/recent push
manifests, and applicable classic-required check/status manifests) are acquired in
small sequential REST groups. Workflow identity and first job page, or identity and
an admitted healthy full-reader run rebind, can share another group. Up to four
independent known-event first pages and selected initial branch tips use the same
sequential transport; initial tip responses are consumed once, never reused for the
final tip rebind. There is no generic cross-poll HTTP response cache, concurrent
request spray or GraphQL rollup admission. Later pages, changed/full-detail final
run rebinds and final branch-tip rebinds remain fresh scalar reads.
Each group has at most six exact endpoints, 2 MiB per response, and one total
subprocess timeout no longer than the existing 30-second/read and remaining
repository/whole budget. A slow group cannot reset a quantum or finite attribution
reservation. Completed exact-URL/status-bound siblings survive partial refusal or
timeout; byte framing precedes per-response strict UTF-8/JSON decoding, so malformed
text cannot poison a completed valid sibling or become valid via replacement.
Missing/malformed/refused results remain unavailable without batch replay.
All existing identity, producer, paging/completeness and recovery validators still
run. A requirement refusal retains newly acquired adverse manifests, never green.

The observation-local transport uses configured `gh auth token --hostname github.com`
once and sequential `curl -q --config -` transfers to fixed `api.github.com` URLs.
Credentials travel only in subprocess stdin, never argv, files or diagnostics;
ambient curl config, redirects, retries and parallelism are disabled. Missing
credential/curl support refuses honestly. Scalar acquisition retains `gh api`.
This reduces process/connection overhead, not the number of evidence HTTP GETs;
controlled source-fixture timings and short service probes are not a production
latency guarantee. Monitoring batches cannot certify finite delivery or checked merge.

### Wire, presentation and finite task results

The existing snapshot `raw` carries explicit branch-health `schemaVersion: 2`,
workspace/checked time, repository/branch observations, retained failures/history,
finite task contexts and diagnostics. Deprecated task-count envelope fields remain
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
active/inactive/unknown, selection time and reference provenance; `branches` retains protected-tip proof and `contexts` independently carries
event/ref/PR observations. Both containers exist even when never observed. Summary
counts only active protected current contexts and omits detached/no-CI scopes,
with separate internal retained-unresolved and no-CI totals.
A validated v1 store upgrades only derived state in memory/on its next normal atomic
write; all evidence remains intact. Old participants refuse v2; corrupt/unknown
versions never reset to green. Matching helper/native/frontend adoption is required.

T1674 shows the widget only for current relevant protected failures or explicit
monitoring errors; healthy, pending-only, empty and uncertainty-only states have no
widget. Observation and retained evidence continue independently, and hidden is not
a success claim. While visible, T1652's complete-report contract applies: the widget
shows only a concise status and the **complete current
report**: repository/protected branch, result, last check, safe run link(s). A pure
feature-owned projection supplies both rendering and the complete clipboard text,
including passing and fourth-plus rows. It folds current protected scoped observations
by branch for presentation only; strict wire context counts and underlying event,
workflow, attempt and recovery identities are unchanged. Result order is Failed →
Unavailable → Pending → Passed, then explicit repository/branch name order. Mixed
adverse/unavailable/pending distinctions remain in the result field; all current and
unresolved adverse links remain, without history narration. The same report model
selects meaningful workflow/check labels and safe URLs for display and complete
Copy. Only passed required jobs positively bound to a passed parent in the same
ref/event/revision/run/attempt observation are omitted as redundant. Failed,
pending, unavailable, unbound and distinct evidence stays flat and reachable.
Names come from validated metadata, never URL parsing; missing names use honest
nonordinal fallbacks. Every whole link includes its own verified verdict as
`Name — Failed / Passed / Pending / Unavailable`, never the branch aggregate result.
Duplicate names retain event, attempt or existing workflow file context only as
needed, without repeating the verdict. Failed links come first, then meaningful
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
relative age without rewriting evidence; accessible exact time and complete Copy agree.
Workspace switch/unmount disposes the timer and clears foreign facts.

New task activity can create a finite delivered-PR or requested-revision context.
Supplied merge metadata is input, not provider proof: PR URL/number/repository/base/
merged state/merge SHA are freshly bound before settling. Canonical or positively
bound alias URLs are accepted; another repository's PR cannot be borrowed. Task
Details shows checked time, outcome, actual revision and scoped links. An actual
later included success is labeled later recovery, not proof the old commit itself
passed. A later failure does not certify an older delivered revision failed.
Before settling, the at-most-two-context finite opportunity independently reacquires
repository/protection/current-tip/requirements/workflow/run/job proof with a cache-free
Provider, then binds PR/delivered revision/ancestry. Monitoring metadata/outcomes are
not finite-result admission. Its bounded work is accounted separately from warm polling;
it shares the unchanged whole deadline/reservation. Repair inspection/create/start
and checked merge retain their unchanged independent fresh readers. The first terminal
result is frozen; later external regressions belong to branch health and never reopen
the task or rewrite its worker/result.

Legacy requests/history stay readable under **Historical CI evidence**. The shared
Kanban/Cockpit Details view explains that observations may include pre-existing runs,
not executions launched by the task, and labels receipt times **Observed at**.
Grouping and raw receipt details are unchanged; historical success is not a finite
revision result. Done, merged, empty requests and enrollment alone never imply
checked=true. Historical records have no Repair affordance; exact failed protected-run actions belong to the current report, without inventing historical provenance.

## Equivalent post-merge enrollment (T1609)

Ordinary direct/PR/finalizer registration now returns a durable repository-enrollment
receipt and optional finite context. Duplicate activity coalesces; it does not
reconcile old task failure history. Registration is neither CI completion nor
coverage proof. Inspect partial/busy/refused effects before retrying accepted work.

Explicit saved hosted-CI gates retain their independent legacy contract. Missing
provider-bound workflow identity refuses with monitoring enrolled but hosted gate
unresolved, not an enrollment-as-coverage shortcut. Legacy sparse/rich workflow
binding, immutable `enrollmentIdentity`, additive required checks and typed coverage
receipts remain where those separate consumers require them. Unknown/ambiguous
identity refuses, and raw historical receipts are never retrofitted.

## Concurrent close and observation persistence (T1444)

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

## Exact revocable unattended merge (T1230)

This is a compatibility anchor, not a handoff recipe. No new v1 grant/v2 handoff,
background executor or timeout fallback exists. Native/application observers have
no mutation port; direct helpers and stale submissions refuse. Foreground delivery
alone owns authorized checked merge and provider confirmation.

Keep the delivery session through sufficient local validation/current smoke, PR
publication, bounded [task-ci-wait](pivan-harness-cli.md#bounded-foreground-ci-observation),
checked merge and provider confirmation. A progressing wait timeout permits another
useful observation, not abandonment or unattended merging. Diagnose failures/stalls/
unknown provider scope; post-merge branch health is asynchronous.

Reviewed committed clean primary/main epic setup supplies exact repository/base CI
yes/no and trusted required producers, refreshed only on operator request. CI=yes
requires fresh exact-current-head/current-attempt success. Required skipped/neutral/
pending/unavailable is not green; known failures survive later detail errors. CI=no
is hosted N/A, not tests/local validation passed. Repository CI owns applicability,
not installed workflow classifiers. Real protection/review/provider refusals bind.
Branch green, enrollment and historical coverage waive none of these controls.

Strict legacy v1/v2 controls/history stay readable and inert. `task-merge inspect`
and genuinely authorized `revoke` retain generation/head/native-origin/CAS controls.
Marked/in-flight/unknown external effects require provider observation, never replay
or a rollback claim. A confirmed merge does not authorize retrospective task-history
rewrites; explicit current enrollment can record its finite context. Already-running
old participants may still finish an external effect; source delivery cannot undo it.

## Registered asynchronous failure lifecycle (T1192)

Lifecycle judgment, engineering validation, worker result, provider CI and action
consent are independent. Explicit Start/Resume can authorize diagnosis despite
adverse facts; no snapshot/notification supplies it. Completion preserves actual
scheduler outcomes, Stop/Pause, failures and historical records, never manufactures
worker success. Terminal inspection is structural, not a coverage certificate.
Ordinary agent close requires all agreed delivery PRs confirmed merged and remaining
work complete unless the operator explicitly accepts that particular unfinished
delivery. No lifecycle state grants merge, repair, Start, release or cleanup.

## Incremental obligation resolution (T1238)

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

### Successful same-run reruns (T1373)

`remote_ci_attempts.py` binds exact repository/workflow/run/head/branch, positive
attempt and complete attempt-scoped jobs. Nullable legacy attempts require unique
actual job URL/name/status/conclusion association among at most four attempts;
missing/ambiguous/evicted identity refuses rather than guessing attempt one. Job
pagination is bounded to ten 100-job pages with complete totals and unique IDs.
Same-repository PR runs need actual `head_repository`; forks/unknown events and
`pull_request_target` refuse. Distinct runs require creation order and inclusion.
Later adverse attempts cannot borrow older success.

### Complementary incremental repair witnesses (T1297)

An actual intermediate passing job can satisfy its own earlier failure only with
supported input, complete matrix/job identity, single-attempt/order and inclusion
proof. A later applicable failure invalidates that pass. Other failed jobs remain
raw failures; unknown inputs, incomplete jobs or retry ambiguity stay unresolved.
Frozen [repair cohort](../tools/pivan-harness/tests/fixtures/incremental-repair-cohort.md)
and [captured incidents](../tools/pivan-harness/tests/fixtures/remote-ci-incidents.md)
retain their provenance, not new current-task alarm obligations.

### Canonical coverage reader compatibility (T1275)

Legacy v1 `coverage` contains version, required SHA, timezone-aware created time,
required checks and optional exact feature/merge/PR binding. Typed readers preserve
it and compatible opaque data; absent witnesses stay absent. Representation is not
proof, consent or success. Ordinary metadata writers preserve original timing and
adverse/unknown fields; no render-time or historical recovery migration occurs.

## Explicit Remote CI Repair (T1250)

Repair remains an explicit ordinary owning task, not a branch-monitor effect.
T1663 prospectively replaces receipt-bound Task Details/feature repair with an adjacent
Repair action on each exact failed protected-run link. Passed/pending/unavailable
links get none; parent/job entries positively bound to one run lead to its whole-run
owner. Preserve each link's verdict/order/href and complete report Copy; action/picker
status never enters copied report data. No action occurs on hover, focus, polling,
Copy or dismissal. The small picker names the workflow, explicitly selects an active
epic and offers one final Create and start gesture, Cancel and honest local status.
Single verified catalog candidate may preselect; multiple/zero never default to an
arbitrary epic. Missing setup remains an actionable refusal, not a catalog write.

Native/helper inspection freshly binds selected workspace/directory, provider numeric
repository/workflow/event/ref/head/run/current positive attempt, actual protection
and complete failure/timed-out/action-required job inventory. Complete pagination,
final attempt/protection/repository rechecks and bounded snapshots remain mandatory.
No original task/receipt is required or fabricated. PR/feature/unprotected, stale,
recovered, ambiguous, partial or incompatible input refuses before affected effects.
T1682 distinguishes a complete empty job inventory on an adverse run from unavailable
inventory: an explicit bounded no-job run failure (cause unavailable) can form the
ordinary owning task. The existing picker names the failed attempt, links exact run
diagnostics and offers the same explicit epic/Create and start/Cancel controls. No
startup cause, job identity, passing result or rerun authority is invented. Newer
running/provider-success attempts get current-state/refresh refusals without replacing
the selected failure; inspection-only errors state that no task or worker was created.
Chosen active epic/catalog/declared clone and saved-CI setup are revalidated before
allocation; destination directory/catalog/clone substitution refuses.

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
appropriate integration evidence; emergency status waives none. No workflow rerun,
release/deploy, installed patch/restart, historical migration or cleanup follows.
See [typed repair operations](app-operations.md#deterministic-owning-remote-ci-repair-t1545).

## Remote failure notifications (T1041)

The task-history candidate/executor/storage worker and scheduler callback are
removed from the active source path. Branch failures do not feed old notification
queues, resume historical sessions, create tasks or grant repair consent. Retired
readiness/control routes refuse effects. Existing on-disk notification ledgers,
claims/receipts and uncertain history-resume effects are left untouched, not read,
replayed, reset or retroactively settled. Retained native historical-session safety
adapters do not revive notification delivery. Old installed participants require
separately authorized compatible adoption; source delivery is not installation.

## Repair diagnostic presentation (T1485)

The maintained pure `lib/repairDiagnosticPresentation.ts` formatter treats supplied
headings/fences/placeholder-looking content as indented literal data, substitutes
once and never mutates original evidence. Each generated section is capped at
16,000 UTF-16 units with fixed identity/error/list allocations and omission markers;
surrogate pairs are not split. Missing evidence and shortened/omitted evidence are
distinct. Current limits include eight failed/pending local checks, eight remote
requirements, twelve sync files and 2,400-unit errors. This is presentation, not
security enforcement or ticket/Start/delivery authority; live rechecks still bind.

## Deliberate indicator details (T1530)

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

## Retired historical orchestration anchors

The following compatibility headings preserve existing links. Their historical
routine task-alarm orchestration, count projections and restart-settlement claims
are superseded by T1625 above, not additional runtime behavior. Original fixture
captures/provenance remain unchanged. Independent per-job/attempt/coverage contracts
remain at their named owners, not as an active historical task alarm engine.

### Local Remote CI validator reuse (T1390)

Legacy explicit readers reuse code only, validating fresh records. Routine branch
observation no longer scans/validates every old Kanban; no validator-result cache.

### Outcome-based historical alarm retirement (T1465)

Outcome-only legacy proof remains for independently retained readers; there is no
ordinary historical alarm retirement writer, retrospective bridge or task counter.
It is not independent per-job coverage or current checked-merge approval.

### Proven pending replacement (T1164)

Retained readers preserve positive identity/order rules. Current branch pending and
retained adverse facts are owned by the new reducer, not task metadata updates.

### Superseded CI evidence parity (T1225)

Structural lifecycle inspection never certifies hosted proof. Legacy histories stay
readable; branch observation neither settles old requests nor rewrites worker facts.

### Stranded feature reconciliation (T1245)

Removed from routine observation. Old feature failures remain historical; unrelated
base/nightly green cannot invent original provider evidence or current branch debt.

### Captured real-data proof reconciliation (T1255)

Frozen exact provider receipts remain test inputs for surviving proof readers.
Metadata-only exact lookup is not complete attempt/job proof or retrospective repair.

### Current-cohort cancellation applicability (T1265)

Independent coverage retains original/replacement applicability checks and actual
matrix obligations. Cancelled/skipped alone is not passing evidence.

### Recovered-CI alarm diagnostics (T1460)

Old per-request diagnostic/count production is removed. New rows distinguish actual
current branch state, retained failure, recovery pending and unavailable evidence.

### Workflow-startup repair (T1378)

Retained zero-job binding requires exact push/repository/head/branch/single-attempt
and canonical workflow ID/path/name plus complete zero jobs. A path-as-name startup
fallback needs that positive binding. Per-job coverage still needs actual nonempty
successful replacement and every applicable obligation; unsupported retries refuse.

### Behavioral evidence and protected expectations

Historical sample timings/totals do not certify current source. Use current qualified
suite/smoke evidence and independent provider results for the actual delivery head.

### Change-impact probe and successor routing

Local/remote owners remain cohesive and independently testable. Feature ownership
rules still govern inward dependencies; this change creates no automatic successor,
repair/task intake, generic monitor or operator workflow.
