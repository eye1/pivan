# Frontend monitoring workflows

Local Check and task-linked remote CI have independent frontend owners. T1573
removes the redundant Network recovery timer/job, global outage slice and Editor
badge; Git and CI retain their own original errors and history, never global
connectivity claims. Native schedulers, hosted-CI policy, history persistence and repair
session admission are unchanged. There is no shared generic monitor or new polling.

## Contracts and single owners

| Boundary                     | Owner / contract                                                                                                                                                                                         |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local subscription lifetime  | `features/monitoring/application/localMonitor.ts`: subscribe before start, publish matching snapshots and retain best-effort orchestration-error reports, dispose late registration                      |
| Remote subscription lifetime | `features/monitoring/application/remoteMonitor.ts`: inactive request key publishes idle and stops; active key subscribes before start, rejects foreign/late snapshots and reports errors                 |
| React lifetime and clock     | `features/monitoring/hooks/`: local depends on workspace object, remote on root and sorted active-request key                                                                                            |
| Pure decisions               | `features/monitoring/domain/`: local/remote indicator projections, local diagnostic/history classification, tracked PR collection and request-key policy                                                 |
| State adapters               | `features/monitoring/state/`: independent `ciMonitor` and `remoteCiMonitor` reducers/actions                                                                                                             |
| Indicator rendering          | `features/monitoring/ui/`: existing local visibility delay and independent remote status                                                                                                                 |
| Repair diagnostics           | `features/monitoring/prompts/`: evidence rendering and diagnostic caps; compiled `remote-ci-repair` instructions own the dedicated repair contract; session-launch owns confirmation/launch/cancellation |
| Native transport             | `services/ciMonitor.ts`, `services/remoteCiMonitor.ts`: unchanged command names, payloads and event envelopes                                                                                            |
| Wire values                  | `shared/monitoring.ts`: framework-free snapshot, request and tracked-PR shapes; `types.ts` retains the existing DTO facade for other consumers                                                           |

Application capabilities expose subscription, start/stop, clocks and fact outputs,
not Redux/React or native implementations. Local and remote capabilities stay separate:
only local reports orchestration errors to local history. Local success does not
prove GitHub/API health or clear another owner's failure. Remote monitoring never interprets task close gates. `MonitorWorkspace`
is the structural metadata subset consumed inward, not the mixed shell DTO.

The public entrypoint list is exact in `tooling/frontend-ownership.json`: shell
hooks/UI, externally consumed slices/selectors and repair builders. Lifecycles are private to the feature. No runtime barrel eagerly imports
all owners. Git and session-event adapters retain failures in Git's diagnostics;
session-launch consumes public repair builders. Monitoring has no reverse feature
dependency. Harness divergence remains the existing Git-owned indicator, not CI state.

The workspace local Check scheduler starts immediately, then waits three minutes
between scheduled runs; requested reruns share that three-minute cooldown and remain
coalesced by the native scheduler. Native omitted intervals default to three minutes
and shorter requests are clamped to that floor. Remote CI polling and local
failure-visibility timing remain independent. No monitoring timer requests Git sync.

## Repair diagnostic presentation (T1485)

Remote CI, local Check and harness-sync repair builders use the pure
`lib/repairDiagnosticPresentation.ts` formatter. Every supplied line is inside an
indented Markdown literal block (CR, LF and CRLF included); supplied headings,
fences and placeholder-looking text remain data. The strict template renderer
still substitutes once. This is presentation, not sanitization or security enforcement.

Each generated diagnostic section is at most 16,000 UTF-16 code units, including
static snapshot explanation, labels, separators, indentation and omission markers.
It does not limit original history, transport, errors or fixed app instructions.
Fixed allocations reserve identity and failure evidence: scalar fields normally
256 (at most 512), paths/URLs 768, each local raw/scheduler or remote observation
error 2,400. Local Check keeps separately labeled, whitespace-normalized derived
failure excerpts (up to four, 180 payload units each) and a raw tail; distinct
scheduler errors retain their own tail, identical errors use a shared reference.
Retained slices never split surrogate pairs. Markers distinguish shortening/zero
omission from absent evidence; shortened paths/refs are not executable targets.
Original inputs are never mutated; live rechecks and existing secret protections
remain required.

Lists retain input order and shown/total/omitted counts: at most eight local failing
and eight pending checks, eight Remote CI required checks, twelve sync changed files.
Each local check name/status/conclusion contribution is 128; each sync status is
128 and path 768. Count knobs and the local error payload knob floor fractions,
clamp above their default hard maxima (8, 12 and 2,400 respectively), and use the
default for negative, NaN or infinite values. Zero retains no entries/error payload
and explicitly reports omission, never genuine absence. The error payload limit
is further reduced when needed to fit its complete 2,400-unit contribution.
Diagnostic formatting grants no ticket, Start or delivery exception. Local Check
and sync retain their own launch contracts; selection, ownership, history and
authority are independent of supplied text.

## Equivalent post-merge enrollment (T1609)

Registration and provider-confirmed merged-feature reconciliation share the same
base-request upsert. Same task/directory, repository, PR, branch/ref, revision and
workflow obligations retain their original request ID, registration time, adverse
observation and control provenance. Required check inventories accumulate, never
shrink; replaying unchanged or smaller inventories does not rewrite the record.
Feature execution controls and alarm recovery remain independently owned.

Workflow names alone cannot bridge sparse and rich descriptors. A common path/ID
with no conflicting identifiers, or complete unambiguous provider workflow discovery,
binds them. Failed, truncated or ambiguous discovery keeps independent contracts;
provide the exact workflow path/ID to resolve ambiguity. Local checkout discovery
never pairs a reported name with the first unrelated workflow file.

When effective base workflow/check inputs enrich a legacy hashed request, optional
`enrollmentIdentity` retains version 1 and the original `repository`, `workflow` and
`requiredChecks` digest inputs. Current digest consumers reconstruct the original
ID while coverage consumers inspect the cumulative effective requirements. The
extension cannot shrink scope, transfer repositories or change known workflow
identity; it cannot appear on feature requests. New receipts retain the same typed
optional identity for exact digest reconstruction after retirement/restart; it does
not prove a passing outcome or coverage. Original raw receipts stay untouched rather
than being retrofitted with compatibility data. Python, TypeScript and native
readers preserve compatible opaque fields. Old opaque-preserving readers retain
it, but old digest-only proof readers can conservatively refuse enriched contracts.
Ship compatible participants together; source delivery is not installed adoption.

Existing duplicate IDs and all receipts remain intact, with no migration, alias
control or destructive collapse. Task Details groups only matching base obligations
with the same observed run and positively bound attempt, matching status/error,
control and opaque facts. Original scopes/IDs remain in expandable enrollment
details; the single repair control uses an original failed request and unchanged
native admission. Different runs/attempts/scopes and ambiguous/error observations
stay visible. History groups identical execution receipts before the five-row
limit and exposes original receipts. Raw monitor totals are unchanged; grouping
is not recovery, coverage proof or repair/Start/merge authority.

## Local Remote CI validator reuse (T1390)

The Python observer retains one successfully loaded validator implementation per
process, keyed by canonical selected runtime root and validator path. Repeated
calls reuse code only: every existing validation still runs against fresh parsed
records, including idle/history-only tasks and lock/write/control boundaries.
Changing runtime identity replaces the slot (including dependent module state);
failed imports remain retryable. Packaged code is immutable during an operation;
same-path source hot reload is not supported. Fresh native subprocesses start cold.
No persistent index, validation-result cache, provider or scheduler change is added.

A disposable 401-record fixture (five active, mostly idle/history-only, malformed
and schema-invalid neighbors) reduced module executions from 405 per sweep to one
cold/zero warm, preserving 410 validations, 12 mocked provider reads, complete
results and persisted bytes. Python 3.12.14 on macOS measured a median 160 ms before
versus 83 ms after across two fresh processes with two restored-input sweeps each.
These are local sample timings, not an installed-app or full-run latency promise;
filesystem scanning/parsing/validation and real provider latency remain. Source
regressions: `test_remote_ci_validator_reuse.py` and `test_workspace_provider_cache.py`.
Compatible release/install is separate from source delivery.

## Concurrent close and observation persistence (T1444)

The finalizer and remote observer/control/registration commits share the short
canonical task-scratch directory-inode flock through `task_completion`. No new
lock file is allocated and observation does not acquire checklist admission. Finalizer
snapshot and checklist/Kanban lifecycle writes are inside it; provider reads and
finalizer enrollment/summary/native tails are outside. Remote operation/control
locks precede the commit lock. Finalizer takes commit then nonblocking directory/index
exclusion and releases commit before invoking remote enrollment; no reverse lock wait
or provider call is added inside this boundary. Shared Kanban replacements reuse it.

An observation based on pre-close state may carry only its remoteCi update across
the exact canonical close delta: unchanged transition prefix plus its close event,
matching timestamp/evidence, Done/Complete and identical independent/opaque domains.
Any concurrent remoteCi change (including merge authority), Stop/Pause, owner,
reopen, target replacement or unrelated edit refuses rather than borrowing that
exception. Explicit control/delegation/registration writes retain strict compare-and-swap.
Newer observations, raw failures/history, scheduler fields (including legacy opaque
inputs) and unknown extensions are not normalized away by the commit helper.

Base enrollment retains ordinary observed queued/running feature contracts and their
last observation, as well as cancellation-backed pending and failed contracts. A matching
base registration is not provider completion evidence. Existing proven successful
retirement still applies; unobserved matching feature enrollment keeps its prior behavior.
Repeated registration reuses immutable request identity without duplicating history.

Actual operation/control flock contention at `register` or `register-pr-json` returns
exit 2 and one JSON diagnostic on stdout: `outcome: "busy"`,
`reason: "remote-ci-lock-held"`, the canonical `kanban` path and `lock` name
(`remote-ci-operation.lock` or `remote-ci-control.lock`). It is not an enrollment
receipt or green CI. Permission, schema, provider and concurrent-control errors are
not busy. A multi-PR invocation may have registered earlier items before a refusal;
inspect saved requests rather than replaying accepted effects blindly.

The finalizer preserves accepted completion and reports `finalized-partial` with the
remote-CI enrollment tail unresolved. After the holder releases, inspect current
controls/ownership and explicitly invoke its printed exact `task-finalize ...
--close-authorized [--pr-json ...]` recovery command. Do not unlink the lock, poll,
automatically retry or reaccept the lifecycle. Recovery preserves closure ID/time,
attribution, observations and completed native publications.

This is per-file atomic persistence, not a multi-file transaction, automatic recovery,
worker settlement or a merge grant. Existing native contention/error handling remains.
A matching runtime is required for all writers; old/noncooperating writers may still
cause a safe refusal and require compatible adoption before authorized recovery.
[Attributed completion](terminal-evidence.md#attributed-completion-t1229) owns the
existing recovery invocation, retained acceptance and named partial-tail semantics.
Source tests use disposable fixtures, never reconcile historical operator tasks or
prove adoption in the installed app.

## Deliberate indicator details (T1530)

T1552 restores widget-owned details without adjacent info buttons. Hover opens the
existing bounded nonmodal dialog after 1000 ms; leaving early cancels admission.
Keyboard focus opens immediately without moving focus or invoking an action.
Complete appropriate Copy text, charts, technical disclosure and applicable footer
actions remain available. Pointer/focus travel keeps details usable, with a 1200 ms
departure grace. Escape, Close and outside pointer cancel pending opening; restored
focus does not reopen dismissed details. Repair and Actions-link badge clicks retain
their original actions, never become help toggles. Native titles are suppressed;
full error facts remain accessible. Visibility, warning filtering, subscriptions
and repair/merge authority are unchanged.

## Preserved lifecycle and error semantics

- Missing workspace does nothing. Remote idle stops without subscribing. Active
  remote request-key changes restart only the remote lifetime; unrelated workspace
  object refreshes retain its existing key-based behavior.
- Listener registration precedes native scheduler start. Late registration is
  unlistened without starting. Disposal stops the respective native scheduler and
  ignores later snapshots/start failures; it does not cancel already-admitted work.
- Snapshot roots must match the lifetime. Original local/remote unavailable/error
  facts remain in their respective diagnostics; local success never clears Git or
  remote CI errors. Local-harness errors are not global connectivity evidence.
- Listener/start errors retain their exact messages/stages. Local history append
  failures remain best-effort and cannot replace the visible monitor error. This
  frontend boundary does not guarantee native disk persistence.
- Local failure visibility retains the 60-second delay, recoverable-warning
  suppression and immediate hiding on recovery. Local failed/unavailable tooltip
  technical details and Copy omit standalone `WARN:` records and numeric `warnings:`
  count lines, including leading whitespace/CRLF. Other lines retain their order;
  embedded warning markers and unknown formats stay visible. Warning-only snapshots
  show an honest no-non-warning-detail fallback, never a passing state. Compact
  summaries use the same presentation filter. Classification, raw records/history
  and capped repair-prompt evidence remain unfiltered; Copy is not a raw snapshot.
  Remote failure remains independent.
  Only explicit repair gestures navigate/open confirmation; snapshots never navigate.
- Remote toolbar attention is errors-only: retained adverse CI obligations show `☁ CI ! <count>`
  for distinct tasks with unresolved CI alarms, not failed requests. Full normalized task paths
  (separators and optional `/kanban.json` suffix) are identities; display labels and
  equal task IDs across epics/workspaces are not. Detail request totals must reconcile
  with the native failed aggregate before an exact task count is shown. Missing,
  malformed or inconsistent detail shows nonnumeric `☁ CI !` and explains that the
  task count is unavailable, without hiding known failures. Explicit listener/start/
  snapshot monitor errors also show `☁ CI !` with danger styling and the actual message
  in tooltip/accessibility details. Known task counts take label priority; `lastError`
  retains precedence over snapshot error. Unavailable request counts alone (including
  active/runner-merge-pending combinations) render no badge or warning. Native request
  counts/evidence remain unchanged; hidden observations do not imply success or waive gates.
- The error tooltip leads with tasks with unresolved CI alarms (or task-count-unavailable
  or monitoring-error explanation), then the exact selected error and explicitly labeled
  aggregate failed requests (retained adverse obligations, not necessarily current failing
  jobs). Only identifiable adverse task rows share the five-row
  allowance, prioritizing known executable failures, otherwise preserving first-seen
  order and combining normalized duplicate paths;
  multiplicity is labeled `(N failed requests)`. Overflow counts unique omitted failed
  tasks, while the headline uses the full array, never the clipped row count. Partial
  detail may retain useful rows but cannot promise an exact task total. Zero native
  failed requests never invents task failures from contradictory raw rows. Checked time
  and nonzero monitoring/merge/unavailable aggregates follow the failures; active means retained unresolved requests (including failures), not queued
  or running workflows. Routine task-row lists and Changed task files plumbing are
  omitted from this presentation, not from native evidence. Accessibility retains the
  same headline/error facts; displayed tooltip details and clipboard text are identical.

## Exact revocable unattended merge (T1230)

**T1602 retirement:** this heading remains a compatibility anchor, not an active
handoff recipe. Monitoring is fact-only. No new v1 grant, v2 handoff, background
executor or timeout fallback exists. Native/application observers have no executor
port; portable app capabilities exclude execution/handoff, direct helpers refuse,
and stale native submissions receive a retained refusal without helper effects.
Ordinary authorized checked foreground merge remains the sole delivery effect.

Keep the delivery session responsible through sufficient targeted local validation,
PR publication, bounded feature-CI observation, checked merge and provider-confirmed
delivery, then normal completion. Use [task-ci-wait](pivan-harness-cli.md#bounded-foreground-ci-observation)
(default 300 seconds / 30-second cadence, final bounded observation). A progressing
timeout permits another useful bounded invocation, not a task-wide attempt cap,
operator-action requirement or session-end mandate. Diagnose failed jobs, stalls,
provider/auth/network and unknown scope; never blindly wait indefinitely. Waiting
cannot merge, enroll delegation, grant authority or change lifecycle. Post-merge
main CI stays independently enrolled/asynchronous, not an ordinary close wait.

Foreground wait and merge use the same saved-setup/fresh-results evaluator:
reviewed selected-workspace epic repos.md saves exact repository/base CI yes/no and
trusted completion checks, refreshed only on operator request without recurring
configuration discovery. CI=yes observes fresh exact-head/current-attempt/source
results; repository CI owns applicability/N/A, not an installed classifier or
workflow fingerprint. Explicit CI=no is hosted N/A, not tests passed or local
validation certified. Missing/unknown/contradictory setup, live contradictions,
failed guardrails and actual provider/review/protection refusals remain gates.
Required running jobs are inspected before workflow aggregate completion; terminal
failure is not hidden by pending siblings. Skipped/neutral required results are not
green. Exact head/base and committed clean primary/main catalog content are rebound
around observation; changes require revalidation. Later detail errors
retain already-known failure/job/run/attempt evidence with a separate incomplete
observation reason. Old-head green never transfers; foreground merge freshly
rechecks all scope and ordinary provider/review/protection gates.

### Minimal participant and persisted-record compatibility

| Input                                                                    | Retired runtime behavior                                                                                               |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| Absent, implicit/ungranted, revoked, or granted without execution marker | No unattended effect or adoption; preserve facts/history; foreground delivery owns an unmerged PR                      |
| v1/v2 executing/marked, unknown transport outcome                        | Never replay; provider observation only; no claim of revocation/rollback                                               |
| Provider-confirmed merged                                                | Preserve genuine effect/history and idempotently enroll base CI                                                        |
| Malformed/unsupported record                                             | Preserve bytes and report limitation; no implicit authority                                                            |
| Old app/helper still running                                             | Its previous capability remains real until coordinated adoption; source delivery cannot undo an already-issued request |

Strict Python/TypeScript/Rust v1/v2 readers and opaque history remain compatible,
without startup/render migration. `task-merge inspect` and genuinely authorized
legacy `revoke` retain exact generation/head/native-origin/CAS controls; grant and
handoff refuse unconditionally. Revocation cannot roll back an external request.
Unknown/acknowledged native outcomes are never rewritten/replayed as fresh work.
Feature/base enrollment, failure history, repair/notification routing and concurrent
close/observation persistence remain independent. Done is an attributed judgment,
not a CI/worker/merge certificate; ordinary agent close still requires all agreed
delivery merged unless the operator explicitly accepts this unfinished delivery.

Ship app/runtime/readers/guidance together. Source/dev/package proof is not installed
adoption and grants no live inventory/drain/revoke/install/restart or historical
rewrite. Rolling back to an old executor can revive queued effects: coordinate
adoption and inspect/revoke under separate genuine authority before rollback, or
prefer compatible forward repair. Preserve actual limitations and delivery owner.

## Outcome-based historical alarm retirement (T1465)

`alarm_outcome_passed` at the existing Python observer is the shared alarm decision
for ordinary observation, stranded merged-feature reconciliation, retained readers
and equivalent registration. A later actual completed-success outcome for enrolled
CI retires older failed/cancelled alarms even when jobs are renamed, removed, split,
skipped or recomposed and workflow contents change. Historical required-check names,
job-by-job replacement, classifier mapping and unchanged input trees are **not**
recovery prerequisites. This supersedes the stricter alarm conditions described in
T1192–T1460 below; their per-check algorithms remain historical/coverage context,
not an additional alarm gate. Pending replacement is still pending, never success.

Repository/workflow identity, branch/PR correlation, exact or compare-confirmed
revision inclusion and provider creation order remain required. A merged-main success
must bind the original PR/base/merge and old-to-final feature head, not assume feature
ancestry across squash merge. Same-run reruns require strictly ordered provider-bound
attempts and complete attempt job evidence; explicit PR outcomes bind same-repository
`head_repository`. Unrelated nightly/main green, unavailable/ambiguous evidence and
an earlier success before a later applicable adverse result cannot retire an alarm.
A settled pinned delivery still does not subscribe to independent later main regressions.
Current successful job facts must be complete and noncontradictory; startup zero-job
identity and completeness safeguards remain, without old job enumeration requirements.

T1608 uses the same provider-bound empty-adverse proof for cancellation and startup
failure. Exact run/repository/head/branch, canonical workflow ID/path/name, current
single attempt and complete attempt-scoped zero jobs establish cancelled-before-jobs;
recognized workflow/classifier bytes are not part of that alarm proof. Missing path
binding, unavailable/truncated jobs and ambiguous legacy retries still refuse. The
independent per-job coverage owner retains its supported-input/applicability gates.
A cancellation followed by a newer pending run remains pending; a genuine executable
failure is not hidden by pending replacement. Only qualified later success settles it.

The synthetic `superseded_main_ci.py` oracle reconstructs cancellation → executable
failure → renamed/conditionally skipped success, including overlapping cancellation
update and replacement creation times. Public fresh-process restart, equivalent
registration, native snapshots and status/repair readers retain unrelated alarms and
errors. Existing cohort replay supplements its unchanged frozen capture with explicitly
reconstructed canonical-workflow/attempt-jobs envelopes. Neither fixture proves live
incident repair, installed adoption or green current main; read-only execution found
T1601 already independently settled and current source already recognized its inputs.

An adverse receipt captured while its workflow is still running may be bound to a
provider attempt by unique job URLs and names, provided every retained completed
job agrees with its complete attempt-scoped provider result and at least one is
actually adverse. Unfinished job statuses are snapshots, not terminal proof;
missing, duplicate, contradictory or ambiguous identity retains the alarm. The
same bounded binding applies to explicit and nullable attempts, including distinct
newer runs. A later success still needs independent identity, order and applicability.
Transferred-repository history with unbound attempt evidence remains unresolved;
old frozen cohort expectations do not justify aliasing repositories or rewriting
receipts. T1580's original codexa-bh/pivan case has no repository transfer: its
captured partial receipt and complete provider attempts are replayed separately.

Raw original conclusions, jobs, run IDs/attempts and immutable request IDs remain.
Only effective enrollment retires and actual newer success receipts gain legitimate
attribution; no passing jobs, dismissal flag or history reset is synthesized. Native
snapshots and widgets project these effective counts while unrelated failures and
monitor errors remain visible. Alarm settlement certifies no historical job/content
coverage and supplies no current-check, hosted-evidence, protected merge, lifecycle,
Start/repair, Stop/Pause, HITL, release or cleanup authority. The independent
worktree coverage reader explicitly retains its pre-existing per-job proof via
`require_job_coverage=True`; an alarm receipt alone cannot waive that boundary.

`outcome_ci.py` replays the exact saved E0011/T0010 ID and raw receipts with explicitly
reconstructed provider DTOs, independently feature-only and main-only, retaining an
unrelated failure. Public fresh-process restart/equivalent registration and native
snapshot regressions converge. It is not a fresh provider capture, a claim about the
PR merge-ref checkout, or installed incident recovery. Compatible separately authorized
release/install and later ordinary live observation are needed for adoption; no live
incident mutation, obsolete job rerun or operator-app restart is authorized.

## Proven pending replacement (T1164)

The source harness observer treats an older **cancelled** workflow run as effectively
pending only after observing a distinct newer queued/running run on the same
repository/workflow/branch and deterministic registered revision/check contract.
Provider creation order, exact SHA or compare-confirmed inclusion, and no observed
required-check failure are necessary; a late cancellation update is not ordering
proof. Cancelled history is retained and the replacement remains enrolled, not green.
A pending feature contract with attributed cancellation history survives base
registration until its coverage actually succeeds.

Schema1 has no persisted provider creation/attempt-order receipt. Provider-order
interpretation belongs to the independent observer/merge operation, not the terminal
inspector. Completion performs no provider query and does not suppress cancelled history
or rewrite a stale cancellation-only PR rollup.
Unavailable/evicted order evidence, unrelated identities, non-cancellation failures,
or missing check attribution cannot establish successful replacement. Default
registered async ownership below is distinct from green effective coverage. Pending
same-run retries remain conservative; successful reruns use the bounded attempt
proof below, never the same-run ID or an expected retry alone. Explicit hosted-CI requirements still
wait for real provider completion at the relevant action. Attributed task completion
leaves pending hygiene with the native monitor and does not clear Stop/Pause or
rewrite scheduler outcomes. No polling or notification-driven task recovery/resume.

Source delivery does not update installed tooling or repair historical live tasks.

## Registered asynchronous failure lifecycle (T1192)

Foreground lifecycle, worker outcome, engineering judgment and hosted CI are independent facts. Explicit Start/Resume can request analysis or repair despite adverse observations; no CI event or notification supplies that request. Continuation preserves prior scheduler facts in existing historical execution evidence, current controls and provider history instead of resetting them to green. T1229 replaces the former
local-sufficient certificate with attributed operator/authorized-session completion.
The finalizer preserves the current scheduler and existing history, including failed
outcomes; it neither synthesizes success nor classifies CI-only exemptions. Tests,
open PRs and failed/pending monitoring remain independently reported obligations.

The session owns appropriate validation. Only explicit operator acceptance permits
agent completion with this particular unfinished delivery; otherwise all agreed
delivery PRs must be confirmed merged and remaining work complete. Runtime attributed
completion is unchanged, not agent self-exception authority. Record the genuine
exception/source and obligations; post-merge main monitoring remains asynchronous. Completion does not clear Stop/Pause, questions or action authority, and no
native notification/observer grants repair, reopen or resume consent. Checked merge,
explicit hosted replacement coverage and protection/review controls remain separate.
Record reliance on hosted coverage with the existing hosted-ci action controls, never
a new green flag. The terminal inspector is structural only and does not adjudicate
CI provenance as lifecycle admission.

Base registration retains failed feature enrollment. Observed successful coverage
may relate the matching merged feature contract using existing requestIds, preserving
both raw failure and success receipts in append order. Replacement of an actual
failure requires distinct provider runs with creation order, or the exact ordered
attempt proof below, matching repository/workflow/branch, exact or compare-confirmed
inclusion and the later completed-success outcome (T1465), not historical job equality.
Missing/evicted order, same-run attempt ambiguity, pending/cancelled/unavailable or
mismatched evidence never becomes success. A later failure cannot borrow an earlier
success receipt. Base success must bind the matching delivered PR/revision, not unrelated main history. No new schema, timer, merge bypass or repair consent.

Canonical Done, restart and source worktree cleanup retain activeRequests/runHistory
in task state. Native observation continues scanning Done tasks and reports real red
counts independently of scheduler success; exact-history notification admission is
unchanged. Source delivery does not patch installed tooling or live historical tasks.
Compatible installation is separately authorized.

## Superseded CI evidence parity (T1225)

Observer and terminal consumers share ordered successful-replacement receipt
coverage. Raw failed/cancelled receipts remain unchanged; only provider-proven
coverage removes effective alarms. Before attributing base success to a retained
merged feature failure, the observer verifies the exact PR/workflow/revision
contract and re-reads bounded provider run lists to establish distinct newer
creation order. T1465 removes historical job equality from alarm recovery; evicted
order, conflicting identities and incomplete current evidence leave it enrolled. Cleared requests do not discard successful attribution.

Terminal verification uses the same replacement facts for stale failed **and**
pending provider rollups. Without caller PR JSON, terminal-ready legacy tasks
with recorded CI alarms and matching success history acquire each relevant PR
DTO once (30-second timeout). Structured tasks acquire only declared required
PR scopes when local declarations are sufficient, retaining strict current-head
binding. Routine active-task scans do not query every task; unavailable or
malformed provider identity reports an actionable refusal, never synthetic
success or polling. The scoped lock validator calls this same verifier rather
than maintaining another close policy. Saved `recorded CI` placeholders cannot
erase current provider identity or outrank proven replacement receipts.

Independent local/smoke/guardrail, hosted/HITL, review/protection and Stop/Pause
gates remain. Native snapshots and the remote widget project effective counts,
not lifecycle authority. Matching source delivery does not update installed
consumers or authorize live historical-task recovery.

## Incremental obligation resolution (T1238)

This is independent historical per-job coverage, not current merge/wait admission.
The [provider-required result observer](pivan-harness-cli.md#foreground-pr-merge-and-primary-sync)
does not import this classifier/input registry; repository CI owns current applicability.
Do not remove these retained-history algorithms when changing the merge contract.

T1465 separates outcome-based alarm retirement from the retained per-check
coverage algorithm described in this section. Base resolution, merged-feature
attribution and retained alarm readers now share the outcome rule above.
Attributed task completion remains independent; terminal inspection does not certify
CI coverage. A previously failed/timed-out job requires an actual completed-success replacement,
including jobs observed before required-check enumeration. Cancelled conditional jobs
have the narrowly proved original/replacement applicability exception below. Full provider job facts
remain raw: inherited coverage never adds fictional checks to the replacement run,
and a skipped job remains skipped. Native/widget counts project only effective
active obligations; they grant no lifecycle or worker authority.

Missing unaffected names can inherit a prior actual pass only after complete
provider input trees prove relevant source/config/dependency inputs unchanged.
Conditional Scaffold/Harness/release-fragment skips additionally require supported
applicability proof. The packaged classifier is a byte-identical copy of the
canonical `scripts/ci_path_classifier.py`, guarded by parity tests, not a separate
policy. Reviewed workflow/classifier Git blob identities bind the exact job mapping;
unknown mappings/versions, truncated/malformed trees, changed shared inputs,
unavailable order or missing actual failing-job replacement refuse conservatively.
Trees also compare inputs across squash merges, but never prove inclusion: original
PR head and merge revision, applicable base inclusion and distinct provider creation
order are verified separately. Exact query argv share a bounded 128-entry cache
within one workspace sweep (T1299); results are deep-copied and query errors are
reused only within that invocation. Standalone decisions still read fresh evidence.
Final merge admission and post-effect reconciliation bypass evidence reuse; checked
merges invalidate cached pre-merge DTOs. There is no new polling or merge authority.

T1307 additionally reuses completed push-run job details across fresh workspace
observer processes. Every sweep reads candidate manifests again. Reuse requires
complete repository/workflow/run/head/branch identity, attempt, terminal conclusion,
provider creation/update timestamps and required-check projection, plus a freshly
read provider account ID and host. Detail reads pin the manifest's attempt. Same-ID
reruns, changed versions/contracts, pending runs and incomplete/unavailable identity
miss conservatively; failures remain raw and new repair candidates are discovered.
Only normalized terminal job facts are stored, never credentials, provider errors,
mutable PR admission or task proof. Immutable-input queries remain sweep-local.

The optional observer-owned `tmp/.remote-ci-observer/details.json` is a disposable
version-1 atomic snapshot, bounded to 128 entries, 2 MiB and one hour. One locked
fixed pending slot (also at most 2 MiB) bounds interrupted-write residue; concurrent
writers safely miss and the next admitted write replaces that residue. Workspace
roots isolate stores, account/host isolate keys, clock rollback misses, and corrupt,
unsupported, evicted or concurrently lost entries cause fresh reads. Directory-fd
NOFOLLOW IO prevents symlink redirection. Removing this cache changes cost, not
history or decisions; it is neither tracked task truth nor an authority receipt.
Idle observation creates no cache or task lock and does not refresh cache files.

Provider reads retain a 30-second maximum, clipped to the remaining 45-second task
quantum and 150-second sweep provider budget; the native 180-second hard process
ceiling is unchanged. This leaves transport/persistence margin instead of allowing
serial individually bounded calls to overrun unnoticed. Budget exhaustion does not
retry: completed local evidence persists, deferred requests and original failures
remain intact, and item diagnostics report the unavailable observation. Failed and
unavailable counts may overlap for a retained failed request deferred this sweep.
A disposable cursor rotates the next normal sweep toward the deferred tail. Loss of
the cursor is safe but may delay fairness; very slow freshness reads can still be
unavailable. These bounds are controlled-fixture evidence, not production latency
or installed-adoption guarantees.

Registration compares semantic task/repository/workflow/kind/ref/revision/PR
contracts while preserving immutable ID inputs and adverse observations. Base check
inventories and provider-bound workflow detail use [compatible enrichment](#equivalent-post-merge-enrollment-t1609).
Optional display labels do not create a second active contract. Retired enrollment reconstructs the original digest from the supplied
contract and retained identity facts, then requires sufficient positive success
coverage. Missing/evicted or contradictory proof conservatively enrolls rather than
inventing success. Materially changed contracts enroll independently. Already-passed
pinned release obligations do not subscribe to unrelated later main failures.
Normal observation can retire proven legacy duplicates while retaining each original
ID's raw adverse history and unrelated metadata. Concurrent-write and no-op guards
apply to registration as well as observation.

Explicit hosted/current-head execution requirements, local/smoke/guardrail failures,
open PRs, protection/review/HITL, Stop/Pause and finalizer authority remain independent.
Source delivery requires a separately authorized compatible release/install before
installed monitoring adopts this behavior. It neither rewrites live incident tasks
nor launches repair/recovery sessions.

### Successful same-run reruns (T1373)

A completed successful rerun can settle the earlier failure of the same provider
run only with exact repository/workflow/run/head/branch identity and strictly
increasing positive provider attempts. `remote_ci_attempts.py` owns bounded
attempt metadata and complete attempt-scoped job reads; the shared per-check
owner still requires actual successful replacement of every failed/timed-out
executable job, even with sparse initial enrollment. Provider creation timestamps
remain the distinct-run rule; equal IDs or a green summary never prove retry order.

Nullable legacy history stays unchanged. Complete job URL/status/conclusion facts
must identify exactly one of the last four provider attempts; missing, ambiguous
or older evicted proof retains the failure with a diagnostic. Pagination is capped
at ten 100-job pages within existing query/time budgets. Duplicate IDs, mismatched
attempt/head/branch/workflow jobs and incomplete counts refuse. Rerun details use
a separate cache-key namespace so old CLI-only details cannot serve as complete
attempt proof. Metadata is rebound on each fresh observation.

Failed-jobs-only reruns may inherit actual earlier passes with existing unchanged
input/order safeguards. A complete earlier executable matrix topology establishes
obligations, not synthetic passing jobs; every job still needs its own effective
proof. Conditional skips remain raw skips, tied to the selected attempt and the
reviewed workflow/classifier inputs. Unsupported versions or missing actual failed
job replacements remain unresolved. New history uses the existing nullable v1
`attempt` field with real positive values, and dedupe distinguishes attempts.
Retained readers and equivalent registration rebind same-run receipts to provider
evidence; later adverse attempts cannot borrow older success. Public/native/widget
projection and restart no-ops preserve original IDs, raw history and controls.

The sanitized `successful_reruns.json.gz` replay covers the exact three T1368/T1372
contracts, real provider attempts/jobs/input trees and older-head inclusion. Its
optional smoke includes the unrelated frozen pending request and a separately
labeled synthetic failure sentinel; settling targets does not mean global active=0.
Source delivery does not clear live incidents or install the fix. Compatible
release/install and subsequent ordinary live observation remain separate authority;
no provider rerun, task launch, lifecycle, merge or cleanup consent is added.

### Complementary incremental repair witnesses (T1297)

An actual intermediate successful job may satisfy its own earlier failure without
requiring every domain to run in the final incremental workflow. The shared observer
and retained-history/registration reader select an eligible witness using exact
supported provider identity, distinct creation order, single-attempt evidence,
complete job counts/matrix topology, revision inclusion and unchanged relevant inputs.
A later applicable failure of that job invalidates its earlier pass. Other failed
jobs in the source run remain raw failures; aggregate status does not rewrite jobs.
Only used successful-run receipts are appended under the existing immutable request
ID and v1 coverage representation; no new persisted proof schema or authority exists.

Existing unaffected inheritance and proved cancellation applicability avoid redundant
provider work. Unknown/truncated inputs, changed shared configuration/dependencies,
missing jobs or attempt ambiguity remain concrete refusals, never skipped-as-pass.
[Four-base-request provenance and oracle](../tools/pivan-harness/tests/fixtures/incremental-repair-cohort.md)
therefore retains all four frozen incidents: earlier passes precede changed shared
inputs, and the latest omitted-domain passing-job source is attempt 2. A separate
eligible synthetic regression proves composition without mocking those incidents
green. Public/native counts, raw histories, controls and restart/registration no-ops
remain independent of lifecycle/merge/start authority. Source delivery grants no live
incident edits or installed adoption; compatible release/install is separate.

### Canonical coverage reader compatibility (T1275)

Schema-v1 history may include an optional typed `coverage` witness: version 1,
nonempty `requiredSha`, timezone-aware calendar `createdAt`, string-array
`requiredChecks`, and optional exact `merge` binding (`featureRequestId`,
`featureSha`, `featureBranch`, `mergeSha`, canonical GitHub `prUrl`). Native and
frontend readers preserve this value through serialization and ordinary metadata
updates, including adjacent merge delegation/error and raw adverse history.
Omitted witnesses remain omitted; null, malformed and unknown fields still produce
strict diagnostics. Request SHA need not equal the provider history SHA.

Acceptance is representation only, not coverage proof, merge consent or CI success.
Valid witnesses no longer trigger false metadata warnings or discard stored timing;
real saved warnings remain visible. Velocity still uses only the persisted start
and ordinary Done completion, with unchanged exclusions and five-ticket bucket
median floor. No historical writes or render-time timing recovery occur. Source
merge needs a separately authorized compatible release/install for app adoption.

## Stranded feature reconciliation (T1245)

Normal observation also evaluates retained successful base receipts when only an
old merged-feature contract remains active. No base re-enrollment, task execution,
finalization or provider rerun is necessary. The observer rechecks task/repository/
workflow identity, the original merged PR/base bridge, old-to-final head inclusion,
merge-to-success inclusion, distinct provider creation order and actual job/input
coverage. A separate repair PR can cover the original merge; its number and retired
check enrollment need not equal the original feature's contract. Tree equality
proves only check applicability, never revision inclusion.

Successful attribution adds the original immutable feature ID to the retained raw
success receipt after its original failures; neither failures nor skipped/missing
jobs become fictional passes. Unresolved original-revision/feature failures, missing
or same-run ambiguous attempts, unknown job mappings and incomplete input/job evidence
keep the obligation active. A proved complete pinned delivery does not inherit a later
independent descendant-main regression; see the real-data reconciliation below. The current observation explains the bounded refusal
with a `stranded CI` diagnostic. Provider queries share the existing operation-local
cache, timeout and bounded lists; concurrent writes refuse and settled observation/
equivalent registration are no-ops. Merge admission still uses fresh uncached reads.

Adoption requires a separately authorized compatible release/install. Source merge
does not settle the operator's installed incidents, rewrite historical tasks or
authorize app restart. After adoption, verify read-only that ordinary observation
reduces the three positive active counts, preserves original failure/cancellation
and actual successful jobs, and leaves negative obligations with concrete reasons.
Do not force a provider rerun, edit live metadata, start a worker or clear gates to
obtain that result. Native snapshots and read-only consumers project the existing
attributed receipts without a new schema or lifecycle authority.

## Captured real-data proof reconciliation (T1255)

The same observer evaluates both retained and ordinarily discovered provider successes
in actual creation order. It can settle a pinned obligation at its first complete
successful coverage, before an independent later descendant-main regression. All
original-revision and applicable feature failures remain binding, as do incomplete
pending runs with actual failed jobs. Earlier success never replaces a later failure
in the same obligation. Raw adverse receipts remain intact; unchanged observations,
restart and equivalent registration do not resurrect satisfied IDs.

A historical witness missing from the bounded 20-run list permits one operation-cached
exact run lookup. Repository, workflow, branch, revision, URL, conclusion, event and
single-attempt identity must agree with the retained receipt. Contradictions, retries
whose original attempt cannot be proved and unavailable witnesses refuse. This is not
archival search or a new persisted proof protocol.

The supported workflow has two conditional matrix job slots. A skipped `matrix.name`
label is not an executable required check or a green exemption. Complete named child
groups, the distinct raw placeholder count, reviewed workflow/classifier blob bindings
and complete actual push-parent input trees prove applicability. Unknown/duplicate
slot topology, partial or skipped children, ambiguous inputs and failed-slot replacement
without actual successful children refuse. Omitted previously successful children still
need unchanged relevant inputs. Conditional Scaffold/Harness/fragments may also prove
current main-push N/A; a previously failed job still needs actual replacement.
Cancelled conditional obligations now use the original/replacement proof below.

[Captured incident provenance and oracle](../tools/pivan-harness/tests/fixtures/remote-ci-incidents.md)
records the five actual contracts, baseline refusals and original source replay:
four retired; T1239 remained active under the then-stricter cancellation rule.
That original replay projected active=1, failed=1, resolved=4 and retained raw
histories/unrelated controls. T1265's explicitly authorized applicability rule below
now settles that cancellation too using the unchanged provider bytes; current
public/native replay projects active=0, failed=0, resolved=5 and converges across
restart/registration. No universal mocked inclusion/input success supplies the
oracle, and no installed-runtime claim is made. Compatible release/install and any live observation remain separately
authorized; source delivery grants no worker, merge, lifecycle or deployment effect.

## Current-cohort cancellation applicability (T1265)

The existing effective-check owner distinguishes actual failed/timed-out jobs from
cancelled conditional obligations. Actual failures still need actual successful
replacement, including failures on included descendant feature revisions and jobs
observed before sparse enrollment. No raw conclusion or job array is rewritten.

A cancellation may be N/A only when both original and replacement applicability
are positively proved. Exact push/repository/workflow/revision/branch/single-attempt
identity and complete supported workflow/classifier trees bind the evidence. For
feature runs, actual successful Classify plus the supported condition's actual
skipped output proves branch-delta applicability; a guessed feature push parent
or replacement-only skip cannot prove the original obligation. Original cancelled
feature checks require a same-revision classified skip witness. Main retains
complete push-parent input classification. Cancelled matrix slots still require
actual complete successful child coverage; actual failures never borrow N/A.

A cancellation before job creation is usable only with exact supported run identity
and a complete provider jobs response proving zero jobs. Actual failures use only
the separately bounded startup-repair exception below; missing/truncated inputs,
unknown versions and ambiguous attempts remain refusals.
Retained consumers share the original applicability witnesses; restart/equivalent
registration preserve pinned-delivery chronology with exact provider creation-order
proof rather than resurrecting an obligation from an independent later main failure.
Raw adverse history and unrelated controls remain unchanged.

[Current cohort provenance and per-request oracle](../tools/pivan-harness/tests/fixtures/current-ci-cohort.md)
freezes exactly T1239's original feature request, both T1249 contracts and T1251's
base request. Public/native/source-bound dev replay asserts each ID, target totals
active=0/failed=0/resolved=4 and no-op restart/equivalent registration. The later
T1239 intake enrollment is an unenrolled sentinel, not a fifth target or live-clearance
claim. The older T1255 fixture bytes remain unchanged; its formerly retained T1239
now also settles under this explicitly authorized applicability rule.

Source delivery is not installed adoption. Compatible release/install and live
verification remain separately authorized; no incident metadata edits, provider
mutations, worker starts or lifecycle/merge authority follow from this proof.

## Recovered-CI alarm diagnostics (T1460)

Exact attempt association also accepts `pull_request` runs whose provider
`head_repository.full_name` equals the enrolled repository. Repository/run/workflow/
head/branch/attempt and complete attempt-scoped raw jobs still have to match.
Forks, `pull_request_target`, unknown events and missing head-repository binding
refuse; the push-only startup/applicability proofs are unchanged. This corrects
association of cancelled same-repository PR runs, not workflow equivalence.
T1465 intentionally supersedes the renamed-job refusal: a later applicable success
of enrolled CI retires the old heavy-job alarm without claiming that job ran/passed.
A separate unrelated macOS nightly alone cannot provide that enrolled outcome.
Identity, inclusion, chronology and attempt proof still bind.

The observer adds observation-only `items[].requestDiagnostics` entries for each
failed-state active request: immutable `requestId`, `category` (`executable-failure`,
`historical-cancellation`, or `unknown`), optional bounded `reason` and exact `runUrl`.
No persisted schema/history migration or new totals are introduced. Native retains
these entries in snapshot `raw`; old readers and aggregates keep their semantics.
A positively observed adverse executable job leads over cancellation history. Only
complete cancellation-only receipts get the historical category; missing/incomplete
proof remains unknown. Classification is not coverage, freshness certification,
repair consent or alarm dismissal.

The widget calls these unresolved CI alarms rather than implying current red jobs.
Rows distinguish executable failures, historical cancellation/reconciliation unresolved
and unclassified proof; executable failures lead within the existing five-task budget.
Exact normalized task counts still require aggregate reconciliation. Missing, malformed,
duplicate or incomplete diagnostic detail cannot claim exact category counts; known
executable failure detail remains visible. Unavailable counts may overlap alarms.
Tooltip, Copy and ARIA share the same bounded context; unavailable-only visibility,
monitor-error precedence and independent local Check behavior are unchanged.
Source delivery does not mutate the live incident or install/restart the operator app.

## Workflow-startup repair (T1378)

A completed failure before jobs exist may be replaced by a distinct later successful
push run. `remote_ci_attempts.py` binds current single-attempt metadata to the exact
repository/run/head/branch/path and enrolled workflow ID, when present. The canonical
workflow endpoint must bind its ID/path/name. GitHub's path-as-name startup fallback
is accepted only for a completed failure with that binding and complete zero jobs;
other nonempty name mismatches still refuse. Empty legacy receipts cannot identify
an earlier retry, so current attempts other than one are deliberately unsupported.

The shared effective-check owner rebinds both runs and complete attempt-scoped job
responses. Replacement requires actual nonempty completed-success jobs, all enrolled
requirements, distinct provider creation order and the existing revision inclusion
proof. No skipped/inherited exemption or generic conditional-workflow interpretation
is added. Previously observed executable failures remain obligations even if a later
provider detail response is empty. Missing counts, truncated/duplicate/mixed jobs,
unknown identity, unsupported attempts and unavailable proof retain the failure with
a bounded reason. Existing cache/query/time/CAS limits and same-run retry rules remain.

Active observation, retained readers and equivalent registration share this proof.
The original immutable ID receives real success attribution; raw adverse receipts,
historical PR states and unrelated failure/unavailable controls are not rewritten.
The sanitized `workflow_startup.json` capture and public/native restart replay cover
the earliest repair, identity/coverage refusals and independent sentinels. Source
merge does not clear a live incident or update the installed app: compatible release/
install and ordinary live observation remain separately authorized.

## Explicit Remote CI Repair (T1250)

T1545 replaces the forward unowned-session exception with deterministic **ordinary
owning tasks**. Task Details offers **Repair failed run** only for a failed request,
not an unavailable snapshot. T1623 removes the job picker: one task covers all verified
failure/timed-out/action-required jobs in the exact current run attempt. Compact
whole-run disclosure retains duplicate-label IDs and aggregate failures without
using one aggregate as a substitute for upstream evidence. Native/helper inspection freshly binds the original
canonical task, catalog clone/provider repository, workflow/head/branch, current
positive run attempt and complete provider job evidence. Duplicate labels show job
IDs; stale, recovered, unavailable, ambiguous and unrepresentable startup failures
refuse before allocation. External evidence remains bounded literal data.

Choose **Create repair task only** or **Create and start repair task** explicitly.
The narrow [typed app operations](app-operations.md#deterministic-owning-remote-ci-repair-t1545)
expand a maintained complete plan/checklist/tech-spec/trace and ordinary schema-v1
configuration through canonical reservation/publication and normal validators.
Diagnosis stays unknown; no LLM planning session, guessed cause or passing result is
required. Creation alone leaves Not started with no worker/source allocation.

A Git-private logical request binds workspace/original directory identity,
repository, run and attempt with an explicit `run-v1` scope discriminator. A bounded
single snapshot freezes the complete failure inventory in job-ID order and freshly
revalidates it before allocation; changed/partial/oversized evidence refuses rather
than creating a partial task. Concurrent clicks/restart/partial publication preserve
one allocation and canonical publication/attempt identity. Historical job-scoped
keys/records retain exact scope and reconciliation; an overlapping legacy owner
refuses new run allocation with its retained request/task identity, never migration,
adoption or expanded Start consent.
Unknown/pending is not published or started; reconciliation observes the same
identity, never blindly reserves or pushes again. A create-only result points to
its ordinary Kanban Start; duplicate formation never silently adds Start consent.

Create-and-start uses the existing Kanban dispatcher, not ordinary Pi launch or
counterfeit guided/message provenance. The native startup envelope carries one
repair publication key backed by native live-only gesture memory, never restored
from retained files. Under existing native worker/start exclusion it consumes that
intent once and rechecks
the published directory binding/readiness, current original/repair Stop/Pause and
exact scheduler/RPC/session linkage, then fsyncs one commitment before normal spawn.
Only the existing positive prompt acknowledgment promotes In progress. Lost replies,
rejected/cancelled/uncertain Start and capability skew retain the published task and
exact session/request; there is no fallback or restart replay. Inspect its ordinary
Kanban/session and use Resume for an existing worker. Commitment is not confirmation.

The repair owns explicit source setup, categorized scratch, repository/PR/CI and
normal attributed completion. Its own closure controls retention; the original task
is provenance only, even when Done/overdue. Preserve its lifecycle, controls and
failed history; independent app observations may still refresh diagnostic facts.
Old nonexclusive resources are never upgraded by reuse or attached to the original
or improvement task. No historical adoption/migration, live disposal, installed
patch/update/restart, workflow rerun/cancellation or manual deploy/release is granted.

The active generated checklist/technical packet (T1562/T1623) treats restoring the whole
failed CI run attempt as urgent shared-blocker work to unblock dependent work, without new scheduler
priority or emergency permissions. Diagnosis correlates all failures and records a
repair or causal disposition for each originally failed job, including dependency
and aggregate failures. One isolated job passing does not prove run-wide repair;
replacement-success claims need actual verified coverage. Validation remains focused-first, smallest-sufficient
and gate-aware, including emergencies (T1535): diagnose/reproduce safely, make the
smallest necessary repair, then failing test/regression/cheap guards. Localized nonvisual/
test-only corrections with unchanged production behavior may finish on sufficient focused
final evidence and justified screenshot/app-smoke N/A, not routine full local CI, app
assembly or separate smoke/capture ceremony merely because this is an ordinary task.
Production/UI/native/build/config/resource changes still need affected integration,
platform/build/smoke evidence. Record a brief concrete escalation rationale in existing
trace/PR evidence; no new report or full-profile claim follows from focused success.
After current-base synchronization review
whole-branch/incoming/local/environment impact and retain only source-qualified
unchanged evidence. Explain expensive escalation by affected invariant or concrete
full-profile/local-only/platform/build/artifact/smoke policy, not a classifier/main
advance alone; urgency waives none. Use feature worktree/normal PR/checked delivery,
never the retired direct-main exception. Hosted replacement coverage must actually
pass; pending/red/unknown/skipped/unavailable is not green, and no Pi polling loop
manufactures it. Current gates, protections, native controls, credentials and scope
restrictions remain independent; Done/notifications grant no follow-on authority.

Matching app/helper/UI/template delivery is required. Existing sessions, receipts,
original tasks and installed apps are not converted by source delivery. The retained
compiled diagnostic asset now refuses implementation without an owning task; its
legacy ID/builder remains readable but is no longer a launch route. Already-running
historical sessions keep their saved contract; source delivery rewrites no history.

## Remote failure notifications (T1041)

After the existing native remote snapshot is published, `ci_notifications` observes
it on a separate blocking worker. It adds no timer, coverage classification or
merge/repair authority; overlapping observers coalesce through an app-owned lock.
Only current task-linked failed requests with exact scheduler history provenance
qualify. GitHub run detail must confirm repository, head, supplied workflow identity,
terminal failure and positive `run_attempt`; unavailable/unknown evidence defers.
Already-unresolved failures qualify on their first observation after enablement.

Delivery requires [exact-history operator readiness](session-interaction.md#remote-ci-notification-readiness-t1041).
Done is not consent. Busy/retrying/compacting/question-waiting sessions stay queued;
changed ownership/history, workspace disposal and recovered CI are rechecked before
send. A closed recipient resumes only its verified existing history through native
resource admission, without task Start/Resume prompts, lifecycle writes, creation or
successor channels. Missing/foreign/ambiguous history never creates a replacement.
The bounded prompt identifies task/repository/workflow/check labels and run-attempt
URL, labels external data, and expressly forbids investigation, repair, approval,
merge, rerun, task reopening or any action beyond acknowledgment.

`remote-ci-notifications/ledger.json` under app support stores versioned readiness,
queues, claims, receipts and history-resume reservations. File locking plus atomic
file/directory synchronization serialize observers. Canonical workspace/task/repo/
run/attempt keys coalesce registrations; a distinct rerun attempt is distinct.
A claim precedes resume/send. Only the matching successful RPC response marks
acceptance (not model settlement or stdin write). Claimed/uncertain and rejected
attempts are not blindly replayed after restart; uncertainty may intentionally lose
a notification rather than duplicate a model turn. Do not delete/edit the ledger to
force retry. Corruption/capacity exhaustion fail closed without evicting receipts.
Pre-send background failures clean up their owned idle process; accepted sessions
remain available for ordinary inspection/close. A still-live attested owner PID or
an uncertain resume reservation prevents another app process from duplicating it.

App composition registers background session/history facts without changing tab,
selection, cockpit visibility or focus. It gives no automatic-repair context or
operator-input approval provenance. Native notification settlement cannot release
task-start/successor authority. Ordinary manual repair and Resume remain separate.

Evidence: domain eligibility/prompt tests; actual-disk lock/restart/corruption tests;
connected native tests using the raw Pi driver for closed Done/live/busy/changed
owner/recovery/new-attempt/missing-history/disposal/rejection/disconnect paths;
`remoteCiNotifications.test.ts` for readiness transport and real Redux registration.
The driver replaces Pi/model and GitHub, so it is not provider or release proof.

## Behavioral evidence and protected expectations

Baseline: `509504bcbbf43018b5a8bcee19716a88e71cd934`. Nine existing suites passed
62 tests before extraction. `monitoringStory.test.tsx` was added and passed on the
unchanged implementation before source movement. Its initial fixture assumptions
were corrected to existing behavior (cloud CI label and the existing `git` substring
classification of a github.com DNS message), not by changing production code.

| Evidence                              | Real collaborators                                                                                             | External replacement / limit                                                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monitoringStory.test.tsx`            | Both hooks/lifecycles, request-key policy, classification, production reducers/selectors, all three indicators | Native service endpoints and clock; unavailable → recovery → workspace switch/dispose protects distinct status and unchanged tabs/selection/live session. Not real scheduler or JSONL proof. |
| Existing hook/component/policy suites | Production hooks, state, classification and indicator decisions                                                | Native services and fake timers; protected expectations retained, only imports adapted                                                                                                       |
| `EditorArea.test.tsx` repair anchors  | Real local badge/footer, dialog/cancel, launch hook, prompt builders and Redux landing                         | Prompt transport/session opener and unrelated expensive surfaces are doubled; remote board trigger is doubled. Confirms FE repair contract, not native Pi startup.                           |
| `monitoringLifecycles.test.ts`        | Framework-free operations plus production native wrappers and real policy                                      | Low-level Tauri invoke/listen and clock; proves request/error/event compatibility, disposal, idle, foreign/late rejection and best-effort history failure. No disk-integrity claim.          |
| `ciMonitorService.test.ts`            | Production adapter serialization/event mapping                                                                 | Tauri boundary doubled; explicit command/payload compatibility                                                                                                                               |
| `frontendFeatureBoundaries.test.ts`   | Actual ESLint config and complete production inventory                                                         | Rejected synthetic imports test inward/type/re-export/private/transport boundaries alongside valid controls                                                                                  |

The expanded focused run passed 501 tests in 23 suites. No existing expectation
was weakened or replaced with a mocked in-boundary collaborator. Real native history
storage remains documented by [local CI history](local-ci-history.md) and its existing
native fixtures; callback assertions are not proof that JSONL was appended.

## Change-impact probe and successor routing

Probe, not an implemented behavior change: explain a new local indicator visibility
condition while retaining remote behavior and native scheduling.

Before: callers led to horizontal `lib/workspaceCiIndicator.ts`,
`lib/localCiHistoryPolicy.ts`, `lib/localHarnessCheckSummary.ts`, mixed `types.ts`
and the React hook to distinguish timing/classification from display policy.
Testing lifetime decisions required mounting React/Redux and faking native services.

After: the indicator's pure input/output and helper closure live together under
`features/monitoring/domain/`, using only the shared snapshot contract. A new pure
condition needs no transport, Redux or unrelated remote implementation read/edit.
The UI still owns delay/interaction; the explicit local capability contract explains
error/time/fact effects without reading Redux. Direct lifetime fixtures require
capabilities (or actual adapters with doubled transport), not a React provider.
The connected story remains necessary and unchanged. Projection helpers already
existed: their improvement is cohesive discoverability/enforced direction, not a
claim of fewer policy files; the meaningful new seam is deterministic lifecycle use.

All 23 obsolete paths were migrated with resolved production/test imports; no
compatibility files were retained. The existing root type facade is still used and
must not be deleted. Remaining exact outer edges have T1003 removal ownership:
store hooks/root state, shared CopyableStatusTooltip, prompt renderer/template
transport, CI services and Git recovery transport. These are app/platform/shared
composition seams, not permission for inward imports or blanket exclusions. T1002
preferences/diagnostics consumes public APIs rather than recreating monitor ownership.
