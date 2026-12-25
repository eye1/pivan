# Dev bridge — Git and CI fixtures

← [Dev bridge runbook](../dev-bridge.md)

Read this page when a task changes Remote CI monitoring or repair, the Scheduler report, native Git background sync or Git comparison. Each fixture runs on the [disposable launcher](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures); its fixture, isolation, readiness, stop and capture rules apply unchanged, and so does the [evidence contract](screenshots.md#smoke-evidence-contract). None of these fixtures contacts a live provider or starts a worker.

## Protected-branch monitoring

The explicit `--source-harness --branch-health-fixture` opt-in substitutes only
synthetic read-only GitHub responses for the actual source app/helper/store/native/UI.
It requires the exact `# Disposable protected-branch fixture` AGENTS marker created
by `tools/pivan-harness/tests/fixtures/protected_branch_native.py setup <fresh-root>`.
Initialize the fixture's local bare origin as the [fixture rules](disposable-launcher.md#fixture-rules) require;
never point this driver at a live workspace. The launcher pins the in-source driver and refuses source or
marker aliases/incompatible mode. It starts no Pi worker and has no live-provider
fallback.

The normal fixture oracle is definition-led latest workflow/ref execution:
no tip/event/history debt, external checks or new automatic finite results. Original packet/catalog/legacy history
and frozen results must still hash identically. Result-null contexts show
Unassessed, including the six pending contexts in `--incremental-monitor`.

Use that existing marked fixture with fresh helper PIDs/store/native/dev app.
Assert newer non-PR triggers replace one another; obsolete reruns do not win;
current renamed definitions, no-run omission, independent protected refs, pending
and refusal agree across strict projection and full report/Copy. Warm requests
must contain only necessary latest manifests (no jobs, compare, event/age window,
required checks/statuses, definition rediscovery or finite PR certification).
Metadata expiry/explicit refresh reacquires bounded inventory, not the old audit.
`native_latest_helpers_preserve_originals_and_stop_automatic_certification` crosses
actual helper processes and native validation, including original-data preservation.

With `provider-main-state=mixed-verdicts`, inspect failed Nightly beside passed CI,
scroll through passing neighbors and compare every row/link with exact Copy using
`protected-report-smoke`. The marked helper also supplies read-only synthetic
queries to the actual fresh Repair inspector. Exercise **inspection, Cancel and
Escape only**; this fixture explicitly refuses repair publication/Start. Preserve
original missing/mixed-job failures; never weaken the independent attempt/job proof
to pass smoke. Actual HTTP latency remains a separate source-bound measurement,
not this injected-provider app proof. No live fallback or installed effect.

Use a fresh disposable fixture/instance/port triple with ordinary managed launch
and supervisor stop. The fixture's `provider-state` selects `failure`, `pending`,
`unavailable` or `recovered`. Exercise actual monitor refresh through existing app
controls; assert main Passed beside genuine protected release/foo failure, newer
pending replacing old current debt, and refusal retaining last successful check
time. Existing frozen results stay frozen; finite enrollment remains Unassessed,
not a new automatic checked result. Archival seed alone creates no task result. Assert original task packet bytes remain
unchanged, historical receipt-less feature creates no branch alarm, current/retained
run links remain reachable in the current report while history/diagnostics remain absent from this widget, and Task Details separates result
from lifecycle/history. Inspect current captures and retain source/receipt/About and
store proof. This proves the controlled helper/native/dev-app path, not actual GitHub,
trusted native input, installed adoption or live incident repair.

### Setup modes and selectors

All modes extend this one driver; there is no second fixture framework.

**`setup <fresh-root> --task-scoped`** creates synthetic open/recent/expired references, an eligible
404, exact committed primary/main no-CI setup, unknown/no-runs setup and independent
schedule/manual/PR/PR-target scopes. Use `provider-state` failure/recovered to check
independent recovery. An optional zoned `provider-time` file controls only the
synthetic observation clock: advancing it beyond the original task's real Closed at
plus 72h must retain unresolved links in storage, outside the current widget, and not poll/recover them.

**`setup <fresh-root> --correction`** combines 270 undated terminal references, archival404, exact no-CI with sentinel
private provenance, seven persisted feature-push failures, empty-association PR
rows and healthy protected main/release refs. Run enough native observations for
bounded reconciliation to converge: zero current alarms/unavailable, one monitored
repository, preserved legacy contexts and no excluded detail/recovery reads in
`provider-reads.jsonl`. `provider-state` values `healthy`, `failure` and `coverage`
provide the healthy, exactly-one-real-protected-failure and protected-refusal
contrasts; a refusal beside healthy rows remains partial (Unavailable), never a total outage.
Inspect wide/constrained/scrolled captures, complete current rows and Copy, concise ARIA,
keyboard/Close and independent local Check. No provider writes or worker launches.

**`setup <fresh-root> --current-report`** supplies >256 rotating
references, canonical Cancelled plus nested historical Proposed metadata, a separate
ambiguous canonical-status input, 196 excluded contexts/seven retained failures,
zero-reference archival identity and five eligible repositories. Global incomplete
selection must remain truthful while unrelated archival repositories stay absent and
healthy protected main/release rows remain useful. Observe multiple batches/restart;
assert historical/task bytes unchanged and no excluded detail/recovery reads. Failure
and coverage scenarios contrast genuine protected adversity with useful healthy rows.
It also has ordered updated chronology and distinct named report workflows. A fresh
healthy observation followed by unchanged observations/restart can compare actual
provider reads in `provider-reads.jsonl` (one record per provider request, not internal
fixture delegation). With `--current-report`, set `provider-main-state` to `rerun`
then `new-run` to exercise a higher attempt and same-SHA newer run; leave that file
unchanged while testing independent protected release transitions. `provider-state`
`failure` → `recovery-pending` → `unavailable` → `recovery-passed` retains the original
failure through newer pending/provider refusal and proves ordered same-scope recovery.
Inspect the named workflow links, adverse/pending links and the complete copied payload. These remain
synthetic read-only provider scenarios, not real GitHub performance/input evidence.

**`provider-main-state=mixed-verdicts`** on the current-report fixture: passed push **CI** beside independently failed scheduled **Nightly macOS
Validation** on the same main revision. The report must show exactly those two
links, failed nightly first, with each own verdict also in complete Copy. Other
selector modes retain the multi-link and release recovery scenarios.

**Grouped provider queries:** the marked fixture uses the provider's additive grouped-query
seam. `provider-batches.jsonl` records exact requested endpoint groups, while
`provider-reads.jsonl` still counts each logical evidence read. Set
`provider-batch-refusal` to `example/report-alpha` to refuse only its main effective
rules overview; verify its prior check time and useful neighboring repositories
survive, then remove that exact synthetic selector for recovery. A value of
`manifest:codexa-bh/ai-garmin-trainer` instead refuses its exact-tip run manifest
while leaving the recent-run sibling intact; with `provider-state` failure, verify
the newly acquired protected adverse run remains retained without refreshing its
last-check time. Foreign/stale/ambiguous siblings cannot supply that negative proof.
This injected seam
proves grouping/partial reduction and actual helper/store/native/report integration,
not curl process count or GitHub service latency. Separate source-pinned executable
adapter measurements must count actual gh/curl/local Git processes and preserve
identical successful discovery windows; never time a no-work refusal as a speedup.

**`setup <fresh-root> --incremental-monitor`** includes the current report plus 2,340 packets, one malformed reference and six
finite requests. Use multiple actual helper processes over the same private store,
not one reused Provider object. `provider-observations.jsonl` records owning helper
PID/request/payload, loaded source hashes, phase times and its own logical endpoints
(no cross-process log subtraction or network claim). With valid warm metadata,
warm observations request only latest workflow run manifests: no rules, protected-branch
list, job, identity or canonical-name reads. Advance `provider-time` through
30-minute expiry or use the actual app-operation boolean refresh intent to contrast
full metadata acquisition. Existing higher-attempt/same-SHA/failure/pending/refusal/
ordered-recovery selectors are unchanged. Verify all original packet/catalog/history
hashes and truthful `selectionIncomplete`; actual helper counts exclude unrelated
native validation/process/retention operations. `--cursor-monitor` uses 769 packets
for the same cursor-wrap and metadata-refresh proof across fresh helpers in
`native_incremental_helpers_wrap_cursor_and_reuse_scope_until_refresh`. The native
latest-execution test above owns the ordered provider verdict transitions. Pair this
with deterministic injected monotonic scheduler tests and an actual unseeded Scheduler
capture showing 180s start spacing; do not add needless live nine-minute sleeps.
Synthetic executable gh/curl measurements remain separate from this injected native
fixture and from real GitHub latency. No real repair publication/Start is exercised.

**`provider-main-state=historical` / `historical-rerun`** on the
current-report/incremental fixture: earlier-revision failed run80 is recovered
by current CI while failed run81 belongs to an unresolved independent producer.
Repeated fresh helpers must retain both original facts with zero historical detail
reads; the rerun selector moves run81 to attempt 2 without job reads. The native
`native_historical_helpers_reuse_recovered_and_unresolved_details` test proves these
helper/store boundaries, refresh and packet preservation. This is synthetic provider
proof, not complete actual-HTTP observer measurement or a live latency claim.

### Report capture and observation hygiene

After opening the report in the actual isolated development app, the full bridge's
`protected-report-smoke` command with `expectedInstance` captures rendered rows,
exact times/links, DOM/ARIA and the exact payload from the existing Copy button. It
requires a matching development instance and open report, temporarily intercepts
`navigator.clipboard.writeText` for that one synthetic click and restores the original
property even on failure. It never reads/writes the native clipboard, creates report
facts or starts provider/workers. Example: `scripts/dev_bridge.sh raw
'{"type":"protected-report-smoke","expectedInstance":"t1652report"}'`.
Compare the complete payload with every DOM row, before/after scrolling and resizing;
reject diagnostic/history content even in hidden DOM. This is synthetic interaction
through the actual Copy owner, explicitly not trusted native clipboard/input proof.

Never change original packet/catalog bytes during observation; compare hashes.
Leave real wall time advancing to inspect relative labels without changing exact
provider times, use the existing keyboard/Copy/Escape controls, and inspect expanded
scrolled captures for overlap/readability. A converged fresh fixture with recovered
provider state and no explicit errors should hide the widget; exercise an adverse
state to inspect the complete report. Source helper/native
fixtures and fake-clock regressions separately prove finite-result/clock cleanup
boundaries; no fixture result proves real GitHub, trusted input or installed adoption.

## Deterministic owning Remote CI Repair

Use the fixed source-only `--rpc-fixture remote-ci-repair` with `--source-harness`.
It requires the same exact disposable marker as task-ready and substitutes only
provider query/Pi transport. It seeds a receipt-less protected scheduled failure
beside passed push CI on the same main SHA, with a separate repository observation
reference containing no failed-run receipt. Actual monitor/store/native/helper/catalog
verification, local-bare-origin canonical publication, exact native Start commitment,
normal dispatcher/positive prompt acknowledgment and refusal remain real. No live
provider/worker, historical lifecycle rewrite, receipt adoption or disposal is input.

```bash
pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category disposable --create
pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category evidence --create
python3 tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py --prepare "$PIVAN_TASK_SCRATCH/disposable/repair-smoke"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$PIVAN_TASK_SCRATCH" --task-path "$PIVAN_TASK_PATH" \
  --workspace "$PIVAN_TASK_SCRATCH/disposable/repair-smoke/scenario/ws" \
  --instance repairsmoke --port 15545 --hmr-port 16545 --bridge-port 18545 \
  --source-harness --rpc-fixture remote-ci-repair
python3 scripts/smoke_remote_ci_repair.py "$PIVAN_TASK_SCRATCH/disposable/repair-smoke" \
  --evidence "$PIVAN_TASK_SCRATCH/evidence/repair-smoke" --bridge-port 18545 --no-jobs
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop \
  --run-dir "$PIVAN_TASK_SCRATCH/disposable/repairsmoke"
```

Run once without `--no-jobs` and once with it, using a fresh fixture, instance and
ports for each run. The script opens the Remote CI report, asserts report-only
Copy, then opens the exact failed nightly Repair dialog and confirms the report
closes. It checks single/multiple/zero verified candidates with Done owners and an
excluded active unrelated epic, Cancel/no mutation, and the distinct no-owner,
missing exact-base (`release/x` versus failed `main`), missing setup and unavailable
verification states with creation disabled; the reasons sit behind a closed disclosure
that the script opens, while a verified owner shows none. It selects a fixture model and
thinking level, captures the dialog at default and minimum supported width, and
confirms the explicitly chosen second epic and overrides reach normal Start and
positive prompt ACK. A duplicate gesture choosing a
different epic retains the same owner without another worker. Stale/higher-attempt
and recovered-after-observation inputs refuse rather than manufacture new failure
or Start authority. The default scenario's complete emitted packets retain duplicate-label job IDs and the
aggregate failure. The `--no-jobs` mode first contrasts ordinary job inspection,
provider-unavailable and genuine page/job-bound refusals with no allocations, then
exercises explicit no-job diagnosis, unavailable cause/exact run link, normal owning
packet/publication/Start and retained duplicates with no invented jobs. Changed newer
running and provider-success attempts refuse stale effects; the original selected
attempt/history stays frozen. Native/unit negatives additionally cover publication-to-
Start races, incomplete/contradictory evidence and current Stop/Pause/identity controls. The fixture owns both completed owning epic catalogs/canonical INDEX tables;
only its local bare origin is mutated to exercise routing/setup changes. Cheap
`test_remote_ci_protected_fixture.py` crosses actual monitor/catalog/publication into
that same second-epic seed before native smoke.

Bounded bridge evidence, real Git/private-record/scheduler identities and unique
captures are retained. The unrelated observation-reference packet/controls/history
must remain byte-identical and receipt-less. Local Check has no visible badge when
there is no reportable result; its independent unchanged owner/connected tests remain
separate. Inspection focuses the dialog; nested picker Escape closes only the
picker. Both Cancel and the final handoff return focus to the indicator without
reopening the report. The script waits for background settlement and checks that
a retained duplicate appears in the app-wide failure dialog. The `--no-jobs` run, with no verified owner, opens the reasons disclosure,
scrolls its long list and checks that the action row stays in place. Cancellation
before normal dispatch retains publication without a fallback worker. `--verify-only`
observes the retained same fixture without replaying effects.
Inspect the captures for overlap and clipping and record local smoke evidence; source fixtures prove neither real
GitHub/Pi behavior, trusted native input nor installed adoption. Separate disposable
resource fixtures prove owning receipts/categories/closure and nonexclusive reuse
refusal without live resource deletion.

## Scheduler presentation smoke

On a disposable development/full-bridge app, `raw '{"type":"scheduler-smoke"}'`
seeds fixed frontend observation cells visibly attributed `[fixture]`: process success,
inactive and active process-cleanup failures (including a Failure heading), running liveness
with a prior failure, and quiet-check success,
inactive failure and never-run instances. This command changes
only bounded diagnostic memory, never dispatches Redux actions, changes preferences,
starts a job or creates a worker/request. Production rejects it; capture-only transport
also denies it. Native rows read actual native memory unless a presentation fixture is selected below. Use these labeled fixtures
for representative rendering, not as proof those operations ran. Repeated seeding replaces
the same labeled cells; exit the owned smoke app afterward. The mixed session outcomes test
that quiet-turn content remains absent from Scheduler on refresh and reopen, even with running
checks and retained failures. Fixtures do not certify actual publication delivery or quiet-check
execution. First inspect actual unseeded
native/frontend facts and verify opening/reopening only reads snapshots. Exercise Close,
Escape, scrolling, Settings and About; inspect captures and retain textual local records.

For storage presentation only, pass optional `storageScenario` to the same development/full
command: `reuse`, `partial` (waiting only), `warning` (more failed folders than the diagnostic
list shows), `capacity` (workspace-wide shared-file limit), `failure`, `memory-only`, or `clear`. For example,
`raw '{"type":"scheduler-smoke","storageScenario":"partial"}'` replaces one bounded,
visibly `[fixture] storage … — presentation only` cell; `clear` removes it. Its synthetic
latest ID intentionally wins the presentation while underlying native observations remain
untouched. Production rejects seeding/hides the cell; workspace retirement removes it.
No scanner/cache/job/worker executes. Files provenance variants can use the existing
fixture-only Redux dispatch seam. These UI examples must be paired with isolated native
cache/resource fixtures, not claimed as native incident reproduction or installed behavior.

For cleanup presentation, use `raw '{"type":"scheduler-smoke","cleanupScenario":"failure"}'`.
The row shows a `[fixture]` failure for one invented task's locked scratch; compare with the
unseeded row using `cleanupScenario: "clear"`. This overrides only the displayed latest result;
no cleanup runs. Pair the capture with native and helper checks for real failure reporting.

## Native Git background smoke

The disposable launcher forwards only the explicit `VITE_PIVAN_DEV_NATIVE_GIT_SYNC`
opt-in in addition to its existing build/tool environment. Default development
remains denied. Use disposable local bare remotes only.

Development/full bridge command `git-background-smoke` accepts `snapshot`,
`disconnect`, `reconnect`, or `select` with `workspaceRoot`. Production rejects it.
Snapshot reads native facts and the current Redux projection; disconnect/reconnect
change only subscriptions, not native scheduling. On an opted-in fixture,
disconnect, change operational files, and verify native outcome and local Git
refs/content before reconnecting. Use a second disposable workspace to test a
selection change. When asserting an automatic push after readiness, allow at least
two 60-second ticks plus margin (for example 150 seconds): the startup attempt at
about +1 second can cause the first tick to be skipped because it is less than 60
seconds after that attempt. A held fixture Git hook can prove that admitted cleanup can
finish, but its separate pull no longer runs after root replacement.

## Git comparison provider fixture

To see Cockpit's Git tab, give the fixture task [valid Kanban metadata](session-fixtures.md#kanban-metadata-for-disposable-fixtures) with a repository whose `featureBranch` is nonblank.

Git comparison reads the repository identity only from a GitHub-shaped `origin`
fetch URL, such as `https://github.com/fixture/<name>.git`; any other origin,
including the local bare origin from the [fixture rules](disposable-launcher.md#fixture-rules),
shows "PR target provider unavailable or ambiguous for this origin" and no
merge-base. Fetch the base from the local bare origin first, then
`git remote set-url origin https://github.com/fixture/<name>.git`: the local
`refs/remotes/origin/<base>` still supplies the merge-base, and the fake `gh`
never contacts that URL. Its `owner/name` is the key for a `repositories` map
entry.

For credential-free comparison smoke, add `--git-comparison-fixture` to the
ordinary disposable start command. It requires the exact AGENTS marker
`# Disposable Git comparison fixture` (with newline) and a regular
`.comparison-provider.json` in that disposable workspace. Use `{"pulls": []}`
for confirmed no-PR, `{"unpublished": true}` for a successful explicitly null published
ref, GitHub REST-shaped pull records under `pulls` for target/head binding, or
`{"error": "Fixture unavailable"}` for provider failure. The adapter supplies the raw
GraphQL envelope consumed by the real parser; `response` may explicitly supply a
partial/malformed envelope to test failure, never a no-PR substitute for unpublished. A `repositories`
map keyed by `owner/name` supplies independent `oid`/`pulls` records for multi-repo
fixtures; missing `oid` defaults to the fixture workspace's actual HEAD. The explicit
fixture selects a generated, non-network gh adapter through the existing debug
managed-tool root; unknown commands refuse. It starts no Pi worker, copies no
credentials and changes no installed tool. Ordinary launch never inherits this
override. The receipt labels these provider facts synthetic; use real disposable
Git commits/refs for topology, index/disk content and native reads. This is not
live-provider or installed-app proof.

For recently closed Kanban cards and the task PR CI monitor, `prViews` maps each
exact PR URL or number string to a `gh pr view` response (`number`, `url`, `state`)
or an `error` string. For the CI monitor, include `headRefName` and `statusCheckRollup`,
with `detailsUrl` on check runs that have a link. The adapter logs attempted
references in the disposable run's `gh-pr-view.jsonl`. Unlisted references fail
without contacting GitHub.

The fake refuses every `gh` command it does not support. A new command needs its own small adapter addition and test, as `gh pr view` did. Smoke evidence must show the fake received the call, for example from the `gh-pr-view.jsonl` call log or a reply only the fake can produce.
