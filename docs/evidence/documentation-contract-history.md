# Documentation contract history

Historical wording, measurements and migration provenance separated from current
contracts. This page is not a prerequisite or execution authority. Current rules
remain in the linked source guides; baseline excerpts are intentionally verbatim,
including historical paths and test inventories, not instructions to execute.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/app-operations.md — Storage proof observation (T1512) (baseline L30)

```text
`storage.disposable-inventory` remains a legacy read-only compatibility operation
with an empty payload and no permitted effects. The native storage display no
longer calls it (T1543): physical folder membership is observed in its existing
safe traversal, not inferred from deletion permission. The operation reuses the reviewed category
proof semantics, including exact genuine historical markers without a retention override. It only enumerates the exact selected-workspace private category
registration directory (at most 16,384 entries/five seconds), reusing current
`task_scratch_categories.verify`. It returns `{targets: [{path, device, inode}],
complete}`; missing state is a complete empty inventory, while unavailable/bounded
inventory is explicitly incomplete. Stale, foreign, replaced, missing or
malformed registrations/markers yield no disposable target. An exact historical
preserve-recovery-v1 marker under complete genuine disposable proof remains included;
inspection never clears or rewrites it. No task contents/global
ID validation, allocation, adoption, category/receipt/clock write, retention or
cleanup occurs. Its transport deadline remains ten seconds. Older native clients
may still use these identities for proof-based carving; this operation does not
certify the new physical display partition or change cleanup eligibility.
```

### 2. docs/app-operations.md — Wire contract v1 (baseline L108)

```text
Native operations and portable capabilities have no `remote-ci.execute-delegation`
or `remote-ci.merge-handoff` (removed by T1602). Old requests refuse with no effects,
including direct helper attempts. Native/application observation has no executor
port, ignores old helper identities, and never merges or starts a session.
Ordinary foreground delivery uses bounded `task-ci-wait` and the independently
checked foreground merge helper; post-merge CI remains asynchronous.
```

### 3. docs/app-operations.md — Wire contract v1 (baseline L125)

```text
Task Details exposes no merge-delegation controls (T1425). Legacy controls
and v2 handoffs remain inspectable/revocable through genuine chat, which reuses live
native operator-message membership, not editable message files:
the native `remote-ci.merge-control` operation; the former `pivan-harness task-merge`
CLI command is retired (T1743) because unattended merging is gone and these records are inert. The model interprets the operator's actual intent;
generated prompts and tool output never supply consent. Native acknowledgment
names the queued effect; unknown/timeout is not acknowledgment or permission to
retry. No new session, launch ledger or foreground-work consent ritual is added.
```

### 4. docs/app-operations.md — Deterministic owning Remote CI Repair (T1545) (baseline L144)

```text
Repair starts only from a failed protected-run link in Remote CI (T1663), with an operator-chosen owning epic (canonical Done owners included, T1688); observation never calls these operations.
```

### 5. docs/app-operations.md — Deterministic owning Remote CI Repair (T1545) (baseline L148)

```text
- Catalog clone fetch/push identity, exact primary Git root and provider repository/workflow/run/event/head/actually-protected ref/complete attempt jobs must agree, with final attempt, repository and protected-tip rechecks after pagination. PR events and unprotected feature contexts refuse.
- At most 64 failed jobs and 16,000 serialized characters; excess refuses the whole snapshot. Missing, non-failed, unavailable, stale or ambiguous evidence refuses. Provider reads share the bounded attempt owner and a 45-second budget, with no network fallback.
- **No-job runs (T1682).** A provider-complete `total_count=0, jobs=[]` on a freshly verified adverse run returns `failures: []` plus exactly `runFailure: {kind: "no-jobs", status: "completed", conclusion: "failure"|"timed_out"|"action_required", runUrl: <canonical run URL>, cause: null}`, frozen in `selection` too; native rejects bare empty or contradictory unions. No cause is inferred and no jobs are invented. A nonempty inventory without eligible failures, missing counts and partial inventories still refuse.
- Inspection errors offer a no-task/no-worker refresh. A newer running, adverse or successful attempt is described without rebinding the selected attempt.
```

### 6. docs/app-operations.md — Lifecycle, delivery and rollback (baseline L185)

```text
The native boundary owns bounded subprocess lifetime and bounded diagnostics.
Workspace and task readiness use 10 seconds; local Check/summary regeneration/cleanup use 120
seconds; remote sweeps/delegation use 180 seconds. Remote observation additionally
limits provider work to 150 seconds per sweep and 45 seconds per task, clipping each
30-second maximum read to remaining time (T1307). Exhaustion preserves retained
requests/history and reports deferred unavailable observations without blind replay;
subsequent normal sweeps rotate toward the tail. Optional rerun-safe terminal-job
reuse never caches admission/control or grants delegation. The unchanged hard
timeout can still interrupt filesystem/transport work and requires reconciliation.
A timeout terminates the owned
process group and reports an unknown effect for mutations, never success.
Retention sweeps have a 1,800-second outer safety deadline, with shorter per-probe/Git deadlines. Ordinary retention cancellation closes the parent's request stream without signalling processes: already-started work finishes/reports, and EOF is checked before each subsequent mutation. Hard timeout still reports uncertain partial effects requiring reconciliation. Scheduling remains serial and rate-conscious. Stop/workspace replacement must
suppress stale publication. Local and remote snapshot events carry workspace
identity and their frontend listeners reject foreign/cancelled results; no
global worker or Pi polling loop is introduced.
Concurrent delegated executions serialize per task and re-read persisted state;
remote head matching prevents merging a newly changed PR. Retry after uncertain
merge reconciles authoritative merged metadata and enrolls base CI, rather than
blindly merging again. Local writes retain concurrent-change checks and no-op
write avoidance. Shell startup hooks (`BASH_ENV`/`ENV`) cannot replace the
explicit workspace/interpreter. App local Check ignores inherited agent/CI
change-scope selectors; legacy CLI scope options remain supported.
```

### 7. docs/app-operations.md — Lifecycle, delivery and rollback (baseline L213)

```text
Terminal evidence is not an app-operation or Pi preparation prerequisite (T1233).
The retired creation initializer/descriptor/global report handshake has no alternate
legacy admission route. Optional utilities refuse only their own damaged input;
absent/present/damaged historical records remain unchanged through ordinary work.
Existing app wire, task identity/publication, Start, target/writer/worker and provider
controls still protect their concrete operations, including unknown mutating formats.
No new universal capability handshake replaces the removed one.
```

### 8. docs/app-operations.md — Lifecycle, delivery and rollback (baseline L221)

```text
New app/new runtime is the supported pair. For mechanical launch readiness
(T1232), pair the source helper/native participants: existing content-digest ready
requests are retained and rejected as incompatible target bindings, never migrated
or replayed. Old participants may still refuse packet gaps; report that limitation,
not a legacy-helper fallback. Public command/DTO shapes remain unchanged. New app/old runtime
fails actionably with compatible installer guidance, without unsafe fallback.
The installer carries the complete package, so the interface does not depend on
a source checkout. Roll back app and runtime together; persisted remote-CI
requests without explicit controls remain observable but never acquire a grant.
Version-2 session handoffs require matching native app/runtime/readers/guidance;
old strict v1 participants refuse v2. No automatic adoption or operator-message
fallback exists. New controls require matching readers; old strict participants refuse the affected
new representation rather than interpreting it through A3. The generation-bearing
execution payload intentionally rejects old callers, with no legacy merge fallback.
Drain or revoke queued controls before rollback; restore matching readers or forward-fix
rather than erase control/history. An external merge cannot be rolled back by metadata. A later compatible
unified installer is required for operator delivery. This task does not install,
release, restart the operator app or align other workspaces.
```

### 9. docs/checklist-schema.md — Progress and compatibility (baseline L22)

```text
The one-time workspace migration that removed live Progress metadata (T1037) is
complete; its tooling was retired in T1743. Remaining legacy fields in historical
checklists are left as-is.
```

### 10. docs/claude-code-subscription.md — Claude Code subscription integration (baseline L3)

```text
Pivan bundles the [Pi maintainers' extension](https://github.com/earendil-works/pi-claude-code), pinned to commit `d5b5e04c314d3452d357174d16d10dda34daa2d2` (package `@earendil-works/pi-claude-code` 0.1.0, MIT). It is **Off by default**. No runtime package installation or arbitrary extension discovery is enabled. Bundled Pi 1.5.2 remains the host. T1789 applies checked source-owned build-time corrections against that exact pin: cloned historical CLI system messages omit rejected per-message `output_config`, and existing stream events preserve upstream SSE chunk timing/provenance without tagging CLI/final replay. Top-level request settings, saved carriers, auth and transport routing remain unchanged. Preparation verifies exact upstream inputs and corrected output digests; packaged inventory verifies the corrected bytes. There is no installed-runtime patch or dependency upgrade.
```

### 11. docs/claude-code-subscription.md — Model choices (baseline L28)

```text
The pin's fallback catalog can map an older model ID to a moving CLI alias. Real
T1789 testing found Pi's fallback Haiku4.5 selection reaching upstream Haiku5.5;
that mismatch also affects Pi's recorded price metadata and model-specific replay
capabilities. Explicit discovered Haiku5.5 was reconciled with its upstream response
and completed the tested scenarios. The replay correction is not a catalog/alias
routing fix, and Pi's selected label alone is not actual-service model proof.
```

### 12. docs/dev-bridge.md — Owned development processes (baseline L302)

```text
For read-only leftovers inventory use `node scripts/dev_process_audit.mjs inventory`.
`node scripts/dev_process_audit.mjs cleanup` is dry-run; `cleanup --execute` sends
explicit TERM only for separately authorized owned processes. Never broadly kill
apps or delete directories; Git worktrees and children containing `.git` are preserved.
For task resources use [scheduler ownership](task-scratch.md#automatic-terminal-task-retention),
not model-initiated worktree removal/retention apply. Read-only worktree inventory is
available through `pivan-harness worktree-audit` (read-only; removal options were dropped in T1743).
An inventory is not cleanup permission.
```

### 13. docs/dev-bridge/git-ci-fixtures.md — Protected-branch monitoring (T1625) (baseline L18)

```text
The normal fixture oracle is definition-led latest workflow/ref execution (T1678):
no tip/event/history debt, external checks or new automatic finite results. Original packet/catalog/legacy history
and frozen results must still hash identically. Result-null contexts show
Unassessed, including the six pending contexts in `--incremental-monitor`.
```

### 14. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L59)

```text
**`setup <fresh-root> --task-scoped` (T1639)** creates synthetic open/recent/expired references, an eligible
404, exact committed primary/main no-CI setup, unknown/no-runs setup and independent
schedule/manual/PR/PR-target scopes. Use `provider-state` failure/recovered to check
independent recovery. An optional zoned `provider-time` file controls only the
synthetic observation clock: advancing it beyond the original task's real Closed at
plus 72h must retain unresolved links in storage, outside the current widget, and not poll/recover them.
```

### 15. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L66)

```text
**`setup <fresh-root> --correction` (T1644)** combines 270 undated terminal references, archival404, exact no-CI with sentinel
private provenance, seven persisted feature-push failures, empty-association PR
rows and healthy protected main/release refs. Run enough native observations for
bounded reconciliation to converge: zero current alarms/unavailable, one monitored
repository, preserved legacy contexts and no excluded detail/recovery reads in
`provider-reads.jsonl`. `provider-state` values `healthy`, `failure` and `coverage`
provide the healthy, exactly-one-real-protected-failure and protected-refusal
contrasts; a refusal beside healthy rows remains partial (Unavailable), never a total outage.
Inspect wide/constrained/scrolled captures, complete current rows and Copy, concise ARIA,
keyboard/Close and independent local Check. No provider writes or worker launches.
```

### 16. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L77)

```text
**`setup <fresh-root> --current-report` (T1652)** supplies >256 rotating
references, canonical Cancelled plus nested historical Proposed metadata, a separate
ambiguous canonical-status input, 196 excluded contexts/seven retained failures,
zero-reference archival identity and five eligible repositories. Global incomplete
selection must remain truthful while unrelated archival repositories stay absent and
healthy protected main/release rows remain useful. Observe multiple batches/restart;
assert historical/task bytes unchanged and no excluded detail/recovery reads. Failure
and coverage scenarios contrast genuine protected adversity with useful healthy rows.
It also has (T1658) ordered updated chronology and distinct named report workflows. A fresh
healthy observation followed by unchanged observations/restart can compare actual
provider reads in `provider-reads.jsonl` (one record per provider request, not internal
fixture delegation). With `--current-report`, set `provider-main-state` to `rerun`
then `new-run` to exercise a higher attempt and same-SHA newer run; leave that file
unchanged while testing independent protected release transitions. `provider-state`
`failure` → `recovery-pending` → `unavailable` → `recovery-passed` retains the original
failure through newer pending/provider refusal and proves ordered same-scope recovery.
Inspect the named workflow links, adverse/pending links and the complete copied payload. These remain
synthetic read-only provider scenarios, not real GitHub performance/input evidence.
```

### 17. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L96)

```text
**`provider-main-state=mixed-verdicts` (T1662)** on the current-report fixture: passed push **CI** beside independently failed scheduled **Nightly macOS
Validation** on the same main revision. The report must show exactly those two
links, failed nightly first, with each own verdict also in complete Copy. Other
selector modes retain the multi-link and release recovery scenarios.
```

### 18. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L101)

```text
**Grouped provider queries (T1659):** the marked fixture uses the provider's additive grouped-query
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
```

### 19. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L117)

```text
**`setup <fresh-root> --incremental-monitor` (T1669)** includes the current report plus 2,340 packets, one malformed reference and six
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
native validation/process/retention operations. The native source integration test
`native_incremental_helpers_reuse_scope_refresh_and_preserve_ordered_failure` crosses
real native app transport/helper/store with these scenarios and fresh PIDs. Pair it
with deterministic injected monotonic scheduler tests and an actual unseeded Scheduler
capture showing 180s start spacing; do not add needless live nine-minute sleeps.
Synthetic executable gh/curl measurements remain separate from this injected native
fixture and from real GitHub latency. No real repair publication/Start is exercised.
```

### 20. docs/dev-bridge/git-ci-fixtures.md — Setup modes and selectors (baseline L136)

```text
**`provider-main-state=historical` / `historical-rerun` (T1675)** on the
current-report/incremental fixture: earlier-revision failed run80 is recovered
by current CI while failed run81 belongs to an unresolved independent producer.
Repeated fresh helpers must retain both original facts with zero historical detail
reads; the rerun selector moves run81 to attempt 2 without job reads. The native
`native_historical_helpers_reuse_recovered_and_unresolved_details` test proves these
helper/store boundaries, refresh and packet preservation. This is synthetic provider
proof, not complete actual-HTTP observer measurement or a live latency claim.
```

### 21. docs/dev-bridge/git-ci-fixtures.md — Deterministic owning Remote CI Repair (T1545) (baseline L170)

```text
Use the fixed source-only `--rpc-fixture remote-ci-repair` with `--source-harness`.
It requires the same exact disposable marker as task-ready and substitutes only
provider query/Pi transport. T1663 seeds a receipt-less protected scheduled failure
beside passed push CI on the same main SHA, with a separate repository observation
reference containing no failed-run receipt. Actual monitor/store/native/helper/catalog
verification, local-bare-origin canonical publication, exact native Start commitment,
normal dispatcher/positive prompt acknowledgment and refusal remain real. No live
provider/worker, historical lifecycle rewrite, receipt adoption or disposal is input.
```

### 22. docs/dev-bridge/git-ci-fixtures.md — Deterministic owning Remote CI Repair (T1545) (baseline L192)

```text
Use fresh fixture/instance/ports for another run. The script opens the actual Remote CI report and exact failed nightly action,
asserts report-only Copy, single/multiple/zero verified candidate selection with Done
owners and an excluded active unrelated epic, Cancel/no mutation, distinct no-owner,
missing exact-base (`release/x` versus failed `main`), missing setup and unavailable
verification states with creation disabled, constrained/scrolled picker, create-and-start into the explicitly
chosen second epic and normal positive prompt ACK. A duplicate gesture choosing a
different epic retains the same owner without another worker. Stale/higher-attempt
and recovered-after-observation inputs refuse rather than manufacture new failure
or Start authority. The default scenario's complete emitted packets retain duplicate-label job IDs and the
aggregate failure. T1682's `--no-jobs` mode first contrasts ordinary job inspection,
provider-unavailable and genuine page/job-bound refusals with no allocations, then
exercises explicit no-job diagnosis, unavailable cause/exact run link, normal owning
packet/publication/Start and retained duplicates with no invented jobs. Changed newer
running and provider-success attempts refuse stale effects; the original selected
attempt/history stays frozen. Native/unit negatives additionally cover publication-to-
Start races, incomplete/contradictory evidence and current Stop/Pause/identity controls. The fixture owns both completed owning epic catalogs/canonical INDEX tables;
only its local bare origin is mutated to exercise routing/setup changes. Cheap
`test_remote_ci_protected_fixture.py` crosses actual monitor/catalog/publication into
that same second-epic seed before native smoke.
```

### 23. docs/dev-bridge/helpers-and-recipes.md — Memory is a deliberate modal, unlike other hover/focus status-widget popovers (T1556). (baseline L46)

````text
```bash
# Memory is a deliberate modal, unlike other hover/focus status-widget popovers (T1556).
scripts/dev_bridge.sh focus-selector '.memory-indicator' 0
scripts/dev_bridge.sh assert-selector 'button.memory-indicator[aria-expanded="false"]'
scripts/dev_bridge.sh assert-selector 'body:not(:has(.status-details-toggle))'
scripts/dev_bridge.sh click-selector '.memory-indicator' 0
scripts/dev_bridge.sh wait-for-selector '.memory-details-dialog[role="dialog"][aria-modal="true"]' 5000
scripts/dev_bridge.sh assert-selector '.memory-details-header .modal-close'
scripts/dev_bridge.sh capture-self tmp/screenshots/memory-modal.png
scripts/dev_bridge.sh press-escape-selector '.memory-details-dialog' 0
scripts/dev_bridge.sh wait-for-selector 'body:not(:has(.memory-details-dialog))' 5000
scripts/dev_bridge.sh assert-selector 'button.memory-indicator[aria-expanded="false"]'
```
````

### 24. docs/dev-bridge/live-rendering.md — Explicitly authorized visible window (baseline L9)

```text
**`--present-window`** (explicitly authorized visible runs, T1515) makes only the development window visible and focused without background throttling; it may take focus. The receipt records `presentWindow`. Readiness still does not prove visibility: use the read-only [rendering observation](#bounded-rendering-observation-development-only), then the scenario assertions and captures. `scroll-selector` emits a synthetic scroll and is not a read-only substitute.
```

### 25. docs/dev-bridge/live-rendering.md — Evidence layers (baseline L76)

```text
CSS/HTML-hidden elements, `document.visibilityState`, `document.hasFocus()`, native app-hidden/on-screen facts and actual frame progress are separate observations. Nonzero geometry or an on-screen native window guarantees none of the others. Stock `get-dom-stats` uses element hidden/style checks and DOM counts; its `visible` fields are not document visibility telemetry. Stock `get-window-bounds` reads geometry only. `scroll-selector` now returns `documentVisibility` alongside geometry; it still emits a synthetic scroll even when offsets are omitted. The development-only `get-rendering-status` provides bounded actual callbacks and document focus/visibility without events. There is no stock native present/show/focus endpoint or arbitrary-JavaScript evaluator. Do not invent one via `raw`.
```

### 26. docs/dev-bridge/live-rendering.md — Observed macOS case and remaining gap (T1513) (baseline L96)

```text
T1513 (2026-11-03) obtained working stock capture/dispatch/scroll/layout while temporary read-only diagnostics reported a hidden, unfocused document with zero animation callbacks. Native inspection separately reported app-hidden false and a main window on-screen; that did not prove WebView visibility. The live follow owner, [`useToolPreviewFollow.ts`](../../src/features/session-interaction/hooks/useToolPreviewFollow.ts), schedules `requestAnimationFrame` and reacts to `ResizeObserver`; its [unit tests](../../src/__tests__/PiToolPreviewFollow.test.tsx) stub those clocks/metrics and do not certify macOS rendering. A temporary native `window.show` experiment failed with HTTP `409`, `core:window:allow-show`; this was not a stock bounds/capture command, and no permission bypass was used. No operator clicking was established as the cause.
```

### 27. docs/dev-bridge/live-rendering.md — Observed macOS case and remaining gap (T1513) (baseline L98)

```text
The base [`tauri.conf.json`](../../src-tauri/tauri.conf.json) sets `backgroundThrottling: "disabled"`, but [`launch-dev.sh`](../../launch-dev.sh) omits it in its generated replacement window array. A fresh diagnostic run explicitly retaining that setting still produced hidden/zero-frame live-follow failure: omission is not a sufficient explanation or proven fix. A later fresh run combining temporary startup `visible=true`, `focus=true`, `alwaysOnTop=true` and disabled throttling reported visible/focused state and **16 real frame callbacks**. Unchanged Edit/Write resize-follow, manual pause and resume assertions then passed without manual operator action; subsequent cap/Debug checks passed too. Original failures were retained and temporary source edits removed.
```

### 28. docs/dev-bridge/live-rendering.md — Observed macOS case and remaining gap (T1513) (baseline L100)

```text
Those `get-dom-stats` visibility/focus/frame fields and startup edits were **temporary T1513 diagnostics**, not shipped fields on that command. T1515 subsequently adds the explicit disposable `--present-window` startup option described above; it is not a runtime show/focus endpoint or a guarantee of frame progress. The later `scroll-selector.documentVisibility` readback is supported, but is not a frame-progress probe. The combined result isolates neither a sole causal flag nor a universal fix, and is not a copy-paste recovery step. T1520 adds the bounded `get-rendering-status` observation, not launch-config parity or a universal visibility fix; this recipe grants no code/config/capability changes. If the opt-in still does not produce visible live progress, report that boundary honestly rather than promising presentation or silently substituting static evidence. Preserve the source task's durable evidence summary; expiring local logs are not a new smoke pass for this documentation.
```

### 29. docs/dev-bridge/live-rendering.md — Native snapshot feasibility decision (T1520) (baseline L110)

```text
- Existing `web_inspector_ops.rs::inspect` dispatches `with_webview` to the UI thread
  and borrows Wry's native WKWebView handle. This is a plausible integration seam,
  not a new capture capability or permission grant.
- Public WebKit `WKWebView.h` declares `takeSnapshotWithConfiguration:completionHandler:`
  on macOS10.13+, returning an NSImage or NSError asynchronously. The installed SDK
  marks the view/completion UI-actor-bound. `WKSnapshotConfiguration.h` documents a
  rect contained within view bounds, width in points/device scaling, and optional
  `afterScreenUpdates` (10.15+, defaultYES). A future adapter must dispatch on the
  main thread, keep ownership valid until completion and avoid blocking that thread;
  use bounded acknowledgement, error/late-completion handling and atomic PNG publication.
- This targets the WebView viewport, not desktop/window chrome or a CSS-selector
  subtree. Converting DOM selector geometry to clipped/scaled native coordinates
  would need a separately reviewed contract. No offscreen/full-document/hidden-view
  guarantee follows from the header's **visible viewport** contract.
- Native WebKit rasterization may better match supported CSS/color/composited content
  than html2canvas, but canvas, video/protected media, color profiles, hidden/offscreen
  timing, scale and stalled-renderer results are **untested**. A snapshot still cannot
  prove live scenario progress, trusted input or every production artifact.
- A future experiment must bind the same caller/window/native identity, output path,
  method label and errors, with no desktop capture/TCC, show/focus or arbitrary native
  invoke expansion. An in-process API is not evidence of macOS permission behavior.
  Adding/expanding Objective-C completion/encoding support is outside this ticket.
  Do not silently fall back and label DOM reconstruction native; preserve failures
  and request any necessary accepted fallback under active smoke policy.
```

### 30. docs/dev-bridge/production.md — Production build (baseline L48)

```text
For full UI-driving production smoke, use the helper that launches the installed app binary with bridge env inherited. The explicit `PIVAN_SMOKE_BRIDGE=1` mode used by the helper enables full diagnostic control; it is not a singleton bypass. [Production admission](../git-workflows.md#production-singleton-admission-t1471) admits one runtime per user before bridge/runtime setup, without killing the existing app. Normal-admission regression smoke must also launch two disposable production processes without this flag and prove survivor usability; full-bridge smoke alone is not that evidence. An already-running T1441 overlap-enabled version does not participate; source smoke is not installed-adoption proof. Release builds ignore `PIVAN_WORKSPACE_ROOT` as a live workspace fallback, so the helper uses that variable only as smoke input: it writes an isolated persisted `workspace.json` under a temporary HOME before launch. If you need to exercise `/Applications/Pivan.app` instead of the default `$HOME/Applications/Pivan.app`, pass `PIVAN_PROD_APP_PATH=/Applications/Pivan.app` explicitly:
```

### 31. docs/dev-bridge/session-fixtures.md — Text-stream measurement smoke (T1626) (baseline L16)

```text
| Send                                                         | Gates (in order)                                                                                                                                      | Expect                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `measurement-text`                                           | `text-first`, `text-end`                                                                                                                              | Active timing before First, numeric Live after the delta, retained text facts after close; no Last and no empty measurements group. Live is text-only; Indicators Output uses text plus arguments from matched receipt intervals.                                                                                                                                              |
| `measurement-short` (fresh session)                          | none                                                                                                                                                  | Same-burst start/delta/end: a single burst is always unavailable, regardless of end delay.                                                                                                                                                                                                                                                                                     |
| `measurement-interrupt`, then Stop                           | optionally `interrupt-second` first                                                                                                                   | The unfinished block never replaces completed text facts or adds a successful text rate; reliable cancelled output does count toward Output.                                                                                                                                                                                                                                   |
| `measurement-output` (T1656)                                 | `output-first`, `output-text`, `output-text-end`, `output-thinking`, `output-arguments`, `output-arguments-end`, `output-second`, `output-second-end` | Unequal text/argument intervals, sparse thinking, one unmeasurable block; end gates show excluded tail time; unrelated provider usage and repeated finals add nothing. Recompute Output from the DEV-only `data-output-tokens`/`data-output-receipt-ms`/`data-output-sampled-at` on `.cockpit-call-statistics` (absent in production); the pair stays stable between receipts. |
| `measurement-recovery` (T1664)                               | `recovery-decrease` (Output unavailable), `recovery-next`, `recovery-arguments`, `recovery-end`, `recovery-text`, `recovery-text-end`                 | A new bounded partial epoch on the same connection; the synthetic token estimate drops from three (`establis`) to one (`establish`). Never count the discarded span.                                                                                                                                                                                                           |
| `measurement-claude-incremental` (T1755)                     | `claude-first`, `claude-second`, `claude-end`, `claude-tool`                                                                                          | Text-only Live/First, a real stream interval, confirmed tool precedence. **Without upstream source facts, Output stays `—`** (`rateBasis: generationUnavailable`, T1789).                                                                                                                                                                                                      |
| `measurement-claude-burst` (fresh session)                   | none                                                                                                                                                  | One stdout write: Calls increments, Output stays `—`, no decode pair; a sub-two-second stream has no legend row.                                                                                                                                                                                                                                                               |
| `measurement-claude-unknown`                                 | `claude-first`, `claude-second`, `claude-end`                                                                                                         | Provider identity omitted: `rateBasis: unknown`, Output unavailable, no guess from the model label.                                                                                                                                                                                                                                                                            |
| `measurement-zero`                                           | `zero-second`                                                                                                                                         | Non-Claude `a` then `b` (one token each): known `0 tok/s`, distinct from unavailability.                                                                                                                                                                                                                                                                                       |
| `measurement-claude-source-replay` / `-source-batch` (T1789) | none                                                                                                                                                  | Replays (or batches) synthetic/sanitized `workspace.parent/upstream-observations.jsonl` records (`nativeReceivedMs`, `event`); native source pairs and Output must match independently computed sums in both modes. Never copy operator sessions or credentials.                                                                                                               |
```

### 32. docs/dev-bridge/session-fixtures.md — Indicators widget evidence fixture (baseline L54)

```text
**`pi-fidelity` widget evidence (T1728).** The `widget-evidence` scenario persists twelve file reads, twelve distinct-generation context reads, twelve large non-read results and twelve failed calls with synthetic timing. Click each Indicators wrench and inspect its destination prompt and source-file pointers. `widget-evidence-live` keeps the session active for click-time checks before history refresh. The fixture runs no tools, publishes nothing and contacts no provider. Resume the source to exercise physical-line history, and a destination to check source-task inference isolation.
```

### 33. docs/execution-time-evidence.md — Migrated records use ordinary v1 timing (T1182) (baseline L15)

```text
The selected workspace's 41 completed schema2/3 records were converted through a
separate reviewed data PR before retiring the historical display/timing DTOs.
Full byte-exact preimages and an input/output manifest remain outside live task
discovery under `archives/kanban/T1182/`. There is no runtime migration or second
analytics path. Other unsupported records retain metadata warnings and strict
write/execution refusal; archive files are never loaded as current authority.
```

### 34. docs/execution-time-evidence.md — Migrated records use ordinary v1 timing (T1182) (baseline L22)

```text
Ordinary v1 completion uses the latest valid Done transition by RFC3339 instant
before lazy trace fallback. Stored starts, transitions, PRs and running/blocked
scheduler claims were preserved, including failed CI. T1107's previously excluded
stored start now contributes its explicitly approved 45h57m59s sample. Missing,
invalid or inverted starts remain exclusions; completion bars, future-date guards,
units and the five-sample floor are unchanged. Per-task details use the same path.
Timing is not validation, closure, ownership, launch or deletion authority.
```

### 35. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L51)

```text
Per-feature enforcement (task that introduced it in brackets):
```

### 36. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L53)

```text
**Session (T0991):** real-config session domain/application type/barrel rejection probes and
valid pure DTO/domain controls. Every session event adapter and application owner is
covered by the event-only rule. Approved pure-shared leaves inherit ambient-effect
and React/JSX restrictions directly from the checked inventory; no blanket exemption
was added. The old response complexity hotspot was removed after separating state
projection. See [session workflows](session-event-workflows.md) for exact ownership.
```

### 37. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L60)

```text
**Interaction (T0993):** inward type/barrel and private-import rejection with valid
shared/domain controls. Relocated UI/hooks/state keep A13–A15/transport/view-handle
checks; image attachment preparation retains its old non-React helper restriction.
ActivityFeed/PiActivityEntry retain the same exact-file complexity baseline at their
new locations, with no threshold increase or directory-wide exception. Shared pure
activity/model contracts inherit ambient-effect and React/JSX checks.
```

### 38. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L67)

```text
**Kanban (T0995):** real-config application outward/type-import rejection, event-only
ready/start/successor reconciliation controls and relocated UI raw-transport probes.
Feature model helpers retain their previous non-React/JSX restrictions without claiming
ambient-effect purity. Shared schema contracts are pure leaves; native admission wrappers
remain platform services. See [Kanban workflows](kanban-workflows.md).
```

### 39. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L73)

```text
**Workspace (T0997):** domain/application type/barrel rejection and valid narrow
route/capability controls. Workspace UI/state/models retain previous transport,
A13–A15, view-handle and non-React restrictions. The exact relocated
`app/events/fileWatcher.ts` retains whole-file fact-only enforcement. Shared epic
colours and task identity inherit pure-shared effect restrictions; no thresholds
or directory exclusions were weakened. See [Workspace browsing](workspace-browsing.md).
```

### 40. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L80)

```text
**Editor (T0998):** domain/application/private-IO rejection with valid command/model
controls. Moved shared UI keeps component-export and raw-transport guards; shared
rendering keeps non-React/JSX restrictions. Shared tab DTOs, document parsers and
path/edit-window models inherit inward/ambient-effect checks. The editor public graph
has no reverse dependency on its feature consumers. See [Editor documents](editor-documents.md).
```

### 41. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L86)

```text
**Monitoring (T1001):** domain/application type/re-export/private-import rejection
and valid shared-wire/pure-projection controls. Moved UI/hooks/state retain existing
transport, A13–A15 and component-export checks; monitoring domain gains inward and
ambient-effect checks rather than merely retaining the former non-React rule.
Native services remain platform adapters. Exact T1003 shell/platform/shared edges
are inventoried, not blanket exclusions. See [Monitoring workflows](monitoring-workflows.md).
```

### 42. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L93)

```text
**Preferences (T1002):** domain/application outward/type/re-export/browser rejection
and valid shared-diagnostic controls, plus private workflow and relocated UI transport
probes. Pure memory/payload helpers gain inward enforcement; Settings/About/indicators
retain existing UI rules. Browser sampling/instrumentation remains explicitly outer,
not falsely classified pure. See [Preferences and diagnostics](preferences-diagnostics.md).
```

### 43. docs/frontend-lint-enforcement.md — Resolved feature ownership (T0977) (baseline L99)

```text
**Public entrypoints (T1019):** no unused public-entrypoint or owner-dependency permissions. The inventory
suite requires a foreign production consumer for every admitted public module and
exact equality between declared and resolved feature dependencies. Real-config probes
reject each retired module through type/value imports, type/value re-exports, import
types, lazy imports and normalized extension/index paths; positive direct view/provider
and Start-intent controls remain. Tests may still access feature internals without
making them public. See [public contracts](frontend-public-contracts.md) for rationale.
```

### 44. docs/frontend-lint-enforcement.md — External-event ownership (T875) (baseline L232)

```text
Source measurement on `ca1171ff566800bc674abe8c115882fcda1bfd59` found one required
local remediation: `useDevBridge.captureSelfScreenshot` now delegates transport
to `writeSelfScreenshot` in the existing `services/devBridgeEvents.ts` owner.
DOM capture stays in the hook; command, payload, result, rejection and loading
behavior are preserved. Contract tests and live `capture-self` smoke cover this
path. Source lint needs no exceptions or broad refactor deferrals for these
boundaries. No new tooling module or production dead-code exclusion was added.
```

### 45. docs/frontend-lint-enforcement.md — T873 incremental candidate measurement (baseline L242)

```text
Measured with installed ESLint 10 / typescript-eslint 8 / SonarJS 4 against base
`3cc84279375be90faaf349056b37015be21a2a56` plus the custom-rule repair. ESLint read
492 source/test files; candidate rules applied to production TS/TSX only, with
`src/__tests__/` excluded. Each candidate used `error` and default options.
No existing thresholds or hotspot overrides were raised.
```

### 46. docs/frontend-lint-enforcement.md — T873 incremental candidate measurement (baseline L248)

```text
| Candidate                           | Findings | Decision and review                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sonarjs/no-inverted-boolean-check` |        0 | Enable: makes negated equality checks explicit; focused rejected/accepted fixtures verify actual enforcement, not only configuration.                                                                                                                                                                                     |
| `sonarjs/no-element-overwrite`      |        0 | Enable: catches consecutive repeated collection keys/indices, a plausible copy/paste data-loss bug; positive/negative fixtures verify it.                                                                                                                                                                                 |
| `no-promise-executor-return`        |        2 | Defer: both are intentional timer scheduling expressions whose timer IDs are ignored, not failed Promise resolution. `useCommitAndPushAction.ts:52` (`handleCommitAndPushAll`) and `useDevBridge.ts:33` (`sleep`). Braced callbacks could remove the style findings in a future focused change; no behavior defect found. |
| `no-template-curly-in-string`       |        6 | Reject for this repo-wide pass: intentional shell interpolation text at `pivanToolBoundaryGuard.ts:572` (two), `:587`, and `kanbanDispatcherPrompt.ts:35`, `:51`, `:106`. These are literal command/prompt placeholders, not missed JS interpolation.                                                                     |
| `sonarjs/no-identical-functions`    |        1 | Defer: `CockpitGeneralWidgets.tsx:36` (`LongestToolCallBody`) repeats `LargestToolResultBody` at line 21. True duplicated JSX, no broken ownership or runtime defect established. A focused shared-body extraction could reduce duplication, but is not necessary to repair architecture enforcement.                     |
| `sonarjs/no-nested-switch`          |        0 | Defer: blanket syntax restriction without a demonstrated defect or maintainability benefit in current source.                                                                                                                                                                                                             |
```

### 47. docs/frontend-lint-enforcement.md — T873 incremental candidate measurement (baseline L257)

```text
Zero findings does not establish universal absence of noise. The two enabled
rules have focused controls, no baseline suppressions and no remediation cost.
T873 itself needed no runtime source changes or app-window screenshot. T875 adds
real forbidden/allowed ESLint probes plus clean source lint and live screenshot
transport smoke for its local remediation. Revert the scoped config/tooling/test
change to roll back enforcement; no migration is involved.
```

### 48. docs/frontend-reset-recovery.md — Attachment boundary (baseline L80)

```text
The attachment also reads the handle-owned confirmed tool-boundary guard value
(T1486). It does not publish an enabled default: an existing off worker stays off,
whereas an actual native Start/Resume creates a new enabled config. This value is
transient session state, never checkpoint/localStorage data.
```

### 49. docs/frontend-reset-recovery.md — Attachment boundary (baseline L90)

```text
The native adapter reads correlated `get_state`, optional `get_session_stats`, then
`get_entries`. Matching stats hydrate Cost/cache after path restoration completes,
before releasing newer buffered events. Missing or foreign stats remain unavailable
and diagnosed; valid zero remains zero. Ordinary matching refreshes continue.
The existing native measurement owner supplies a read-only numeric projection at the
original-entry cut, serialized in measurement → recovery lock order without IO or
accumulator/sequence mutation. It neither recounts attempts nor reloads saved metadata.
Native measurement generations fence timing baselines across same-path identity changes.
Current confirmed phases resume at attachment time, never at the saved wall-clock
boundary. No reset-gap duration is charged to any phase. T1527 separately restores validated
numeric phase coverage on explicit Resume/reconnect across native restart through
`session-timing/v1/`; it does not broaden this checkpoint's navigation lifetime.
An additive numeric observed/durable-restored marker distinguishes unavailable coverage
and avoids applying saved timing twice after this same-native attachment. Durable
snapshots never preserve pending Idle or open clock boundaries. Identity replacement
starts a fresh live epoch and only that exact saved identity may restore prior totals.
See [timing coverage and Unknown](response-measurements.md#current-connection-exclusive-timing-totals-t1292).
```

### 50. docs/gotchas.md — Local-full root isolation from GUI Pi sessions (baseline L33)

```text
**Fix pattern:** Do not document a caller-side `env -u PIVAN_WORKSPACE_ROOT -u PIVAN_REPOSITORIES_ROOT -u PIVAN_WORKTREE_ROOT npm run ci:local-full` wrapper as the normal path. Treat manual unsetting only as a diagnostic comparison. First confirm the branch includes T690-era local-full sanitation and rerun the targeted failing test under task-local sentinel roots; if the canonical command still fails from current source, fix the local-full/test/root-resolution owner instead of requiring every caller to scrub their environment.
```

### 51. docs/gotchas.md — Editor cursor jumps to top on every keystroke (baseline L84)

```text
**Fix pattern** (applied in T097):
```

### 52. docs/response-measurements.md — Shared response delivery indicators (T1203) (baseline L3)

```text
Session's CLI status bar retains `ResponseMeasurementIndicators` beside its left
status label and `SessionIndicatorSet` on the right, with unchanged model/settings,
context, turns, cost and Elapsed interactions. Cockpit Indicators (formerly General)
now has compact statistics with a timing donut/legend, not the former live-status row. Its `general`
tab identity and widget grid/inspection are unchanged. Cockpit consumes originating
RPC-session selectors; it never ingests or owns measurements.
```

### 53. docs/response-measurements.md — Hint and detail presentation (T1530) (baseline L12)

```text
Incidental hover hints are short authored explanations, not clipped definitions.
Indicators retains concise metric/timing hints, but no Measurement details or Timing
details disclosure or replacement help control (T1538). Measurement definitions and
coverage remain documented below.
Response delivery chips similarly open their full definition deliberately, retaining
live BPE versus final provider-usage distinctions and the full execution identity.
No calculation, eligibility, refresh, saved/current-connection lifetime or unavailable
versus zero semantics change. Numeric updates do not announce help on every tick.
```

### 54. docs/response-measurements.md — Observations, not provider benchmarks (baseline L23)

```text
- Native stdout reads timestamp arriving bytes with `Instant`, before JSONL
  parsing, tokenization, tool-preview accumulation or frontend batching. All records
  already available in one underlying read share that receipt; a fragmented record
  uses its final bytes' receipt. Local work between buffered lines is not delivery time.
  The selected Pi runtime (verified on 1.5.0)
  emits `turn_start` before request preparation; this is the observation start.
  Assistant `message_start` may occur only when provider streaming starts and is
  used for correlation, **not** to discard first-output wait.
- `Live N tok/s` counts only matching `text_delta` text using offline
  cl100k BPE (`tiktoken-rs` 0.7, MIT). Its bundled vocabulary requires no runtime
  downloads. Different model tokenizers, hidden reasoning and fixed-block boundaries
  mean this is an approximation, never an exact provider token counter. Only one
  UTF-8-safe 4096-byte block is retokenized; sealed blocks retain counts, not content.
  The recent window is five seconds of eligible output time with 100ms cumulative-count
  buckets (at most 53 samples including the baseline). Matching `text_start` opens timing;
  `text_end` closes it on the same native receipt clock. Time before the first chunk and
  within-block silence count; gaps between blocks, thinking and tool arguments/execution do not.
  Block indices prevent overlap/repeated boundaries from adding time. Missing, unmatched or
  backwards boundaries invalidate the text estimate rather than infer an interval.
  While eligible output is active, silence ages/decays the numerator; neither
  final provider usage nor repeated accumulated tool previews enter it. The Session
  CLI shows Live only when this numeric estimate is available, including valid or
  rounded zero during silence; it never shows an empty `Live —` chip.
- No Last chip, disclosure or empty slot is projected (T1641), even when numeric
  Live is unavailable. Completed text token counts and matching positive text
  start/end intervals remain collected independently for compatible saved-summary
  recovery, not the corrected Indicators Output denominator. Initial wait before
  text_start, thinking and tools are excluded from Live; text-start-to-first-chunk
  wait is included. Provider-combined output is never substituted. Thinking-only attempts provide neither a text rate nor a
  First sample; tool arguments can establish First without text throughput.
  Wait and First remain independent. The last-output receipt remains an internal
  fact; no Gap badge or tooltip is projected either. A group with no current labels
  or valid execution timer renders nothing; execution-only groups retain Executing.
- `Wait` grows through thinking until the first supported nonempty text/tool-argument
  delta; `First` then freezes. Thinking and empty starts do not count. The retained last-output time remains available to the
  completed measurement model but is not presented as a live gap. Receipt-calibrated
  frontend display ages add to native relative offsets, never subtract epochs from
  native clocks. Backwards or greater-than-60-second extrapolation is unavailable
  until new facts. This conservative suspension bound is not a provider timeout.
- Tools, retry backoff, questions and compaction invalidate the active observation.
  Only a credible subsequent `turn_start` restarts it. Tools/Retrying/Compacting
  replace current rates, not a fabricated zero. Generic retry is not rate limiting;
  the existing native diagnostic classifier supplies the explicit rate-limit flag.
```

### 55. docs/response-measurements.md — Numbers-only session statistics (T1223) (baseline L144)

```text
**Layout.** Indicators (not the compact Session status bar) shows metrics in compact three-column tracks: Cost/Cache hit/Calls, then Avg first/Output/Nohup calls (T1534), then optional Compactions and Operator replies (sharing a row when they fit). A coordinated timing region centers reported Total in a five-category donut with the legend Model wait → Model stream → Tool execute → Operator wait → Unknown (T1495/T1611). Regions sit side by side when wide and reflow as whole regions when narrow; values stay on one line. Operator wait appears only in timing. Total first, Response, measurement-coverage counts, pending annotations and Retries/Failures are collected but not rendered. Short hints are available on pointer/focus, without per-tick announcements or a storage-status caption.
```

### 56. docs/response-measurements.md — Numbers-only session statistics (T1223) (baseline L152)

```text
**Output basis.** For **Claude Code**, the pinned producer stamps each upstream SSE chunk on receipt (`streamTiming: { basis: anthropicSse, receivedMs }`), so identified text/tool streams can give an **approximate upstream-stream rate** (`upstreamChunks`); without these facts Output is `—` (T1789). **Other identified providers** use native chunk receipts (`nativeChunks`). Missing or uncorrelated provider identity is `unknown` and unavailable. The basis is `modelOutput.rateBasis` (`upstreamStream`, `nativeDelivery`, `generationUnavailable`, `unknown`), decided from the identified assistant start and validated source facts, never from labels or plausibility; a basis change starts a fresh, explicitly partial epoch without resetting Calls, First or Live.
```

### 57. docs/response-measurements.md — Numbers-only session statistics (T1223) (baseline L158)

```text
**Persistence.** Native `response-measurements/v1/` holds versioned atomic numeric snapshots keyed by a SHA-256 of transcript path, workspace and session-header ID. Text-only rates use envelope v3 in `<identity-hash>.text.json` (T1626); the legacy `<identity-hash>.json` is left unchanged and read only when the v3 file is absent. Corrupt or unsupported data stays unavailable and is never overwritten. Only explicit saved-session associations restore snapshots, after validating paths, schema, bounds and consistency; unsaved sessions get no invented history. One native worker serializes restore and coalesced writes; epoch checks reject stale restores, and a pending attempt saved at shutdown becomes incomplete on reopen. New/switch/fork identities stay isolated; clearing activity keeps statistics; deleting a provider session leaves no reconstructed summary. All counts are observations since collection began.
```

### 58. docs/response-measurements.md — Recorded Nohup calls (T1534) (baseline L177)

```text
Full-session coverage is always unknown: saved activity is a bounded tail with no
completeness flag. The concise hint states this, including unavailable inputs when
present. A positive number is the known available match count; no proven match with
unknown inputs renders `—`, while known empty available activity renders `0`.
Missing selected-session data also renders `—`. Only a positive count is a native
button: it explicitly inspects the most recent proven exact ID through existing AI
Trace. Previous/Next stays unfiltered; new activity never pins automatically.
Session/path/history-generation guards reject obsolete gestures. No replacement
Measurement details UI is introduced after T1538.
```

### 59. docs/response-measurements.md — Session-wide cache hit rate (T1320) (baseline L204)

```text
Usage is one transient Redux session fact, independent of display-activity clearing
and native call-statistics retention. Pi session ID/path checks reject known foreign
stats; the native stats adapter preserves Pi identity separately from the outer
RPC transport identity (T1329). Identity changes and disconnect clear availability
until matching stats arrive. The Redux path guard also rejects a late old-path callback after a resume
path update. Workflow disposal prevents late publication. Older/missing usage stays
unavailable rather than fabricating zero or deriving cache counts from cost.
```

### 60. docs/response-measurements.md — Current-connection exclusive timing totals (T1292) (baseline L288)

```text
- Idle counts completed connected operator waits only (T1305). Initial connection
  readiness is excluded. Settlement/abort starts a pending between-run wait, committed
  once on the next canonical run. The user-input activity receipt records intent,
  not a correlated accepted RPC response, so it is not itself a completion boundary.
  An actual question commits only on its matching answer; replacement/unmatched answers
  discard pending portions. Confirmed tool overlap contributes tool time, not Idle.
  Current/open and final unanswered waits remain excluded even after disconnect/error.
  Silence and terminal errors are not idle evidence.
- Model wait includes known pre-output/post-response waits during an active run,
  explicit retry/backoff and compaction. Unknown progress pauses observed coverage.
- Raw compatible Model stream starts on nonempty text, visible thinking/tool arguments or a validated
  native first-output observation, and includes silent gaps until response end.
  Empty output-start metadata, tool preparation without output and history do not count.
- Tool execute uses confirmed execution receipts only. Parallel tools count one
  wall-clock union; exact duplicate starts/results and completed IDs cannot reopen it.
  Actual execution takes precedence over a question, then question wait takes
  precedence over compaction/ordinary model phases. Tool-output previews alone never
  establish execution, even though Session's existing liveness projection may use them.
```

### 61. docs/response-measurements.md — Current-connection exclusive timing totals (T1292) (baseline L307)

```text
Semantic boundaries settle the preceding known category once; Idle portions remain
bounded pending facts until explicit completion, never a projected live delta. A local
visibility-aware timing-only sampler projects other current live phases; it dispatches nothing.
Routine presentation refreshes have a 10-second minimum interval (T1604), independent of
fact collection, checkpoints and the separate Session response indicator clock. Parent/token
updates retain a leading deadline and latest trailing inputs. Phase transitions, each completed
LLM attempt (including calls inside an active run), confirmed tool completions, retries,
terminal boundaries and identity replacement refresh immediately. Active pointer/focus disclosure
defers routine sampling until 10 seconds after dismissal; semantic boundaries still update it.
Hidden/offscreen views suspend timers and catch up once on return, without replaying ticks.
Hidden tabs continue known wall time without completing an open operator wait. Backwards/nonfinite clocks cannot create negative/NaN totals;
backwards boundaries discard uncertain live coverage rather than recounting it.
Disconnect discards pending Idle and settles/freeze-stops other extrapolation. Reconnect and actual saved-session path
replacement begin a fresh live epoch; explicit Resume restores validated prior numeric coverage
once without losing observations received during load. Initial path association, history reload,
transcript clear/trim preserve the current epoch. Normal settlement/abort stops model/tools, discards any
unanswered question and begins a fresh pending connected between-run wait; terminal
error discards pending Idle and is unmeasured until credible new facts.
```

### 62. docs/response-measurements.md — Current-connection exclusive timing totals (T1292) (baseline L326)

```text
Total and Session Elapsed share the complete applicable first-to-last credible activity
span (T1568), independent of the bounded restored display history. Native history computes
its additive range before the <=400-entry tail in the existing read pass, respecting the
selected branch and inclusive cutoff. Original wall-clock provenance excludes physical
line-number fallbacks. Invalid/reversed or ambiguous ranges and legacy missing companions
remain unavailable, never falsely session-wide. One Redux session owner preserves its start
across presentation clear, advances its end at accepted live activity boundaries, and rejects
obsolete identity/connection/request publications. A fresh RPC handle, frontend attachment
or explicit post-native-restart Resume reconstructs it from original history; full restart
still starts blank until explicit Resume. Formatting retains unbounded hours. This is an
activity wall span, not continuous uptime, provider work or a sum of measured phases. Cost keeps the existing snapshot and
two-decimal dollars. Phase totals recover from lightweight `session-timing/v1/` native
snapshots (T1527), separate from response-measurement statistics and Pi transcripts.
T1611 writes envelope v2 with an optional validated stream-only thinking/text/argument
split on the same identity/revision/cut; strict v1 remains readable as coarse-only history.
They are not historically backfilled and may differ from both this activity interval
and restored native call statistics. Exact canonical transcript/workspace/header identity,
live-handle observed association/epoch, per-read lease and on-disk revision checks fence
restore/writes. Unsupported, corrupt, oversized or unavailable storage is diagnosed,
not overwritten or treated as measured zero; normal session operation remains available.
New/forked identities do not inherit their parent's timing. The narrow
[same-native UI-reset exception](frontend-reset-recovery.md) retains only captured
numeric observations for matching RPC/path/native-generation identities. Semantic
changes and an independent one-second local capture cadence share the 250 ms coalescer;
this is not provider polling or a presentation/fact clock. Capture
settles an open known non-Idle segment only through its actual capture time; the
uncaptured/reset gap is excluded. Confirmed current phases restart at attachment,
including the union of current confirmed tools. Pending Idle portions remain pending
until matching explicit completion, never credited merely by reset/attachment.
A separate typed adapter coalesces semantic changes at a two-second leading window,
with one active non-Idle checkpoint per ten seconds so long phases need no token/render-tick
IO. Normal Resume and session close flush observed coverage before native departure.
Only numeric totals persist: no advancing boundary or unfinished Idle is reopened.
Process termination recovers the last completed durable checkpoint only; uncaptured tails,
offline/reset gaps and failed checkpoints remain uncovered. The same-native checkpoint
carries numeric coverage provenance to avoid double-adding the durable baseline; it
retains its existing matching pending-Idle behavior, unlike a native restart.
Cost/cache recover only from matching authoritative stats;
unavailable Cost remains unavailable rather than fabricated zero. The bases and partial
coverage are documented here; missing epochs render unavailable, measured zeros zero.
```

### 63. docs/response-measurements.md — Timing donut presentation (T1488) (baseline L374)

```text
Slices normalize the four observed durations (Model wait, Model stream, Tool execute,
Operator wait) plus **Unknown** to their displayed sum, not session activity Total (T1495/T1527/T1568).
For valid Total and known coverage, Unknown is `max(0, Total - sum(known))`.
It may include offline/unobserved intervals and is **not measured active work**.
Legacy/missing coverage shows known categories unavailable and all valid Total as Unknown.
Invalid attempted known components or Total leave Unknown unavailable; known overruns
are never shrunk to fit Total. Unknown is derived, not a fifth live phase or saved value. Idle includes completed connected
operator waits only; a pending wait never grows the Idle value or slice. The center keeps the reported Total and existing duration format.
Each actual positive arc offers its category, duration and normalized percentage on hover;
the corresponding focusable legend row offers the same disclosure and category meaning.
Escape, blur and pointer leave dismiss it. Numeric changes update a valid disclosure in place,
with values and shares from the same displayed sample. Category removal/unavailability,
session/connection identity replacement or anchor disconnection discards it; old data returning
never resurrects a dismissed disclosure. The brief pointer-transfer bridge remains intact.
Percentages use the displayed sum, not reported Total, with one decimal place and
`<0.1%` for positive shares below rounding precision. Rounding need not sum to 100%.
The chart's accessible description retains the measurement basis without per-tick live
announcements. Legend labels and values remain readable without color. Subtle boundaries
are bounded by adjacent arc lengths so they do not erase tiny slices; a single 100% ring
has no artificial boundary.
```

### 64. docs/response-measurements.md — Timing donut presentation (T1488) (baseline L395)

```text
Only complete valid components and a positive valid Total can show the muted note.
T1604 compares phase coverage at the accepted activity range's exact end, not at the
later UI clock. The cutoff must be at/after the current phase boundary and no later than
the sample time, with a complete valid range agreeing with Total. If it predates that
boundary, historical per-phase decomposition is unavailable: the accessible chart description
explicitly marks comparison unavailable until comparable evidence arrives. The UI never
invents an activity end, truncates measured totals or suppresses all running-session notes.
Live slice values may continue past the activity cutoff; their geometry and Unknown still
use the sampled full observations. The warning alone uses common-cutoff coverage. Frozen
legacy direct consumers without range provenance retain their existing comparison.
Both `abs(wait + stream + tool + idle + unknown - total) >= 60_000` milliseconds AND
`abs(wait + stream + tool + idle + unknown - total) / total > 0.02` must hold before display
rounding (T1500). Under 60 seconds and exactly 2% or below hide it, in either
direction. Exactly 60 seconds qualifies only above 2%; this is a discrepancy floor,
not a minimum session age. The note reports the unchanged absolute difference
duration and percentage; a just-above boundary may display 2.0%. A compact reserved
text row keeps note toggles from shifting the summary or following widgets: one
line in the side-by-side layout, two in the stacked layout.
The supplied 12m 53s / 5m 14s / 4m 50s breakdown with zero Idle versus 22m 45s Total
differs by 12s (~0.879%), so no note appears. With 1m 18s completed Idle, shares use
the four-category sum of 24m 15s and the note reports 1m 30s (6.6%); reported Total
stays 22m 45s. Measurements are never adjusted to fit the chart.
```

### 65. docs/response-measurements.md — Timing donut presentation (T1488) (baseline L418)

```text
T1567 omits every valid duration below raw 2,000ms from both legend and slices;
exactly 2,000ms remains eligible. Unknown is still derived from the full unfiltered
observations; hidden known time never becomes additional Unknown. Surviving durations
normalize to their displayed sum for arc, row and disclosure percentages. Reported
Total and the full-breakdown discrepancy predicate remain unchanged. Unavailable/invalid
values remain visible as unavailable, not zero. Durations without safe shares have no
invented percentage. All-filtered data leaves only the neutral ring and unchanged center Total. Positive
Idle alone with no positive remainder draws a real 100% slice. Incomplete/invalid supplied
components (including missing Idle) use a neutral ring; absent legacy coverage with valid
Total of at least two seconds draws a real 100% Unknown slice. All-zero displayed values use the neutral
ring. There are no minimum-angle slices. Adding the residual resolves positive deficits;
known overruns still use the unchanged absolute/relative discrepancy thresholds.
Zero/missing/invalid Total suppresses the percentage note, but valid
positive known components may still show relative shares. Unsafe derived geometry/ratios
fall back without changing measurements. Phase reconnect/reset and collection semantics remain unchanged; the timing-only presentation
cadence and disclosure continuity follow T1604 above. Display retention does not shorten Total.
```

### 66. docs/response-measurements.md — Estimated current-context composition (T1510) (baseline L454)

```text
Indicators places compact Context composition beside metrics and the original timing
region; they reflow together without changing the Session usage bar. It follows the selected
Cockpit RPC identity, including taskless sessions, not Sidebar task selection.
Every in-range numeric share uses **total model capacity** as denominator. Pi's
current `contextUsage.tokens` supplies occupied space; cumulative usage/cost never
does. Empty is capacity minus occupied space in the last validated observation.
T1515 retains that aggregate and its original sampling time during activity,
refresh, missing/null post-compaction usage, failure and timeout, with a genuine
read-unavailable warning and accessible region estimation description. T1557/T1593 keep
Stale and Updating in hidden accessible metadata only, without visible labels or routine
refresh header space. Never-known updating stays visibly Unavailable without an Updating suffix.
Retained Empty is the old sample's remainder, not a new measurement. Before any accepted sample, shares
remain unavailable, never fabricated 100% Empty. A confirmed consistent zero or
valid decrease replaces the old sample normally. Identity/model/capacity removal
or replacement and reconnect clear aggregates; hiding a matching consumer does not.
```

### 67. docs/response-measurements.md — Estimated current-context composition (T1510) (baseline L510)

```text
Context composition is a deterministic squarified treemap (T1519, which replaced a
donut) of the existing rounded capacity shares, without a visible heading. Positive
categories receive proportional rectangle areas with stable category colors and
thin separators; zero categories receive no invented area. T1567 ranks positive
projected shares, including Free, by descending value with canonical category ties.
Both tiles and the single-column legend retain the top four (T1745). The full-size
120px-wide treemap and 12px legend preserve readable values and accessible disclosures;
on constrained layouts the legend can use the available width below the chart. One fifth Other
category aggregates the remainder only above 0.1% of chart capacity; exactly 0.1%
is omitted, reserving its original area without a visible tile. Integer-tenths
comparison preserves that boundary. Visible shares are never renormalized or inflated.
Other retains a stable color and discloses its members' capacity shares. Labels use
attachments, Free and Unattributed. Missing loadout attribution remains accessible as
dash-valued metadata, not fabricated numeric weight or extra legend rows. Entirely
unavailable data uses one dash row and a neutral nonnumeric placeholder rather than fabricated Free.
Tiny tiles rely on the legend instead of crowded in-tile labels. The region retains
its accessible Context composition name; adjacent timing keeps its donut.
```

### 68. docs/response-measurements.md — Estimated current-context composition (T1510) (baseline L528)

```text
There is no visible Used summary or header (T1539). The region's
accessible description retains the concise estimated/partial qualifier, occupancy-scaling
meaning and true over-capacity occupancy; unavailable warnings and
overflow/loadout exceptions remain visible. There is no routine Updating row or its
layout footprint (T1593); freshness state, retained samples and refresh cadence are unaffected.
There is no visible Stale wording (T1557),
including no prefix on retained read failures; Read unavailable still communicates failure.
No replacement prominent caption is added.
Each positive tile and surviving legend row retains T1526's category disclosure with
the same one-decimal capacity share (or unknown dash). Surviving definition-list rows
remain keyboard-focusable chart equivalents; descriptions remain available without
hover, Escape dismisses the short tooltip, and changed samples dismiss old details,
including when a formerly positive row becomes hidden zero.
There is no persistent heuristic paragraph (removed by T1515); detailed heuristics
live here, not in a replacement tooltip. Timing's chart/legend uses intrinsic column sizing
beside context; constrained summaries reflow/stack without hiding values or changing
timing/counter/Session usage-bar semantics.
```

### 69. docs/sources-browser.md — Confirmed worktree removal (baseline L25)

```text
| File                           | Producer / protected effect                                                                                 |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `pivan-primary-sync.lock`      | PR merge helper's primary fast-forward sync.                                                                |
| `pivan-task-id-migration.lock` | Historical one-time task-ID migration across plan/apply/recover.                                            |
| `pivan-release-packaging.lock` | Evidenced T1536 append-open/flock release packaging operation; no maintained packaging-lock API is implied. |
| `pivan-creation-mutation.lock` | Canonical task creation/publication and native managed Git mutation.                                        |
```

### 70. docs/state-architecture.md — Pivan — State Architecture (baseline L3)

```text
**Date:** 2026-06-22
**Task:** T370 — compact state architecture guide
```

### 71. docs/state-architecture.md — Preference and diagnostic boundary (baseline L148)

```text
T1030's automatic workspace sync preference is a native-persisted value with one
`uiPrefs.workspaceAutoSync` projection (selected root, acknowledged snapshot,
request ID and apply/error facts). `workspaceAutoSyncThunks` owns IO; the shared
selector denies unresolved/applying/error/wrong-root state and combines the choice
with the dev safety gate. Async native get/set is not a reducer/localStorage write.
Request identities reject late results; switching roots cannot reuse another root's
choice. Settings, watcher and explicit Pi effects consume this same projection.
```

### 72. docs/state-architecture.md — Preference and diagnostic boundary (baseline L156)

```text
T1716's Claude Code enable choice has one app-wide native-persisted value and one
`uiPrefs.claudeCode` acknowledgment/request/operation/error projection. It is not
browser-persisted or workspace-scoped. Passive Settings reads return the native
lifetime's startup presence observation, not a new CLI/auth/catalog probe. Explicit
unavailable-only Recheck and confirmed revision-checked saves use typed thunk IO;
late replies cannot retire newer requests. Failed saves preserve the acknowledgment,
not phantom success. Toggle changes never express model/session/task UI intent.
```

### 73. docs/state-architecture.md — Preference and diagnostic boundary (baseline L164)

```text
T1569 cleanup expiration has one installation-wide `uiPrefs.cleanup` acknowledged
native policy/revision and request/operation/error projection. It is not browser-persisted
or scoped to the selected workspace. Typed service/thunk IO owns read/save; request
identity rejects stale reads, and an in-flight save excludes overlapping IO. A failed
save retains the last acknowledgment; a failed read exposes unavailable rather than
inventing saved defaults. Only incomplete unsaved field text is local. Settings mounts
perform a passive configuration read, never scheduler start/stop or cleanup. The helper
captures one immutable file snapshot at the next ordinary sweep admission.
```

### 74. docs/state-architecture.md — Feature eligibility boundary (baseline L182)

```text
Kanban eligibility is a pure read-only decision through
`features/kanban/domain/index.ts`, with a narrow TaskSummary projection in
`features/kanban/index.ts`. Board/detail/Start callers share this policy; it neither
owns Redux state nor replaces native admission. See
[feature boundaries](frontend-feature-boundaries.md) for the tested dependency graph,
real/replaced story boundary and successor owners. A13–A15 restrictions also route
through feature UI/hooks/state/event directories; domain cannot import the store.
```

### 75. docs/state-architecture.md — Feature eligibility boundary (baseline L190)

```text
Kanban Start/Resume sequencing now lives in `features/kanban/application/` behind
narrow capabilities. `features/kanban/state/kanbanThunks.ts` composes existing state
owners and translates user landing; `features/kanban/events/` never dispatches UI
intent. See [Kanban workflows](kanban-workflows.md) for failure ordering and the
operator-approved saved-HITL preservation fix. No new slice or persisted selection
is introduced.
```

### 76. docs/state-architecture.md — Workspace browsing boundary (baseline L222)

```text
`workspace.storageUsage` (T1512) is the sole transient frontend projection of
native measured-content-read-only storage snapshots and transport errors. The app-lifetime passive
reader rejects disposed/foreign/old-generation IO; panes only render it. Native
workspace lifetime, not React mounts or observation reads, owns scans and T1566's
scope-bound derived cache/lifecycle policy. Renderer state remains transient; no UI
refresh or persistence scheduler is introduced. Details:
[Files storage estimates](workspace-browsing.md#files-storage-estimates-t1512).
```

### 77. docs/state-architecture.md — Monitoring boundary (baseline L276)

```text
[Monitoring workflows](monitoring-workflows.md) owns the existing local Check,
and remote CI slices under `features/monitoring/state/`. T1573 retires the transient
network outage/recovery slice after removing its timer and badge; original failures
remain in Git/CI diagnostics rather than a global connectivity projection. Independent capability
lifetimes publish facts only; hooks own React/clock integration. The selected-workspace remote lifetime is independent of old active-request keys;
transport errors retain last-known receipt/time while projecting unavailable, and
workspace switches clear foreign facts. Git-private branch-health persistence owns
durable failures/history separately from task/scratch lifetime. Native schedulers
and local history remain authoritative. Repair confirmation/navigation remains user intent
composed with session-launch, never a snapshot effect.
```

### 78. docs/state-architecture.md — Same-native frontend reset (baseline L435)

```text
[T1393 frontend recovery](frontend-reset-recovery.md) is a narrow native-lifetime
exception, not general persistence: existing live identities, up to 20 recents/
positions and validated prior navigation can recover after a document replacement.
The app coordinator applies explicit prior intent through existing owners; ordinary
Pi/watcher events still cannot navigate. New user intent and current workspace
leases win. Sidebar/Files/rail tab intent uses the existing preference owner with
per-owner gesture generations, including away-and-back gestures; selection restores
before tab intent. Up to 64 bounded numeric timing observations recover only for
matching live RPC/path/native-generation identities. Open clock boundaries never
survive: uncaptured/reset gaps remain unmeasured and pending Idle is not completion.
This same-native checkpoint adds no disk/localStorage state or measurement accumulator.
A separate numeric timing sidecar (T1527) restores trustworthy saved-session coverage on
explicit Resume, not navigation; Unknown remains a derived session-activity-Total remainder.
No drafts or physical file tabs reopen, no replacement worker is
started, and full native restart remains blank. Recovery also suppresses automatic
naming and pre-reset publication/start effects; native authority stays unchanged.
```

### 79. docs/task-successors.md — Declare and start a chain (baseline L13)

```text
This is a field added to the full schema-v1 record, not a replacement for that record. Omit it at chain end; null, absolute paths, malformed references, missing tasks and cycles are rejected. Normal frontend/native/helper writes preserve it.
```

### 80. docs/task-successors.md — Declare and start a chain (baseline L17)

```text
An opted-in planner uses `pivan-harness task-start <absolute-created-task-path>` after its final creation sweep. This retains the existing immutable publication, directory-binding digest, cost attribution and autostart opt-in checks, adding a chain snapshot to the request. No second dialog is needed. Planner opt-out is not launch permission. The former `task-ready` command is retired (T1743); `task-start` is the only CLI handoff. Neither mode is coding-session authority. An already-started worker follows its current run contract, not a creator handoff to reauthorize itself. A missing creator channel alone does not determine worker authority: preserve the refusal, reconcile the exact existing session/current controls, and never fabricate channel evidence, clear claims or relaunch. Real Stop/Pause and execution gates remain binding.
```

### 81. docs/task-successors.md — Automatic completion (baseline L86)

```text
No per-task registration step is needed; the former `task-successor` CLI command is retired (T1743) and refuses without effects. Fresh compatible task runs receive a native session-bound channel. The successful canonical finalizer tail acknowledges completion only after dependent unblock/verification, dependent and predecessor progress sync, and predecessor lock removal. Authoritative Pi settlement then registers the approved current link automatically. Acknowledgment does not require rewriting the scheduler to succeeded: running/failed worker facts survive lifecycle completion. Native settlement, cancellation and scoped approval remain independent launch controls. Bare Done text, filesystem edits or an incomplete finalizer tail cannot trigger this path.
```

### 82. docs/task-successors.md — Retained outcomes and compatibility (baseline L123)

```text
The successor ledger retains legacy v1 edge/run evidence. New edges additionally bind declarations; old consent is not silently converted to changed-link approval. Legacy fresh-run channels now receive registration automatically, and legacy helper entry points remain readable. New session channels retain native operator-message and request/outcome evidence under app-owned `task-start-channels`. Limits are explicit: 128 edges, 256 successor runs, 256 **protected** session channels and 64 live messages/attempts per channel. Closed channel history no longer consumes a lifetime startup quota; the native storage policy below does not compact successor ledgers or delete startup claims.
```

### 83. docs/task-successors.md — Native channel retention and supported recovery (baseline L137)

```text
A native admission/preparation error now carries an invocation-bound definite-pre-spawn rejection. Normal Start records a failed preflight, retains its original run/session/error evidence and releases only the token acquired by that attempt. After correcting the error, the operator can use normal Start; no automatic retry occurs. Uncommitted operator requests may finish `skipped`, while consumed requests still cannot replay. Older/unrecognized errors, mismatched RPC identities and any post-launch error remain uncertain with exclusive claims intact; use exact-session Resume/reconciliation. No existing uncertain claim is cleared retroactively by this update.
```

### 84. docs/terminal-evidence.md — Attributed completion (T1229) (baseline L25)

```text
The internal terminal-state inspection (the `kanban-terminal-state` command was retired in T1743) is read-only structural inspection, not admission. Its
legacy `RESULT: close-eligible` spelling means supported saved representation only.
The finalizer does not call it. Frontend handoff records no longer classify prose or
require PR sentences/selectors. Unattended merging is retired. Bounded foreground CI observation and checked
foreground merge do not assess terminal reports; head/check/protection gates remain.
```

### 85. docs/terminal-evidence.md — Retired terminal evidence reports (T1743) (baseline L99)

```text
The optional `pivan-harness terminal-evidence` report protocol (record, validate,
activate, adopt, assess) and its internal modules were removed in T1743: no skill or
prompt used it, completion never depended on it, and only two closed historical tasks
carry `terminal-evidence.json` / `terminal-readiness.json`. Those files remain readable
as plain history; nothing reads or acts on them. Record validation, smoke and delivery
evidence in the task trace and PR instead. The command now refuses without effects.
```

### 86. docs/tool-boundary-guard.md — Modes and session ownership (baseline L31)

```text
- **Baseline:** current legacy enforcement and existing Bash delegate. T0214 narrows
  the two data/reader false positives described below; no mode rollout is implied.
- **Shadow:** legacy enforcement only; new decisions are advisory. At most 500
  comparisons per session, with bounded aggregate reason/matrix entries in local
  Pi history. No raw command/input/environment is added by comparison reporting.
  Parser loading/limit errors or comparison overhead above 250ms stop comparison
  only, never protection. Existing origin diagnostics are unchanged.
- **Strict:** supported/permitted decisions only, plus existing independent legacy
  denials. Unknown, parser/config/context errors and forbidden targets deny. A
  malformed/missing config cannot silently downgrade an already-strict instance.
  Unknown mode/config cannot turn protection off. A real explicit valid baseline
  update is required to revert; neither a failed check nor legacy allow is fallback.
```

### 87. docs/tool-boundary-guard.md — Local historical replay (baseline L197)

```text
The manifest declares one exact `sourceRoot`, basename-only JSONL `sources` with
`sample`/`holdout` partitions, `baselineVersion`, `proposedVersion`, and optional
`maxCalls`. Optional per-source `byteLimit` freezes a metadata-selected read prefix
before loading bodies (at most 8MiB). Optional `baselineRoots` requires explicit context provenance:
`recorded-contemporaneous` or `declared-reconstruction-not-contemporaneous`.
Never invent contemporaneous roots from today's configuration. The replay uses the
current legacy comparator (now T0214), not frozen b60c85b4 bytes: label newly produced
reports with the actual source revision/behavior. Historical reports are unchanged. Missing baseline
inputs are reported unreplayable; a declared reconstruction is conditional only.
```

### 88. docs/tool-boundary-guard.md — Source-dev nonvisual smoke (baseline L241)

```text
Pass resolved paths as argv: focused mode intentionally scrubs inherited task routing.
The smoke loads native-materialized siblings outside source node_modules into the
pinned real SDK, exercises registered hooks and actual benign Bash, reviews bounded
shadow aggregates, then verifies strict/error/refusal/off/warming/explicit rollback.
It does not contact a provider, create a real task worker, or launch/restart the
operator app. Keep live shadow within the task's three-session/500-call authorization.
`scripts/check-tool-boundary-roots.mjs <fresh-native-export> <new-report>` separately
exercises inert registered root regressions plus T0214 trace/guidance and T0219 stdin trace preflight
positives, defensive refusals and independent strict-unknown refusal, without
executing Bash or enabling shadow comparison. This does not consume or extend the bounded live-shadow workload.
Screenshot: not applicable—nonvisual runtime behavior; retain actual logs/hashes,
limits and failures. This layer does not certify an installed app or GUI presentation.
```

### 89. docs/web-inspector-cli.md — Single inactive snapshot archive (baseline L109)

```text
`capture --mode snapshot` uses the same explicit PID, fresh output directory,
opt-in, cohort, permissions, exclusion, focus, resources and default cleanup. It
selects Memory and JavaScript Allocations, acknowledges inactive recording,
presses the public camera **once**, observes for up to **60 seconds** for a completed
public snapshot row, then reattaches the Timelines view via public tabs to refresh
its Export button, waits up to the ordinary **8 seconds** for Export readiness and
rechecks inactivity. Both waits remain within the unchanged overall capture
budget (default 120 seconds); cancellation/resource checks still run, including
after native observation returns. A late acknowledgment cannot override those
limits. Timeout codes distinguish `inactive-snapshot-completion-timeout` from
`inactive-snapshot-export-readiness-timeout`; neither means the native work did
not run, and neither permits another camera request. Ordinary UI acknowledgments
keep their eight-second limit. It never starts/resumes recording or requests allocation tracking.
Cleanup still acknowledges inactivity, restores configuration, revokes and
acknowledges detach. Native snapshots may collect/allocate; dispatched native
work cannot be cancelled by a CLI cancellation request or Inspector revocation.
An empty isolated success does not qualify an already-large production heap.
The longer completion observation and specific timeout diagnostics have portable
regression coverage. T1368 also qualified development and release archive/cleanup
on the supported Safari/macOS pair: one camera and one archived snapshot each,
with stop/configuration restore/native revocation/detach acknowledged. Development
and release exports were 59,239,903 and 4,798,513 bytes respectively; separate bounded
offline analysis validated their graph structures. Neither native case required
more than eight seconds before export, so they do not retrospectively identify
the earlier generic timeout's failed predicate. Slow-completion behavior is proved
by deterministic delayed-acknowledgment tests, not a claimed native reproduction.
These are capture mechanics, not production-heap safety or a memory-growth repair.
```

### 90. docs/web-inspector-cli.md — Maintainers and proof (baseline L316)

```text
T1035 exercised real CLI-driven release and development exports on the version
pair above: selected A3/B6/C9, nine native graphs, two declared pauses, preserved
prior graph hashes and stable app/WebContent cohorts. Development completed all
stop/configuration-restore/revocation/detach acknowledgments in 42.7 seconds.
An earlier release cleanup race was retained as incomplete and independently
rechecked without another snapshot; its fix has a regression test. Task-local
manifests retain exact hashes, source fingerprints and process-stop evidence.
No production leak, installed-app release or historical retainer result is claimed.
```

### 91. docs/web-inspector-cli.md — Maintainers and proof (baseline L325)

```text
T1239 additionally qualified Memory-only capture on the same Safari/macOS pair:
actual disposable development/release exports contained 31/30 in-window Memory
samples over approximately 15 seconds, one excluded leading sample each, no heap
records/requests, and successful stop/restore/revocation/detach. Both builds also
refused capture before native opt-in and completed cooperative cancellation during
recording without forcing an export. Incidental network/script/frame records were
present despite disabled corresponding selectable instruments and are counted,
not disclosed in summaries. The first strict-parser refusal is retained separately
from corrected-source captures; a prior heap-mode focus refusal likewise remains
historical evidence. These fixtures prove capture mechanics, not the safety of
profiling an already-high-memory production process or prevention of its growth.
```

### 92. docs/web-inspector-cli.md — Maintainers and proof (baseline L337)

```text
The subsequent modal-independent native bridge was qualified separately at
`5c40f667f9738322f710e314903237be9eadea18` on isolated development and release
builds. About was closed before admission and stayed closed through capture and
cleanup. The CLI refused default-off capture; the native bridge refused
stale-identity and unknown-field requests. Rejected mutations left enabled state
unchanged. Memory-only exports
contained 31/30 in-window samples, no explicit heap requests, and complete
stop/restore/revocation/detach. Both cooperative cancellation scenarios produced
no export and acknowledged all cleanup, followed by separate native disabled
readback. Release smoke included a populated synthetic document. Owned fixtures
were stopped. This qualifies the automation path, not a production memory fix or
permission to update/restart the installed app.
```

### 93. docs/web-inspector-memory-capture.md — Verified capture evidence (T1034) (baseline L99)

```text
T1034 demonstrated operator-assisted release Memory/heap capture and public
snapshot comparison on Safari/macOS 26.6.2. T1035/T1239/T1368 subsequently qualified
CLI heap, Memory-only and inactive-snapshot modes on that version pair, with
portable contracts and separate native acceptance. Detailed CLI behavior and
known incomplete-cleanup cases remain in [the specialist reference](web-inspector-cli.md#maintainers-and-proof).
These are historical capability checks, not current-version or production-recovery proof.
```

### 94. docs/workspace-artifacts.md — Deliberate migration (baseline L56)

```text
For each explicitly selected file, record original relative path, destination,
size and SHA-256; verify originals, copy exclusively into the canonical selected
workspace, then verify the destination before removing any tracked original in a
feature PR. Identical destinations may be reused; collisions/changed bytes stop.
For the explicitly authorized paired selected-workspace migration (T1717/T1718),
hash-verified primary-workspace copies, preserved Git history and documented recovery
replace the independent-backup prerequisite; independent backup is optional. Preserve
source/recovery data until local copies and Git recovery are verified. This is not
a waiver of other copy, integrity, ownership or explicit safety obligations. Never
rewrite Git history or recursively sweep epics. Rollback restores pointers
deliberately and never deletes retained local/cloud copies.
```

### 95. docs/workspace-artifacts.md — New attachment integrity (baseline L106)

```text
Submitted guided Create images are therefore temporary evidence, not retained artifacts (T1738);
nothing else in the T1717 artifact rule changes. Genuine retained attachments, existing artifact copies and historical links remain
unchanged; no migration or cleanup is implied.
```
