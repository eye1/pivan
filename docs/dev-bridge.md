# Pivan — Bridge and Screenshot Smoke Tests

The bridge is Pivan's local HTTP control surface for development smoke tests. It lets scripts drive a live Tauri app, inspect state/DOM, set up UI state, and request app-owned screenshots without manual clicking.

Use this file as the bridge/smoke quick reference. Use the source scripts for exact, high-churn syntax:

- `scripts/dev_bridge.sh` — CLI wrapper for bridge commands.
- `scripts/capture_app_window.sh` — production-owned screenshot capture helper.
- `scripts/smoke_pi_bridge.sh` — minimal Pi/cockpit smoke helper.
- `scripts/launch_prod_smoke_bridge.sh` — full production bridge opt-in helper.
- `src-tauri/src/dev_bridge.rs` — backend bridge modes, command result envelope, and capture endpoint.

The bridge is local and opt-in:

- Binds only to `127.0.0.1`.
- Dev builds enable the full bridge by default; disable with `PIVAN_DEV_BRIDGE=0`.
- Production builds expose a narrow capture-only endpoint by default so the app can write in-app self-snapshot screenshots without macOS Screen Recording.
- Full production UI-driving commands require the explicit smoke/test opt-in `PIVAN_SMOKE_BRIDGE=1`; production/release builds ignore the generic `PIVAN_DEV_BRIDGE` flag for full control.
- Production capture-only mode accepts `capture-self`, `memory-diagnostic-export`, native `web-inspector-status` / `web-inspector-revoke` (see below), plus the narrow `ui-profiler-enable`, `ui-profiler-summary`, `ui-profiler-reset`, and `ui-profiler-disable` diagnostics. These commands do not drive UI intent; screenshots render current DOM state, the memory export only reads bounded diagnostics, and profiler commands only toggle/fetch the bounded in-memory UI-blocking profiler.
- Ports come from `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_SMOKE_BRIDGE_PORT`, `PIVAN_CAPTURE_BRIDGE_PORT`, or `PIVAN_PROD_BRIDGE_PORT`; default is `17654`.

## Native inspection status and revocation

`POST /command` accepts `web-inspector-status` (read-only) and
`web-inspector-revoke` (idempotent disable-only). Each requires
`expectedAppIdentity`, the exact `pid:birth` identity in the admitted memory
export. Optional transport fields are `requestId` and `responseTimeoutMs`;
unknown fields, missing/malformed identity and mismatched native birth refuse.
There is no wire parameter that enables inspection, no generic native invocation,
and no widening to ordinary production UI-driving commands.

These two routes call the main native WebView directly, not a frontend event or
DOM/AX button. Result `inspection` contains `schemaVersion:
"pivan.web-inspector-status.v1"`, `appIdentity`, and `status` with `available`,
`enabled`, `reason`. Native readback is authoritative. An acknowledgement timeout
means unknown state; an admitted disable may still complete. No automatic retry.
Closing About is supported during capture and cleanup. Old apps lacking these
commands require a separately authorized update, not a full-smoke-mode override.

## Quick path for task smoke

A source checkout and compatible runtime workspace/fixture are sufficient; task IDs,
managed worktrees and an installed harness are optional. Launch only an authorized
owned development instance, not the operator app. For repeatable isolation use the
[disposable recipe](#disposable-development-smoke-recommended-for-task-fixtures).

1. **Prepare the source checkout** so local binaries exist:
   ```bash
   scripts/prepare_dev_checkout.sh
   ```
2. **Launch the app** with an explicit task instance when repeatability matters:
   ```bash
   PIVAN_DEV_INSTANCE_ID=t0123 PIVAN_DEV_PORT=15123 PIVAN_DEV_BRIDGE_PORT=18123 \
     PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
   ```
3. **Wait for both bridge layers** before driving the app (readiness is not a live-rendering check):
   ```bash
   PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh wait-health 60000
   ```
4. **Drive or assert the behavior** using semantic commands first:
   ```bash
   PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh open-cockpit
   PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh open-pi-session
   PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
   ```
5. **Capture evidence**:
   - Visual change: save an app self-snapshot PNG under `tmp/screenshots/` using bridge capture.
   - Docs-only/non-visual change: record `Screenshot: not applicable — <reason>` plus alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, or command logs.

Do not launch `src-tauri/target/debug/Pivan` directly for dev smoke; Vite will not be running and the webview can be blank. If DOM/capture works but animation or follow does not, use [Hidden WebView diagnosis and recovery](#hidden-webview-diagnosis-and-recovery) before requesting manual visibility.

## Launch modes

### Dev build

For ordinary feature work, launch from the repo or task worktree:

```bash
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
```

Feature worktrees get isolated Vite/bridge ports and a unique dev app id. Use the bridge port printed by `launch-dev.sh`, or set all ports explicitly as shown in the quick path.

`launch-dev.sh` runs the existing `npm run bundled-pi:prepare` prerequisite before detaching Tauri. A fresh checkout installs the pinned Pi bundle; a warm checkout verifies and reuses it. Preparation errors return nonzero directly to the caller without printing a launch-success message or falling back to system Pi. After preparation succeeds, `wait-health` is still required to verify actual app readiness. If a later Pi session start is rejected, its tab retains the original startup diagnostic in an error state instead of staying Connecting; close it and open a new session after correcting the reported prerequisite.

Bundled Pi preparation resolves the physical package even through a source alias.
Cold preparation uses the committed lock with `npm ci`; missing-lock bootstrap uses
`npm install`. Verified warm runtime is reused without rewriting the lock. No
caller-side `cd -P` or lockfile restoration is needed.

Use `wait-health` immediately after launch. It waits for `/health` and for the frontend bridge handler to complete a safe `get-state`; this avoids the startup window where Rust is listening but the UI has not subscribed yet.

### Disposable development smoke (recommended for task fixtures)

Port/app labels alone do **not** isolate HOME or override persisted workspace selection.
Use the explicit disposable launcher when smoke must never select the operator workspace:

```bash
# Prepare dependencies in the source worktree first; no host tool installation is automatic.
scripts/prepare_dev_checkout.sh
SCRATCH=$(mktemp -d "${TMPDIR:-/tmp}/pivan-smoke.XXXXXX")
mkdir -p "$SCRATCH/fixture/epics" "$SCRATCH/fixture/.agents/skills"
printf '# Disposable smoke fixture\n' > "$SCRATCH/fixture/README.md"
printf '# Fixture guidance\n' > "$SCRATCH/fixture/AGENTS.md"
# Add only the synthetic task/data needed by your scenario.
# Required markers: README.md, AGENTS.md, epics/, .agents/skills/.
# The skills directory may be empty; custom skill files are optional.
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$SCRATCH" --workspace "$SCRATCH/fixture" --instance t0123smoke \
  --port 15123 --hmr-port 15124 --bridge-port 18123 --timeout 180

# start returns zero only after both bridge layers and matching workspace/app identity.
PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh get-about-info
PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh capture-self \
  "$SCRATCH/t0123smoke/tmp/screenshots/fixture.png"

# Stop through the live supervisor; never pkill by app/config name.
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop \
  --run-dir "$SCRATCH/t0123smoke"
```

The scratch root is explicit existing input, not necessarily Pivan task scratch.
For managed sessions resolve canonical root and both [categories](task-scratch.md#explicit-recovery-and-disposable-categories) with compatible tooling; put the fixture inside the resolved disposable category. Add `--task-path "$PIVAN_TASK_PATH"` and pass the canonical root as `--scratch`. The launcher verifies that exact identity and resolves category paths itself: runtime/HOME/temporary copies go to disposable, compact logs/receipt/about/state logs directly to evidence. New managed runs explicitly use the exact registered task source worktree's ordinary `src-tauri/target`, shared with validation/build rather than another scratch compiler tree. The source must match its exclusive task owner, Git registration and current repository/alias; primary/foreign/redirected targets and foreign inherited `CARGO_TARGET_DIR` overrides refuse before launch. Its v1 receipt reports both scratch roots, the actual build path/ownership and source/native/target inode binding. Failure does not change the disposable allocation's six-hour post-closure lifetime or write recovery holds. Compact logs/receipts remain evidence; deliberately preserve necessary reproduction inputs with their purpose before closure rather than copying a whole runtime/cache. Original launch/cleanup errors and uncertain process settlement remain failed/unknown. Old recoveryHold/recoveryHoldError receipt fields stay readable historical observations, not retention controls or proof of evidence preservation. No closure clock is renewed. Standalone explicit-scratch mode and fixture independence remain unchanged.
If the fixture is inside a repository (including canonical task scratch), initialize
its own disposable Git repository and local bare origin before app launch, and verify
`git -C <fixture> rev-parse --show-toplevel` equals that fixture. Otherwise native Git
inspection can discover the enclosing live repository; an isolated HOME alone does
not prevent Git ancestor discovery.
The fixture must resolve strictly inside the declared existing scratch root. It must
contain no symlinks; a symlink alias **to** a scratch/fixture root is canonicalized.
The alphanumeric instance name selects a **fresh** scratch child, separate from the
fixture. Reusing a run directory or any of the three occupied/duplicate ports fails
rather than killing occupants or silently selecting another port. Use different
instance names, fixtures and ports for independent runs.

For an explicitly authorized visible smoke run, add `--present-window` to `start`
(T1515). This opt-in sets only the generated **development** window's startup
`visible` and `focus` properties and disables its background throttling, without
making it always-on-top. It can still bring the owned dev window over other apps
and take focus; omit it for ordinary
launch behavior and stop the instance through its supervisor when finished. The
receipt records `presentWindow`; inherited `PIVAN_DEV_PRESENT_WINDOW` is scrubbed
by the disposable launcher. No production config, frontend show/focus capability,
TCC setting or installed operator app is changed. Readiness still does not prove
visibility or live behavior: use the read-only [rendering observation](#bounded-rendering-observation-development-only)
against the verified identity, then execute the original scenario assertions and inspect captures.
`scroll-selector` is not a read-only substitute: it emits a synthetic scroll even without offsets.

The launcher creates a fresh HOME, persisted `workspace.json`, config, temp files,
state logs, repository/worktree roots and a `receipt.json` under that instance.
No operator settings, Pi sessions or credentials are copied. Child environment is
allowlisted: executable PATH, locale and selected Apple SDK settings are retained;
Cargo/Rustup roots are resolved before HOME changes, and a python3-only adapter
retains the interpreter selected by `python_runtime.sh`. The explicit Cargo/Rustup toolchain roots remain prerequisites. Managed Cargo outputs stay source-worktree-owned; standalone mode preserves checkout defaults and explicit scratch routing. Checkout-local npm/bundled-Pi dependencies remain concrete package-resolution exceptions, not blanket permission for all build/smoke bulk; [resource placement](task-scratch.md#explicit-recovery-and-disposable-categories) owns exception/reuse limits. Missing tools
fail with diagnostics; prepare dependencies first. This is routing/state isolation,
**not a security sandbox** for arbitrary fixture code, toolchain config or executables.
Never supply live task content for execution or interact with the operator app.

Inherited shell hooks, stale `TAURI_CONFIG`, task/epic/source/GUI routing and provider
credentials are not forwarded. The `env -u` entry prevents BASH_ENV/ENV hooks before
the wrapper starts; no launcher can undo a hook already run by the calling shell.
Ordinary `launch-dev.sh` defaults, bundled-Pi preparation and production selection
are unchanged. A failed bundled-Pi preparation retains its exit code and launch log.

Every launch invokes Tauri/Cargo to validate/rebuild current source (including dirty inputs), locks, configuration/features/profile/toolchain/flags and resources. There is no skip-build or existence-only binary reuse. Warm dependencies may be fresh while per-instance Tauri configuration or strict validation flags legitimately recompile the app. `buildDir` is not a run-owned cleanup path; stopping/failing a run retains shared compiler state. Old scratch-location v1 receipts remain readable/stoppable without migration.

Supported preparation, non-focused local CI, production assembly and development launch hold an exclusive nonblocking lease on the physical checkout's `src-tauri` directory inode. The live smoke supervisor retains it through readiness, runtime and process settlement; nested commands reuse the inherited descriptor. A competing supported writer or same-worktree run refuses, not waits or kills. Use separate source worktrees for independent simultaneous runs. An already-active raw Cargo output writer also refuses; arbitrary later raw Cargo/npm/source mutations do not participate and must not overlap a supported run. This is cooperative coordination, not a sandbox/global scheduler. Focused diagnostics are read/fixture-only by default; compiler-writing diagnostics must explicitly use the admission adapter described in [development/testing](development-testing.md#validation).

`receipt.json` distinguishes `starting`, `ready`, `stopped` and `failed`, recording
absolute workspace/HOME/log paths, instance, ports and supervisor/launch/app PIDs.
Readiness reuses `wait-health`, then checks `get-about-info.result.about` for the
exact workspace, development mode, instance/ports and an app PID in the supervisor's
owned process group. It does not verify document visibility, focus or animation-frame progress.
Logs (`launch.log`, `readiness.log`, `supervisor.log`) and
`about.json` remain in the run directory on failure. A bounded timeout is not success.

`stop` requests shutdown via a run-owned file. Only the live supervisor signals its
own process group (including Vite); stored PIDs never authorize process kills. It
retains evidence and reports incomplete cleanup/remaining PIDs rather than using a
broad kill or force-deleting directories. If the supervisor is externally killed,
inspect the receipt and process ownership manually; a stale receipt is not safe
kill authority. Do not start Pi/provider workers in this launch-isolation smoke.
When testing default canonical captures against a fixture task, remove inherited
`BASH_ENV`/`ENV` from the capture client before overriding `PIVAN_TASK_PATH` and
`PIVAN_WORKSPACE_ROOT`; otherwise the normal session bootstrap can re-export the
live session's task context. Verify the returned capture parent is the fixture's
canonical screenshot folder before claiming live arrival.
DOM capture proves the targeted fixture UI, not native keyboard/Accessibility/TCC
certification. The `paste-test-image` raw command accepts optional `clipboardText`
with synthetic image bytes and reports `defaultPrevented` plus the current textarea
`value`; this tests the real paste owner, not an OS clipboard keystroke or browser
native default insertion. Combine with input/default-insertion regressions and native
send/source-lifetime fixtures; launch isolation alone proves no Pi/provider behavior. Inspect captured PNGs and retain local textual evidence with the
`pivan-harness smoke-evidence` command; never promote new images into Git.

The existing `pi-fidelity` fixture also accepts `widget-evidence` (T1728): twelve
ordinary file reads, twelve distinct-generation context reads, twelve large successful
non-read results and twelve failed calls, all persisted as raw Pi input/result records with synthetic timing.
Click each actual Indicators header wrench and inspect its destination's persisted
user prompt and exact source-file pointers. `widget-evidence-live` emits the same
persisted calls but remains active, allowing click-time live-without-hydrated-lines
coverage before settlement/history refresh. The fixture captures widget-analysis
prompts without executing tools, publishing tickets or contacting providers. Resume
the source to exercise physical-line history, and Resume a destination to verify
source-task inference isolation. This is raw-wire/native-admission fixture evidence,
not real provider timing, trusted native input or installed adoption.

#### Text-stream measurement smoke (T1626)

Use `--source-harness --rpc-fixture pi-measurement` with fixture AGENTS.md exactly
`# Disposable Pi error smoke workspace\n`. This whitelisted source-only driver
emits raw JSONL through native receipt/domain/progress and the actual frontend
validator, not injected measurements or provider requests. Initialize the fixture's
own Git/origin as above. The fixture root is workspace.parent.

- Send `measurement-text`: text_start waits for `release-measurement-text-first`,
  then a text delta waits for `release-measurement-text-end`. Assert active timing
  before First, numeric Live after the delta, then retained completed native text
  facts after closure. Assert Last is absent in
  every phase and no empty measurements group remains without execution/current
  labels. Live remains text-only; corrected Indicators Output uses text plus
  arguments using matched native chunk-receipt intervals, not Model stream time.
  Gate delays are controlled receipt evidence, not provider timing.
- Send `measurement-short`: same-burst start/delta/end; inspect actual positive-ms
  or zero-ms eligibility, never impose a minimum or insert sleeps to beautify rates.
- Send `measurement-interrupt`, then normal Stop: the unfinished text block must
  not replace completed text facts or add a successful text-rate contribution.
  Reliable observed cancelled output does contribute to the runtime Output population;
  First/usage and authoritative settlement remain independent.
- Send `measurement-output` (T1656): release `output-first`, `output-text`,
  `output-text-end`, `output-thinking`, `output-arguments`, `output-arguments-end`,
  `output-second`, `output-second-end` beneath the `release-measurement-` prefix.
  The first gate delays initial output; text/arguments/second gates release real
  second nonempty chunks; end gates demonstrate excluded tail time. Hold unequal
  text/argument receipt intervals, with sparse thinking and one unmeasurable block.
  Provider usage is deliberately unrelated and repeated finals cannot add output.
  Inspect accepted native `modelOutput.decode` facts and DEV-only
  `data-output-tokens`, `data-output-receipt-ms`, `data-output-sampled-at` on
  `.cockpit-call-statistics`. Recompute whole-number Output from the same sampled
  pair, not rounded legend seconds. The pair must stay stable between receipts,
  including thinking/end-tail holds; normal sampler/disclosure deferral is unchanged.
  Run `measurement-short` in a fresh session: a single burst is always unavailable
  regardless of end delay, with no inserted sleeps. For `measurement-interrupt`,
  release `interrupt-second` before normal Stop to exercise reliable partial output.
  Same-native attachment may use complete native decode facts independently of
  timing recovery; old/malformed/foreign facts cannot create a pair. These numeric
  inspection attributes are absent in production.

- Send `measurement-recovery` (T1664). Release `recovery-decrease`, confirm
  unavailable Output, then `recovery-next` and `recovery-arguments` to deliver a
  separately bounded valid argument pair on the same connection. Release
  `recovery-end`, then `recovery-text` to observe a second text pair, and
  `recovery-text-end` after inspecting the sampled pair. The synthetic cl100k text
  changes from three tokens (`establis`) to one (`establish`); update envelopes
  omit `message`, matching the selected Pi RPC serializer. Recompute Output from
  the accepted partial-epoch pair; never count the discarded span or pad receipts.

- Send `measurement-claude-incremental` (T1755): release `claude-first`,
  `claude-second`, `claude-end`, then `claude-tool` under `release-measurement-`.
  The exact extension-shaped updates omit `message`/`partial`, with identity supplied
  at assistant start. Inspect text-only Live/First, hold a real stream interval above
  the legend threshold, inspect the internal final delivery pair, and verify confirmed
  tool precedence/settlement. **Without upstream source facts, Output must remain `—`
  even with that positive native pair** (`rateBasis: generationUnavailable`, T1789).
  Controlled gate time is delivery evidence, not generation.
- In a fresh session send `measurement-claude-burst`: a single bounded stdout write
  supplies start, three text deltas and end together. Verify Calls increments while
  Output stays `—` with no sampled decode pair. A sub-two-second stream legitimately
  has no legend row; do not force one. Final provider usage is deliberately unrelated.
  These cases replay observed exact-pin host shapes; they do not distinguish invisible
  upstream buffering across separate native reads or reconstruct an operator incident.

- Send `measurement-claude-unknown`: the same gated raw update shape omits provider
  identity. Expect `rateBasis: unknown` and unavailable Output, without guessing from
  the model label. Release `claude-first`, `claude-second`, `claude-end` as above.
- Send `measurement-zero`: the identified non-Claude fixture emits `a`, waits for
  `release-measurement-zero-second`, then emits `b`. Both cumulative cl100k estimates
  are one token; a positive matching receipt interval yields known `0 tok/s`, distinct
  from Claude/unknown unavailability. This is other-provider delivery fixture proof,
  not a synthetic generation-rate claim.

- For source-qualified T1789 coverage, put explicitly synthetic or sanitized
  synthetic-service observations in `workspace.parent/upstream-observations.jsonl`
  (`nativeReceivedMs`, `event`). Send `measurement-claude-source-replay` to replay
  original receipt spacing, or `measurement-claude-source-batch` to batch the same
  records. The driver substitutes only its already-emitted first turn boundary;
  source timestamps/provenance and subsequent turns are preserved. Native source
  pairs and numeric Output must match independently computed token-prefix/time sums
  in both modes, even when downstream timing differs. Normal replay also exercises
  text/arguments/thinking/tool phase attribution. Exclude credentials, unrelated
  context and CLI diagnostics; never copy operator sessions. These are fixture
  observations, not a live provider inside the isolated app; actual Haiku evidence
  is collected separately through the real producer/native receipt path.

Read native and accepted Redux numeric facts, inspect normal/constrained-width
Session/Indicators captures including activity Model wait, and record source and
receipt identity plus limits. No live app-data, provider calls or installed-app effects.

#### Saved operator-message indicator smoke (T1487)

Use `--source-harness --rpc-fixture operator-messages` with a disposable fixture
whose `AGENTS.md` is exactly `# Disposable operator-message count smoke\n`.
The source-only driver replaces Pi, not native statistics or frontend state.
Initial stats include real fixture file/header identity and deliberately omit the
new scalar, so the native whole-file reader must supply it. Send `initial`,
`image-only`, and a serialized questionnaire answer through ordinary input:
U=1 hides the pill, U=2 shows 1, U=3 shows 2. `/compact`, `/new` and the normal
Resume picker exercise compaction, isolation and reopen without provider calls.
The image-only payload is synthetic classification evidence, not image decoding
or provider behavior. Inspect captures and unchanged saved bytes around read-only
refreshes; stop only the owned supervisor. No live task or operator data is needed.
For file-row identity smoke, `file-reads` emits and persists three distinct raw read
calls: relative and absolute spellings of `docs/read rows.md` (3000 bytes each),
plus `other/read rows.md` (6000 bytes). Assert one 2-read/6000-byte aggregate and
one distinct 1-read/6000-byte row, then reopen to verify saved/live consistency.

#### Nonpublishing guided Create capture (T0202)

Use the explicit source-only `--rpc-fixture guided-prompt-capture` for real
compiled prompt/attachment dispatch without publication/provider execution.
[Setup, bounded private capture schema and repeatable scenario](integration-event-sources.md#nonpublishing-guided-prompt-dispatch-smoke)
use the same disposable launcher and owned shutdown above. Never repurpose the
publishing `task-created` fixture or temporarily instrument it for capture-only
checks. Use synthetic inputs only; captures remain local scratch, never uploads.
This fixture proves dispatch/settlement and absence of operational effects, not
creator behavior, image decoding or actual implementation autostart.

#### Protected-branch monitoring (T1625)

The explicit `--source-harness --branch-health-fixture` opt-in substitutes only
synthetic read-only GitHub responses for the actual source app/helper/store/native/UI.
It requires the exact `# Disposable protected-branch fixture` AGENTS marker created
by `tools/pivan-harness/tests/fixtures/protected_branch_native.py setup <fresh-root>`.
Initialize the fixture's local bare origin as required above; never point this driver
at a live workspace. The launcher pins the in-source driver and refuses source or
marker aliases/incompatible mode. It starts no Pi worker and has no live-provider
fallback.

The normal fixture oracle is definition-led latest workflow/ref execution (T1678):
no tip/event/history debt, external checks or new automatic finite results. Where
a setup-mode scenario below implies otherwise, it records provenance from its
adding task, not a current normal-monitor expectation. Original packet/catalog/legacy history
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

##### Setup modes and selectors

All modes extend this one driver; there is no second fixture framework.

**`setup <fresh-root> --task-scoped` (T1639)** creates synthetic open/recent/expired references, an eligible
404, exact committed primary/main no-CI setup, unknown/no-runs setup and independent
schedule/manual/PR/PR-target scopes. Use `provider-state` failure/recovered to check
independent recovery. An optional zoned `provider-time` file controls only the
synthetic observation clock: advancing it beyond the original task's real Closed at
plus 72h must retain unresolved links in storage, outside the current widget, and not poll/recover them.

**`setup <fresh-root> --correction` (T1644)** combines 270 undated terminal references, archival404, exact no-CI with sentinel
private provenance, seven persisted feature-push failures, empty-association PR
rows and healthy protected main/release refs. Run enough native observations for
bounded reconciliation to converge: zero current alarms/unavailable, one monitored
repository, preserved legacy contexts and no excluded detail/recovery reads in
`provider-reads.jsonl`. `provider-state` values `healthy`, `failure` and `coverage`
provide the healthy, exactly-one-real-protected-failure and protected-detail-refusal
contrasts; healthy proof beside refused detail remains partial, never a total outage.
Inspect wide/constrained/scrolled captures, complete current rows and Copy, concise ARIA,
keyboard/Close and independent local Check. No provider writes or worker launches.

**`setup <fresh-root> --current-report` (T1652)** supplies >256 rotating
references, canonical Cancelled plus nested historical Proposed metadata, a separate
ambiguous canonical-status input, 196 excluded contexts/seven retained failures,
zero-reference archival identity and five eligible repositories. Global incomplete
selection must remain truthful while unrelated archival repositories stay absent and
healthy protected main/release rows remain useful. Observe multiple batches/restart;
assert historical/task bytes unchanged and no excluded detail/recovery reads. Failure
and coverage scenarios contrast genuine protected adversity with useful healthy rows.
It also has (T1658) ordered updated chronology, six named required
jobs bound to each passing parent, and distinct named report workflows. A fresh
healthy observation followed by unchanged observations/restart can compare actual
provider reads in `provider-reads.jsonl` (one record per provider request, not internal
fixture delegation). With `--current-report`, set `provider-main-state` to `rerun`
then `new-run` to exercise a higher attempt and same-SHA newer run; leave that file
unchanged while testing independent protected release transitions. `provider-state`
`failure` → `recovery-pending` → `unavailable` → `recovery-passed` retains the original
failure through newer pending/provider refusal and proves ordered same-scope recovery.
Inspect the named parent instead of six redundant passed job anchors, while keeping
necessary adverse/pending links and the complete copied payload. These remain
synthetic read-only provider scenarios, not real GitHub performance/input evidence.

**`provider-main-state=mixed-verdicts` (T1662)** on the current-report fixture: passed push **CI** beside independently failed scheduled **Nightly macOS
Validation** on the same main revision. The report must show exactly those two
links, failed nightly first, with each own verdict also in complete Copy. Other
selector modes retain the multi-link, six-job and release recovery scenarios.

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

**`setup <fresh-root> --incremental-monitor` (T1669)** includes the current report plus 2,340 packets, one malformed reference and six
finite requests. Use multiple actual helper processes over the same private store,
not one reused Provider object. `provider-observations.jsonl` records owning helper
PID/request/payload, loaded source hashes, phase times and its own logical endpoints
(no cross-process log subtraction or network claim). With valid warm metadata,
identity/protected-list/rules/canonical-name and unchanged terminal detail reads must
be absent; required/scoped discovery stays fresh. Advance `provider-time` through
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

**`provider-main-state=historical` / `historical-rerun` (T1675)** on the
current-report/incremental fixture: earlier-revision failed run80 is recovered
by current CI while failed run81 belongs to an unresolved independent producer.
Repeated fresh helpers must retain both original facts with zero unchanged historical
detail reads; the rerun selector requires fresh attempt2 jobs. The native
`native_historical_helpers_reuse_recovered_and_unresolved_details` test proves these
helper/store boundaries, refresh and packet preservation. This is synthetic provider
proof, not complete actual-HTTP observer measurement or a live latency claim.

##### Report capture and observation hygiene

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

#### Deterministic owning Remote CI Repair (T1545)

Use the fixed source-only `--rpc-fixture remote-ci-repair` with `--source-harness`.
It requires the same exact disposable marker as task-ready and substitutes only
provider query/Pi transport. T1663 seeds a receipt-less protected scheduled failure
beside passed push CI on the same main SHA, with a separate repository observation
reference containing no failed-run receipt. Actual monitor/store/native/helper/catalog
verification, local-bare-origin canonical publication, exact native Start commitment,
normal dispatcher/positive prompt acknowledgment and refusal remain real. No live
provider/worker, historical lifecycle rewrite, receipt adoption or disposal is input.

```bash
python3 tools/pivan-harness/tests/fixtures/task_created_rpc_driver.py --prepare "$PIVAN_TASK_SCRATCH/disposable/repair-smoke"
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$PIVAN_TASK_SCRATCH" --task-path "$PIVAN_TASK_PATH" \
  --workspace "$PIVAN_TASK_SCRATCH/disposable/repair-smoke/scenario/ws" \
  --instance repairsmoke --port 15545 --hmr-port 15546 --bridge-port 18545 \
  --source-harness --rpc-fixture remote-ci-repair
python3 scripts/smoke_remote_ci_repair.py "$PIVAN_TASK_SCRATCH/disposable/repair-smoke" \
  --evidence "$PIVAN_TASK_SCRATCH/evidence/repair-smoke" --bridge-port 18545 --no-jobs
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop \
  --run-dir "$PIVAN_TASK_SCRATCH/disposable/repairsmoke"
```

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

Bounded bridge evidence, real Git/private-record/scheduler identities and unique
captures are retained. The unrelated observation-reference packet/controls/history
must remain byte-identical and receipt-less. Local Check has no visible badge when
there is no reportable result; its independent unchanged owner/connected tests remain
separate. Focus moves into the stable picker group during inspection/creation/results
so disabled initiating controls cannot abandon/dismiss the nonmodal report. Cancellation
before normal dispatch retains publication without a fallback worker. `--verify-only` observes the retained same fixture without replaying effects.
Read the images and record local smoke assets; source fixtures prove neither real
GitHub/Pi behavior, trusted native input nor installed adoption. Separate disposable
resource fixtures prove owning receipts/categories/closure and nonexclusive reuse
refusal without live resource deletion.

#### Scheduler presentation smoke (T1247)

On a disposable development/full-bridge app, `raw '{"type":"scheduler-smoke"}'`
seeds fixed frontend observation cells visibly attributed `[fixture]`: process success,
inactive and active process-cleanup failures (including a Failure heading), running liveness
with a prior failure, and quiet-check success,
inactive failure and never-run instances. This command changes
only bounded diagnostic memory, never dispatches Redux actions, changes preferences,
starts a job or creates a worker/request. Production rejects it; capture-only transport
also denies it. Native rows still read actual native memory. Use these labeled fixtures
for representative rendering, not as proof those operations ran. Repeated seeding replaces
the same labeled cells; exit the owned smoke app afterward. The mixed session outcomes test
Quiet-turn status checks' failure-preserving collapsed summary and per-session expanded detail;
fixtures do not certify actual publication delivery or quiet-check execution. First inspect actual unseeded
native/frontend facts and verify opening/reopening only reads snapshots. Exercise Close,
Escape, scrolling, Settings and About; inspect captures and retain textual local records.

For storage presentation only, pass optional `storageScenario` to the same development/full
command: `reuse`, `partial`, `failure`, `memory-only`, or `clear`. For example,
`raw '{"type":"scheduler-smoke","storageScenario":"partial"}'` replaces one bounded,
visibly `[fixture] storage … — presentation only` cell; `clear` removes it. Its synthetic
latest ID intentionally wins the presentation while underlying native observations remain
untouched. Production rejects seeding/hides the cell; workspace retirement removes it.
No scanner/cache/job/worker executes. Files provenance variants can use the existing
fixture-only Redux dispatch seam. These UI examples must be paired with isolated native
cache/resource fixtures, not claimed as native incident reproduction or installed behavior.

#### Native Git background smoke (T1264)

The disposable launcher forwards only the explicit `VITE_PIVAN_DEV_NATIVE_GIT_SYNC`
opt-in in addition to its existing build/tool environment. Default development
remains denied even with saved On. Use disposable local bare remotes only.

Development/full bridge command `git-background-smoke` accepts `snapshot`,
`disconnect`, `reconnect`, `preference` (workspaceRoot/enabled), or `select`
(workspaceRoot). It is rejected in production. Snapshot reads native facts and the
current Redux projection; disconnect/reconnect change only subscriptions, never
native scheduling/admission. Preference/selection use the existing typed commands
and refresh their facts, not arbitrary invoke or Git arguments. On a task-owned
fixture, disconnect, change operational files, and verify native outcome plus
local Git refs/content before reconnecting. A held fixture Git hook can prove Off
or root replacement permits admitted cleanup but denies obsolete follow-up pull.

### Git comparison provider fixture (T1633)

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

### Operator-driven manual diagnostic instance

For an explicitly authorized diagnostic development instance, set
`VITE_PIVAN_MANUAL_DIAGNOSTIC=1` **before launch**. App composition then leaves
local Check/repair, remote CI observation, task-retention cleanup and queued
Start/successor reconciliation inactive. Their subscriptions, timers and native
starts are not created. Also set the existing
`VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1` to suppress automatic stale-process
cleanup; for defense in depth the native adapter accepts
`PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1`. The disposable fixture launcher forwards
the two Vite diagnostic flags without forwarding provider credentials or accepting
a live workspace.
Normal development defaults and all production builds remain unchanged.

Manual sessions, tool execution, workspace watching and ordinary UI actions remain
available with their existing safety/ownership gates. This is not a sandbox,
read-only workspace, cancellation mechanism or authorization bypass. It does not
cancel work already admitted by another instance. Keep native Git auto-sync off
separately (`VITE_PIVAN_DEV_NATIVE_GIT_SYNC=0` and the new profile's workspace
preference off). Do not change shared task Stop/Pause, queued grants or production
settings to configure the diagnostic instance.

For operator use on an explicitly authorized real workspace, use the ordinary
`launch-dev.sh` path with a distinct instance and Vite/HMR/bridge ports, fresh
HOME/XDG directories and separate session history. Set `PIVAN_WORKSPACE_ROOT`
explicitly; it does not replace an existing profile's persisted selection. In the
new profile, select/confirm the same workspace used by production and turn off its
automatic Git sync before collecting a workload. Verify the selected root and app
identity in diagnostics; port/app labels alone do not prove profile isolation.
Do not bypass the disposable launcher's scratch-only boundary. Sharing an existing
Pi login needs operator authority; do not duplicate or log credential values.

After [checkout preparation](development-testing.md#prepare-a-checkout), set the
inputs below to qualified paths, a unique instance label and unused ports.
`PROFILE` must be a fresh private directory; `CARGO_HOME` and `RUSTUP_HOME` must
point to the existing toolchain, not the new HOME. `PRIMARY_REPO` is the canonical
source Git root. This launches only the owned dev instance, not production:

```bash
: "${WORKSPACE:?}" "${PROFILE:?}" "${PRIMARY_REPO:?}" "${INSTANCE:?}"
: "${VITE_PORT:?}" "${HMR_PORT:?}" "${BRIDGE_PORT:?}" "${CARGO_HOME:?}" "${RUSTUP_HOME:?}"
HOME="$PROFILE" \
XDG_CONFIG_HOME="$PROFILE/.config" XDG_DATA_HOME="$PROFILE/.local/share" XDG_CACHE_HOME="$PROFILE/.cache" \
CARGO_HOME="$CARGO_HOME" RUSTUP_HOME="$RUSTUP_HOME" \
PIVAN_PRIMARY_REPO_PATH="$PRIMARY_REPO" PIVAN_WORKSPACE_ROOT="$WORKSPACE" \
PIVAN_DEV_INSTANCE_ID="$INSTANCE" PIVAN_DEV_PORT="$VITE_PORT" \
PIVAN_DEV_HMR_PORT="$HMR_PORT" PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" \
PIVAN_STATE_LOG_DIR="$PROFILE/state-log" \
VITE_PIVAN_MANUAL_DIAGNOSTIC=1 VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1 \
PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP=1 VITE_PIVAN_DEV_NATIVE_GIT_SYNC=0 \
./launch-dev.sh --foreground
```

In another shell, use the same bridge port with
`PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh wait-health 60000`.
Confirm the selected workspace/profile and auto-sync preference before collecting. Shared
workspace files and task state remain shared, including edits from either app;
never work on the same task concurrently. Leave a handed-off instance under the
operator's control rather than stopping it on a test timer. Development footprint
is not a production-memory measurement.

### Production build

Normal production exposes capture-only screenshot support by default. For rebuild/restart tasks, install to the stable app path and launch the installed binary directly so bridge environment is inherited:

```bash
IDENTITY=$(security find-identity -v -p codesigning | awk -F '"' '/Apple Development/ {print $2; exit}')
if [ -n "$IDENTITY" ]; then
  PIVAN_CODESIGN_IDENTITY="$IDENTITY" ./install-prod.sh
else
  ./install-prod.sh --no-sign
fi
scripts/prod_app_identity.sh --app "$HOME/Applications/Pivan.app"
open "$HOME/Applications/Pivan.app"
```

For full UI-driving production smoke, use the helper that launches the installed app binary with bridge env inherited. The explicit `PIVAN_SMOKE_BRIDGE=1` mode used by the helper enables full diagnostic control; it is not a singleton bypass. [Production admission](git-workflows.md#production-singleton-admission-t1471) admits one runtime per user before bridge/runtime setup, without killing the existing app. Normal-admission regression smoke must also launch two disposable production processes without this flag and prove survivor usability; full-bridge smoke alone is not that evidence. An already-running T1441 overlap-enabled version does not participate; source smoke is not installed-adoption proof. Release builds ignore `PIVAN_WORKSPACE_ROOT` as a live workspace fallback, so the helper uses that variable only as smoke input: it writes an isolated persisted `workspace.json` under a temporary HOME before launch. If you need to exercise `/Applications/Pivan.app` instead of the default `$HOME/Applications/Pivan.app`, pass `PIVAN_PROD_APP_PATH=/Applications/Pivan.app` explicitly:

```bash
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace scripts/launch_prod_smoke_bridge.sh
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace PIVAN_DRY_RUN=1 scripts/launch_prod_smoke_bridge.sh
```

Do not rely on `PIVAN_SMOKE_BRIDGE=1 open "Pivan.app"`; LaunchServices is not reliable for passing shell env vars into the app, and production workspace selection must come from persisted startup setup state.

## Command wrapper

For side-effect-free fixed GUI prompt authority smoke, the full development bridge accepts `raw '{"type":"get-bundled-prompt","id":"epic-assistant"}'`. It returns the normal typed/native compatibility DTO with compiled content and logical provenance. Native fixed-ID validation rejects unknown IDs; no workspace file, launch or state mutation is involved. This command is not available in the minimal production bridge.

Use `scripts/dev_bridge.sh` instead of hand-written `curl` for routine work. Run `scripts/dev_bridge.sh help` for the exact current usage.

Core commands by category:

- Health/readiness: `health`, `wait-health` (`wait-health [timeout-ms]` is the standard post-launch gate).
- State/diagnostics: `get-state`, `get-memory`, `get-dom-stats`, `get-rendering-status` (development-only), `memory-diagnostic-export`, and `ui-profiler-*` production-safe responsiveness profiler commands.
- Cockpit/Pi flow: `open-cockpit`, `toggle-cockpit`, `open-pi-session`, `send-pi-input` (`/name` avoids model/API dependency).
- Diff/tab flow: `open-git-diff`, `close-active-tab`, `close-all-diff-tabs`.
- DOM assertions: `assert-selector`, `wait-for-selector`, `assert-text`, `wait-for-text` (failures return HTTP `409`).
- DOM interactions: `click-selector`, `contextmenu-selector`, `focus-selector`, `press-escape-selector`, `set-input-value`, `scroll-selector`.
- `set-input-value` supports inputs/textareas and explicitly available options of enabled HTML selects (T1357). Disabled selects and disabled/unknown options refuse without dispatching change. It uses ordinary synthetic input/change delivery, never native keyboard or upload authority.
- `scroll-selector` also accepts raw `wheelDeltaY` to dispatch a synthetic wheel before setting the offset, and returns viewport/content metrics plus document visibility. Omit offsets and wheel intent to inspect geometry (the existing synthetic scroll event still fires). This proves frontend gesture routing, not trusted/native wheel input.
- State setup/debug: `dispatch`; prefer semantic commands for happy-path smoke.
- Screenshot internals: `capture-self` (called by `capture_app_window.sh`).
- Raw/debug: `raw`.

Examples: `scripts/dev_bridge.sh get-state`, `scripts/dev_bridge.sh capture-self tmp/screenshots/self.png`, `scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000`, `scripts/dev_bridge.sh open-git-diff "$PWD/src/App.tsx"`, `scripts/dev_bridge.sh raw '{"type":"open-cockpit"}'`.

### Tooltip focus and Escape smoke (full bridge only)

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

In a hidden WebView, CSS `:focus` can be false even when `document.activeElement`
is correct. The focus command verifies the latter; use connected tests or an
isolated in-document fixture to verify initial modal focus and dismissal restoration,
not a CSS pseudo-class alone. The modal's internal scrolling region remains between
header close and Copy values in keyboard traversal.

Both commands accept a nonempty CSS selector and optional nonnegative safe-integer index (default `0`). Invalid selectors/indexes, missing HTML targets, and failed focus return structured failures and nonzero CLI exits. Focus succeeds only when `document.activeElement` is the addressed light-DOM target; it does not alter tabindex or disabled state. Already-focused targets succeed.

Escape dispatches a synthetic bubbling, cancelable `keydown` with `key`/`code` `Escape` to the addressed target without focusing it. `escapeDispatched`, `defaultPrevented`, and `isTrusted: false` describe delivery, not application handling; cancellation is successful delivery. Assert tooltip closure separately. This is not trusted/native input, Tab navigation, arbitrary keys, shadow-DOM traversal, or accessibility certification. Neither command is allowed in production capture-only mode.

### Command result semantics

Bridge commands are sent as JSON to `POST /command`. Full bridge mode emits the command to the frontend, waits for the frontend handler, and returns a structured result:

```json
{
  "ok": true,
  "accepted": "get-state",
  "requestId": "bridge-...",
  "result": { "ok": true, "tabCount": 3 }
}
```

If a smoke assertion fails, the bridge returns HTTP `409` and `curl -f`/the wrapper exits non-zero. Inspect the result error: native permission refusals also surface as command failures, not necessarily failed UI assertions. If no frontend result arrives before `responseTimeoutMs`/`timeoutMs`, it returns HTTP `504`; that is a missing acknowledgement, not proof of an assertion failure or that an effect did not occur. Preserve the original body/log before further commands. `capture-self` is available in production capture-only mode and writes an in-app DOM-rendered PNG without macOS Screen Recording.

`scroll-selector '<css-selector>' <scroll-top> [scroll-left] [index]` sets offsets and dispatches a synthetic scroll event. The raw equivalent uses `scrollTop`/`scrollLeft`, not `top`/`left`. Success proves that mutation/event delivery, not that a later frame-driven follow callback ran. Likewise `focus-selector` targets a DOM element; it is not native window activation.

### Bounded rendering observation (development-only)

`get-rendering-status` observes actual `requestAnimationFrame` callbacks without
layout reads, DOM events, focus/show/scroll/resize, application writes or worker starts.
It requires an expected native About identity; verify the launcher receipt first,
not merely whichever app answers a port:

```bash
PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-about-info > "$EVIDENCE/expected-about.json"
# Compare workspace, development mode, instance, Vite/bridge ports and owned PID
# with the receipt; retain HMR port, source/dirty inputs and config separately.
PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-rendering-status "$EVIDENCE/expected-about.json" 250
```

The file accepts the saved `get-about-info` envelope or a plain identity object.
The required exact tuple is `pid`, absolute `workspaceRoot`, `buildMode`,
`devInstanceId`, string `devPort`/`devBridgePort`, and `commitSha` (string/null).
The native About route is read before and after the sample. Missing fields refuse;
mismatch refuses rather than targeting another instance. A PID is not a process-birth
identity; receipt ownership is still necessary. About's compiled SHA (even `-dirty`)
is not an inventory of dirty/HMR inputs or proof of artifact equivalence.

Raw request: `{"type":"get-rendering-status","expectedIdentity":{...},"sampleMs":250,"responseTimeoutMs":10000}`.
Sample default250ms; integer range1..1000ms. The independent deadline is sample+5000ms
for both identity reads and sampling; transport timeout must leave at least500ms
headroom (maximum60000ms). The wrapper uses10000ms. One observation may be active
per bridge hook; overlap returns `busy`. Timers and queued frames are cleared on
settlement, failure and hook teardown. No recurring monitor is installed. Late
native responses are ignored after settlement; an already-admitted About read cannot
be cancelled natively. A frozen/suspended JS event loop can delay all JS timers;
HTTP504 remains an unknown acknowledgement, never an inferred rendering result.

Result fields: `status`, `reason`, `sampleMs`, `callbackCount`, `elapsedMs` (actual
sample interval, null if incomplete), `before`/`after` visibility/focus, and
`expectedIdentity`/`observedIdentity`/`finalIdentity` (null if unavailable).
`progress` and `stalled` both complete the **observation** (`ok:true`), not a smoke
assertion. `stalled` means no callbacks in the interval, including visible/focused
stalls; hidden/unfocused can still progress. `unsupported`, `invalid-input`,
`identity-unavailable`, `identity-mismatch`, `timeout`, `cancelled`, `unavailable`
and `busy` return `ok:false`/HTTP409. Zero is never used as unsupported success.
Production capture-only continues to reject the command; production full-smoke
frontend also refuses it. Old runtimes report unsupported/unknown, not telemetry.

Callbacks prove scheduling during that sample only: not physical presentation,
smoothness, trusted input, future progress or changed/adjacent scenario correctness.
Preserve the original409/504 body and distinguish identity, transport and rendering
failures. Do not automatically present/relaunch/retry to turn a result green.

## Screenshot capture

Use Pivan's in-app self-snapshot bridge for normal task screenshots. It renders the app DOM to a PNG from inside the frontend and asks the Rust backend to write the file, avoiding macOS Screen Recording/TCC, window IDs, and desktop visibility issues **for capture**. A successful PNG does not prove the WebView is visible or its animation clock is advancing; see [Hidden WebView diagnosis and recovery](#hidden-webview-diagnosis-and-recovery).

```bash
# PIVAN_TASK_PATH and PIVAN_WORKSPACE_ROOT must identify the captured task.
SCREENSHOT=$(PIVAN_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh)
```

Without an output argument, the helper creates a unique timestamp/UUID PNG under tooling-resolved canonical task scratch `evidence/screenshots/`; full task/workspace context is required. Explicit output paths remain supported for generic captures. Native capture publishes a validated hidden temporary with atomic rename so partial files do not appear in the viewer. The helper captures the Pivan app instance that owns the selected bridge port. The optional second argument is retained only for backwards compatibility and is ignored; pass a CSS selector as the third argument to capture a specific DOM subtree.

`capture_app_window.sh`:

1. verifies the bridge is healthy and advertises `capture-self`;
2. sends a `capture-self` command to the app frontend;
3. renders the current app DOM to a PNG data URL without `screencapture`;
4. asks the Rust backend to write the PNG and verify its signature;
5. prints the output path and capture metadata.

If `capture-self` fails, record the helper output. Screen Recording/TCC settings are not relevant to this path.

### Curated product images

`docs/images/` holds the operator-approved product screenshots shown in the
root `README.md` and the user-facing guides (`docs/user-guide.md`, `docs/features.md`), and reused by the pitch deck in `docs/pitch/`. It also holds four drawn diagrams (`pitch-cover`, `structure-curve`, `workability-sketch`, `detail-levels`) rendered from `docs/pitch/visuals.html`. They are product documentation, not smoke evidence, and are the
only screenshots committed to this repository. Adding or replacing one needs an
explicit operator decision in its task, an inspection of the final pixels for
anything the operator does not want published, and an lossless WebP at the captured resolution
with EXIF/XMP removed (aim for at most 500 KB each). Smoke captures stay local and temporary as described
below and never become product images automatically.

### Smoke evidence contract

Smoke should prove the changed behavior and adjacent affected surfaces; a clean
build alone is not smoke. Task-managed work additionally follows its own workspace/
epic smoke and approval policy; this mechanics guide does not define an epic gate.

- **Visual UI behavior:** launch the app, exercise the changed behavior end to end and adjacent surfaces likely to regress, save a unique completed screenshot under canonical task scratch `evidence/screenshots/` (saved legacy root screenshot records remain valid), inspect it and record exact local reference plus visible state and pass/fail rationale.
- **Non-visual or docs-only behavior:** screenshots can be omitted only when they would not prove the change better than textual evidence. Record `Screenshot: not applicable — <reason>` and alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, memory output, or command logs.
- **Capture failures:** repeated screenshot failure is not completion evidence by itself. Record a valid PNG path or an explicit operator-accepted blocker/fallback with `capture_app_window.sh` and `prod_app_identity.sh` diagnostics.
- **Optional managed task evidence:** after inspecting automatic captures, run `pivan-harness smoke-evidence --source-worktree "/absolute/source-worktree" --task <TNNNN> --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> --analysis "<actual visual inspection result>"`. See [CLI inputs and records](pivan-harness-cli.md#gui-prompt-helper-commands). Standalone contributors record the same scenario, tested revision, capture and actual inspection outcome in PR text without needing this task helper. Copy printed `Local smoke evidence: {...}` records into durable task/PR text. Images are local-only, temporary, not remotely viewable and expire with unchanged scratch retention; never commit/upload new screenshots. Records preserve scenario, source, task-confined reference, capture/inspection outcomes, analysis and inspection timestamp/hash after expiration. Historical GitHub assets remain unchanged; failure/fallback and unrelated delivery gates still bind.

## Risk-selected smoke recipe

Run this recipe early after cheap affected checks and necessary build, iterating
affected checks/smoke after bounded corrections rather than waiting for a full suite.
[Development/testing](development-testing.md#early-behavior-feedback-and-stable-head-validation)
owns the preferred stable-head final-validation sequence and legitimate early-hosted/
artifact exceptions. Layer-specific launcher refusal is neither blanket invalidation
of unrelated same-head evidence nor satisfied required smoke; stronger gates remain.

1. Name the changed invariants and adjacent affected surfaces before launching.
   For UI-affecting work, use [UI design and copy](ui-design-and-copy.md#ui-design-and-copy)
   and the packet's presentation intent to judge actual changed/adjacent rendering,
   including clarity, clutter and duplication—not just strings or render success.
   **Prefer supported quiet programmatic smoke** when actual app assertions and
   inspected captures prove them: static DOM/layout, native-IO recovery or nonvisual
   contracts need not require presentation. Docs-only work can use the evidence
   contract's justified screenshot N/A. A build or PNG alone is not behavior proof.
2. Review whole-branch and incoming-main impact, including shared consumers,
   staged/unstaged/untracked/deleted inputs, config/dependencies and environment.
   Retain prior evidence only for demonstrably unchanged relevant inputs, with its
   original source and limits; never call an old SHA a new-head pass. Main advancing
   alone does not require repeating broad unchanged animation/follow scenarios.
3. Verify exact isolated receipt/About identity and current source/config/artifact
   inputs. Exercise the required changed-and-adjacent assertions with deterministic
   fixtures, no provider workers; capture and inspect applicable DOM appearance.
   Backend/frontend readiness and command acknowledgement are not scenario success.
   Use `get-rendering-status` **only when actual frame progress is required or a
   failed invariant makes scheduling a useful diagnostic hypothesis**, against
   verified identity and without events. Hidden/unfocused, zero or unavailable
   optional telemetry alone is not a blocker, relaunch reason or presentation question.
4. For genuinely changed frame-dependent previews, require real callback progress
   **and** actual width-reflow/growth follow, manual scrollback pause, bottom resume
   and unchanged outer transcript scroll. A mocked clock or forced offsets are not
   live macOS evidence. `scroll-selector` emits synthetic events, not trusted wheel
   input. Native presentation, trusted input and real services need their own evidence
   when the changed risk or binding policy requires them; DOM captures certify none.
5. If all required invariants pass quietly, finish smoke and report its exact limits;
   do not escalate solely to improve unrelated telemetry. If a required static/layout,
   live or integration assertion fails, retain it and use [bounded recovery](#bounded-decision-sequence)
   before an applicable gate. Only explicit authorization/coordination for the exact
   owned dev instance permits disruptive `--present-window`; it may cover other apps
   and take focus, is not universally required and guarantees no scenario result.
   Recheck the **same assertions**, not visibility alone, and stop through its supervisor.
   No runtime focus endpoint, permission change or installed-app action is implied.
6. Report each layer honestly using the summary below, keeping existing local smoke
   helper records verbatim. Failed/missing required smoke still needs the applicable
   accepted fallback/blocker; never silently replace live assertions with static evidence.

Examples of sufficient evidence and its boundary:

- **Static/native-IO recovery:** assert compact output, actual saved-original recovery,
  missing-file error and file-arrival retry on the owned app; inspect changed captures.
  Those passing outcomes can finish quietly despite zero optional frame callbacks.
  They do not certify animation, trusted input or installed-app behavior.
- **Unchanged live-follow owner:** review source/tests/shared CSS/config/dependencies
  and incoming consumers. Retain source-qualified prior real-follow evidence only
  where those relevant inputs are demonstrably unchanged; run current changed-path
  assertions. Uncertain impact requires fresh affected coverage, not assumed reuse.
- **Changed frame-dependent follow:** collect identity-bound real callbacks and run
  the original reflow/growth/pause/resume/outer-scroll assertions. Static captures or
  nonzero callbacks alone are insufficient; failed required progress warrants diagnosis
  and, if necessary, explicitly authorized presentation, not a quiet-success claim.
- **Failed static/layout assertion:** a populated Sources tree with a 1px virtual
  viewport fails usability even if the footer PNG looks correct. Diagnose actual
  tree sizing/selection across resize and tab reveal; a later production-observer
  sizing pass can resolve that invariant independently of optional frame telemetry.
  Preserve the original failure; do not assume visibility is the cause or the fix.

Pivan's `capture-self` is DOM reconstruction, not a native snapshot. The separate
[Garmin Trainer (E0007) recipe](https://github.com/codexa-bh/ai-garmin-trainer/blob/main/docs/dev-bridge.md#ordinary-artifact-isolated-scenario)
delivers nonactivating, hydrated real-app actions and native captures under its own
admission contract. That supports the quiet-first principle, not Pivan capability
parity: do not copy its controller commands, infer native proof from a Pivan PNG or
assume either route proves trusted input, real services or normal installed behavior.

### Task/PR evidence summary

This is explanatory text, not a new lifecycle certificate or runtime schema:

- **Tested inputs:** revision; staged/unstaged/untracked/deleted/HMR inputs; locks,
  toolchain, dev/production mode and generated config; artifact inventory/reuse basis.
- **Build/artifact:** actual checks/assembly and artifact identity, or not tested + reason.
- **Transport/identity:** receipt, owned process, workspace/instance, all three ports;
  frontend readiness and expected/pre/post About tuple. Unavailable is not matching.
- **DOM reconstruction:** `self-dom`/html2canvas capture success, local reference,
  actual inspection/visible state/changed-and-adjacent result; helper records verbatim.
  Temporary images are local-only, not remotely viewable; no new uploads/Git images
  ([curated product images](#curated-product-images) are the only exception).
- **Live behavior:** actual required scenario assertions and, when applicable,
  sample interval/count/visibility/focus/status separately; otherwise not tested +
  risk-based reason. Include failures, recovery and untested limits.
- **Interaction:** synthetic fixture/events versus trusted/native interaction actually
  exercised. No real provider start unless independently authorized/necessary.
- **Production artifact/installed app:** tested identity/results or not tested + reason.
  A dev pass proves neither production-artifact behavior nor installed adoption.

## Hidden WebView diagnosis and recovery

Use this sequence for a failed required invariant, including a live interaction that
stalls on macOS. First distinguish that failure from an optional hidden/zero-frame
observation: if the required assertions pass quietly, report the telemetry limit and
finish without presentation escalation. Keep original assertions unchanged; a screenshot
or forced layout cannot certify frame-dependent behavior.

### Evidence layers

| Observation                                                       | Proves                                                                                  | Does not prove                                                      |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `health`; `wait-health`; disposable receipt plus `get-about-info` | Transport; frontend command completion; verified instance/workspace/ports and owned PID | Visible or frame-producing WebView                                  |
| `get-dom-stats`, layout geometry, `dispatch`, `scroll-selector`   | DOM/state, synchronous layout or explicit offset/event mutation                         | A scheduled animation callback or live follow executed              |
| `capture-self` and inspected PNG                                  | Current DOM-rendered appearance of the targeted app                                     | Native presentation, trusted input or live frame progress           |
| Real frame callbacks and scenario assertions                      | Observed frame progress and the exercised behavior, such as resize-follow/pause/resume  | Every interaction, or correctness in another instance/configuration |

CSS/HTML-hidden elements, `document.visibilityState`, `document.hasFocus()`, native app-hidden/on-screen facts and actual frame progress are separate observations. Nonzero geometry or an on-screen native window guarantees none of the others. Stock `get-dom-stats` uses element hidden/style checks and DOM counts; its `visible` fields are not document visibility telemetry. Stock `get-window-bounds` reads geometry only. `scroll-selector` now returns `documentVisibility` alongside geometry; it still emits a synthetic scroll even when offsets are omitted. The development-only `get-rendering-status` provides bounded actual callbacks and document focus/visibility without events. There is no stock native present/show/focus endpoint or arbitrary-JavaScript evaluator. Do not invent one via `raw`.

### Bounded decision sequence

1. **Identify the failed required invariant, then bind its instance.** Apply the [risk-selected recipe](#risk-selected-smoke-recipe): compare changed risks, incoming impact and demonstrably unchanged source-qualified evidence before selecting more smoke. Name the actual failed static/layout, live, identity or integration assertion; optional telemetry alone is not that failure. Record source revision and dirty/temporary diagnostic changes, expected scenario and exact failed assertion, workspace/profile, instance, all three ports and receipt/app identity. Use the [disposable launcher](#disposable-development-smoke-recommended-for-task-fixtures) for synthetic fixtures, with task-resolved evidence/disposable storage when managed. Read its receipt, launch/readiness logs and `about.json`. Backend health alone is insufficient. An identity mismatch or occupied port is not a rendering failure: do not drive/kill the occupant; choose a fresh instance and unused port triple only after inspecting the refusal and partial allocation.
2. **Use existing commands to isolate the layer.** Against the verified full development bridge, collect bounded state/DOM and preserve original result bodies, status codes and logs in evidence. For example, with `BRIDGE_PORT` set to that instance's bridge port:
   ```bash
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh wait-health 60000
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-about-info
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-state
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-dom-stats
   PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh raw '{"type":"get-window-bounds"}'
   ```
   Use semantic commands for the actual interaction, then [capture and inspect](#screenshot-capture) its DOM appearance. With a Session Write preview present, `raw '{"type":"scroll-selector","selector":".pi-code-preview"}'` on the same wrapper/port returns geometry and `documentVisibility` without setting offsets (it still dispatches scroll). Choose the actual scenario's target; a missing selector is not a hidden-document diagnosis. Keep CSS/scroll/layout results separate from the failed live invariant. Only when required frame progress or a scheduling hypothesis is relevant, use `PIVAN_DEV_BRIDGE_PORT="$BRIDGE_PORT" scripts/dev_bridge.sh get-rendering-status "$EVIDENCE/expected-about.json" 250` after comparing saved expected About to the receipt; retain bounded real-frame/focus results with tested source/configuration. Observation completion, hidden/zero callbacks and unavailable telemetry do not themselves decide the scenario. On older runtimes record **unavailable**, not inferred values. New instrumentation or native controls remain separately scoped work.
3. **Separate noise and permission gates.** Provider/model/startup failures need their own original diagnostic; do not start a provider worker merely to seed UI data. Use deterministic synthetic fixtures for UI invariants or a local command such as `/name` when testing that path. Fixture-only banners (for example, missing task-created-channel provenance) are not real task controls or evidence that follow failed; fixtures also cannot authorize a real Start. A mocked frame clock is useful regression coverage, never a replacement for live frame-dependent assertions. A native permission refusal is a separate gate: do not add permissions, change TCC/Accessibility/Screen Recording or switch to an alternate bypass. DOM self-capture does not need Screen Recording.
4. **Try only supported, hypothesis-driven recovery.** Correct a proven fixture/selector/readiness/identity mistake and re-exercise the unchanged assertion. If launch state is suspect and relaunch is authorized, retain evidence, stop only the owned instance through its live supervisor, then use a fresh disposable instance with distinct free ports and verify readiness/identity again. Never restart the operator app or kill by stored PID/name. Fresh launch is an isolation experiment, not a promised visibility fix. One unchanged retry needs evidence of transient timing/infrastructure; deterministic failures need diagnosis, not reruns to green. Stop unchanged loops and stop when no useful safe hypothesis remains; keep missing frame telemetry and unsupported recovery explicit.
5. **Escalate only the unresolved required invariant after supported investigation.** If required assertions passed, finish quietly with exact limits, not a manual-visibility handoff. Otherwise name the still-failed invariant and why missing live/native evidence is necessary. Request manual visibility of the exact owned dev instance only when that is the supported next hypothesis and current policy permits seeking it, or an explicitly accepted fallback/blocker under the active task policy. Include instance/workspace/ports and current live ownership (or that it was stopped), tested revision/configuration, failed assertion, attempts/results, original error/log/DOM and inspected capture references, unavailable telemetry and the exact next action. Manual visibility alone is not a pass or an accepted fallback: after it changes, recheck the same failed scenario assertions (for changed follow: real resize/growth/follow, scrollback-pause, bottom-resume and adjacent outer-scroll behavior). Failed required smoke still blocks delivery unless the applicable authority explicitly accepts a disposition; do not silently substitute static evidence. Retain original failures even after recovery.

### Observed macOS case and remaining gap (T1513)

T1513 (2026-11-03) obtained working stock capture/dispatch/scroll/layout while temporary read-only diagnostics reported a hidden, unfocused document with zero animation callbacks. Native inspection separately reported app-hidden false and a main window on-screen; that did not prove WebView visibility. The live follow owner, [`useToolPreviewFollow.ts`](../src/features/session-interaction/hooks/useToolPreviewFollow.ts), schedules `requestAnimationFrame` and reacts to `ResizeObserver`; its [unit tests](../src/__tests__/PiToolPreviewFollow.test.tsx) stub those clocks/metrics and do not certify macOS rendering. A temporary native `window.show` experiment failed with HTTP `409`, `core:window:allow-show`; this was not a stock bounds/capture command, and no permission bypass was used. No operator clicking was established as the cause.

The base [`tauri.conf.json`](../src-tauri/tauri.conf.json) sets `backgroundThrottling: "disabled"`, but [`launch-dev.sh`](../launch-dev.sh) omits it in its generated replacement window array. A fresh diagnostic run explicitly retaining that setting still produced hidden/zero-frame live-follow failure: omission is not a sufficient explanation or proven fix. A later fresh run combining temporary startup `visible=true`, `focus=true`, `alwaysOnTop=true` and disabled throttling reported visible/focused state and **16 real frame callbacks**. Unchanged Edit/Write resize-follow, manual pause and resume assertions then passed without manual operator action; subsequent cap/Debug checks passed too. Original failures were retained and temporary source edits removed.

Those `get-dom-stats` visibility/focus/frame fields and startup edits were **temporary T1513 diagnostics**, not shipped fields on that command. T1515 subsequently adds the explicit disposable `--present-window` startup option described above; it is not a runtime show/focus endpoint or a guarantee of frame progress. The later `scroll-selector.documentVisibility` readback is supported, but is not a frame-progress probe. The combined result isolates neither a sole causal flag nor a universal fix, and is not a copy-paste recovery step. T1520 adds the bounded `get-rendering-status` observation, not launch-config parity or a universal visibility fix; this recipe grants no code/config/capability changes. If the opt-in still does not produce visible live progress, report that boundary honestly rather than promising presentation or silently substituting static evidence. Preserve the source task's durable evidence summary; expiring local logs are not a new smoke pass for this documentation.

## Smoke helpers

### Minimal Pi bridge smoke

`smoke_pi_bridge.sh` drives the bridge selected by `scripts/dev_bridge.sh`, then captures via the selected app's self-snapshot endpoint. It waits for health, opens the cockpit, opens a Pi session, sends a prompt, and captures the app DOM.

```bash
SCREENSHOT="tmp/screenshots/T0123-pi-bridge-smoke-$(date +%Y%m%d-%H%M%S).png"
PIVAN_DEV_BRIDGE_PORT=18123 \
PIVAN_CAPTURE_BRIDGE_PORT=17654 \
PIVAN_SMOKE_WINDOW_OWNER="Pivan Dev t0123" \
  scripts/smoke_pi_bridge.sh "$SCREENSHOT" \
  "Smoke test: reply with exactly 'pivan smoke ok' and do not edit files."
```

For deterministic UI-only smoke that avoids model/API dependency, use a local slash command:

```bash
scripts/dev_bridge.sh wait-health
scripts/dev_bridge.sh open-cockpit
scripts/dev_bridge.sh open-pi-session
sleep 3
scripts/dev_bridge.sh send-pi-input '/name SmokeBridge'
```

Expected state: cockpit is open, a Pi tab exists, and the active tab label is `SmokeBridge`.

### Wizard smoke helper

To smoke first-run setup without mutating a real workspace or Pi global config, launch an isolated dev app with a missing workspace root and run:

```bash
PIVAN_DEV_INSTANCE_ID=t0270 PIVAN_DEV_PORT=15270 PIVAN_DEV_BRIDGE_PORT=18270 \
  PIVAN_WORKSPACE_ROOT=/tmp/pivan-missing-t0270 ./launch-dev.sh
PIVAN_DEV_BRIDGE_PORT=18270 scripts/smoke_first_run_wizard.sh
```

The helper validates the wizard/prerequisite/Pi-readiness path, invalid-folder handling, and clone-confirmation surface without running `git clone`.

### Native Web Inspector capture

Start with [Memory investigation](memory-investigation.md) for dependency/fix
triage and shared-workspace prod/dev setup. [Web Inspector setup](web-inspector-memory-capture.md)
owns opt-in, manual capture and cleanup; the [CLI reference](web-inspector-cli.md)
owns automation/version/resource gates. Aggregate bridge exports do not replace
native heap retainers or Memory timelines. No inspection-enable command is added
to the production capture-only bridge.

### Production memory diagnostic export

Use the production-safe memory diagnostic export when a `pivan://localhost` app is already running and memory is high enough that restarting would lose evidence. The export is read-only and bounded: it combines About/build identity, WebView origin, verified physical-footprint buckets and process identities, WebKit helper and direct Pi child buckets, redacted per-process summaries, aggregate/per-session DOM/session/activity counters, and a redacted UI-profiler summary. It does not include raw prompts, transcripts, tool bodies, file contents, secrets, full command lines, or unbounded activity payloads.

From a production capture-only bridge or an isolated dev/prod-smoke bridge:

```bash
scripts/dev_bridge.sh health
scripts/dev_bridge.sh memory-diagnostic-export 15 > tmp/memory-diagnostic-export.json
```

Use the bridge command for automated profiling with About closed. About retains ordinary **Copy diagnostics** and explicit Web Inspector opt-in, but no clipboard memory export or memory-reclaim/restart action.

Interpretation guidance:

- Export schema is `pivan.memory-diagnostic.v2` (breaking migration from v1). Memory snapshots and maintained reports no longer serialize resident-size values or select a fallback metric. Require `attributionStatus: verified`, available primary status, and complete WebContent count before treating a total as valid. Unavailable values are null, not zero.
- Attribution reads the current app's launchd PID-domain WebKit XPC services, not process ages, names, PPIDs or shared coalitions. Public `proc_pid_rusage` supplies physical footprint and precise process-birth identity; cohort/service/birth checks detect exit or replacement during collection. Discovery output is bounded and drained while running; raw launchd environment output is never exported. Unsupported/changed command output fails closed.
- The toolbar retains its last complete footprint on failure, visibly marked stale with advancing age and measurement timestamp; without history it shows `?`. Stale/pending/cache replays do not generate growth warnings or fresh trend points. App identity changes clear history; native success/failure cache windows remain 30/5 seconds and polling remains one minute after settlement.
- Compare `webContent`, `webKitGpu`, `webKitNetworking`, direct Pi child, defunct Pi child, and `otherDirectChildren` buckets before attributing memory to a product leak.
- `memory.processes` contains PID, parent PID, nullable measured footprint/birth identity, elapsed seconds, state and executable basename; full commands and arguments stay excluded. Only verified measured WebContent footprints rank pressure diagnostic PIDs. Pi/direct-child buckets remain counts and redacted identities, not part of the primary total.
- DOM/lifecycle counters are proxies for mounted surfaces and activity-log volume; per-session lifecycle summaries include ordinal, connection/running/error flags, status, activity-entry counts, estimated JSON size, and type counts without session IDs or raw content. They do not expose WebKit IOSurface/backing-store allocation stacks.
- Additive `ownership` counters sample current Redux indexes and JS-owned services once on explicit bridge/script export. `editor` counts indexed tabs and their `contentChars`/`savedContentChars`; `agentDiff` and `indexedDiff` separately count records, `beforeAfterChars`, hunks and `hunkChars`. Sizes are **logical UTF-16 character slots**, not bytes or distinct strings: aliases across content/saved content, review tabs/registry and hunk/full-text buffers are counted separately. Do not sum them into heap or physical footprint.
- Scans use existing indexes without enumerating/copying full maps, cloning, encoding or serializing text: at most 512 tab indexes, 10,000 indexed diff records, 10,000 agent snapshots and 10,000 hunks per diff group. A group's `truncated: true` means its reported counts/sizes are lower bounds; unseen tabs also truncate agent-diff coverage. Unindexed/orphan map entries, other metadata, editor library/native caches and unreachable GC capacity are outside this projection. `ownership: null` means not sampled/unavailable, not empty or zero.
- `ownership.rpc` reports `sharedListeners` and `handlerRegistrations` in Pivan's shared event registry, `pendingResponseWaits` for its response-wait helper promises, and `pendingMutationSessions` for serialized mutation chains (sessions, not operation count). These are not all SDK/native IPC/callbacks and do not certify late native cleanup after a timeout. Reading them does not listen/unlisten, send, retry, stop, or clear anything; no session/request/event IDs or handler/content objects are exported.
- An explicitly open agent-diff review tab can intentionally retain snapshots after its source session registry is cleared. A nonzero review counter is not automatically a leak. These observations narrow ownership hypotheses; they are neither a heap census nor proof of a memory fix. No Inspector opt-in, live recording or forced GC is required by this export.
- Stable WebKit plateaus are not proof of a leak. File a follow-up leak-fix task only when repeated exports or profiler runs show bounded-repro growth and a contained source owner.

#### Passive session-shell lifetime observations (T1239)

The additive `sessionShellLifetime` field is a low-allocation alternative to a
full heap snapshot when checking whether old summary/callback objects can be
collected during ordinary work. It requires neither Inspector nor forced GC.

- The provider observes committed `workspaceSummary`, `renamePiSession` and
  `openPiSession` references, each from a separate effect scope. It does not wrap
  actions or change their identity, selection, launch or close behavior.
- Each role keeps at most **64 weak cells**. There is no strong historical target
  cache, reverse identity index, timer, finalizer, automatic export or payload scan.
  Registration reads only the previous cell to deduplicate consecutive identical
  nonnull observations; a target revisited later may count again. The window is
  bounded **observations**, not a globally unique object/version census.
- The existing explicit export reads at most **192 cells**, returning only
  `trackingStartedAtMs`, `supported`, `capacityPerRole` and per-role numbers:
  `observations`, `tracked`, `collected`, `notCollected`, `evicted`.
  `tracked = collected + notCollected`; `observations = tracked + evicted`.
  Evicted observations are unknown, never counted as collected. Unsupported
  WeakRef gives `supported: false, counts: null`; absent/invalid input is null,
  not a zero-collection result. No object/function IDs, names or payloads escape.
- `collected` means a tracked weak cell cleared. `notCollected` is **inconclusive**:
  GC timing/generations are nondeterministic, and current/alternate React renders
  legitimately retain some references. Neither number identifies an owner/path,
  measures memory, proves all old versions released, or certifies overnight safety.
- The local observation epoch resets on module/document load (including dev HMR).
  Compare build/cohort and `trackingStartedAtMs`; never assume cross-epoch
  continuity or interpret a reset/eviction as reclamation. Counts within the
  rolling window need not be monotonic. This cannot inspect a previous crashed heap.
- `WeakRef.deref()` keeps the result alive through the current JS job. Do **not**
  continuously poll, force GC or allocate pressure just to get a collection result.
  Use occasional explicit exports around ordinary work and subsequent idle time;
  keep a no-collection result inconclusive. A new installed build is required to
  observe its objects; this route never installs/restarts the operator app.

### UI-blocking profiler smoke

Use the production-safe UI-blocking profiler when typing or multi-session work feels stuttery and you need ranked event/action evidence without browser devtools or a source rebuild. It is off by default, keeps only bounded in-memory aggregate buckets, and uses the narrow production-safe `ui-profiler-*` bridge commands. For file-based opt-in diagnostics and backpressure guidance, see [state architecture](state-architecture.md#action-log-and-perf-trace).

```bash
# Start a fresh bounded collection window through the local bridge.
PIVAN_CAPTURE_BRIDGE_PORT="$PORT" node scripts/ui-blocking-profiler.mjs enable

# Exercise several Pi sessions and representative typing, then fetch ranked tables.
PIVAN_CAPTURE_BRIDGE_PORT="$PORT" node scripts/ui-blocking-profiler.mjs summary --limit=15

# Turn collection off when finished.
PIVAN_CAPTURE_BRIDGE_PORT="$PORT" node scripts/ui-blocking-profiler.mjs disable --limit=15
```

The summary ranks buckets by total blocking time and by frequency across Redux actions, Pi RPC handlers, file-watcher routes/dispatches, existing perf-trace timing points, and main-thread stalls. Main-thread stalls are attributed to recent safe event/action context when available; otherwise they use an explicit `unattributed` bucket. Metadata is bounded and redacts prompt/content/text/body/secret-like fields.

Screenshot: not required for the profiler itself because the durable evidence is the fetched JSON/table output; capture a visual screenshot only when validating a UI surface around the workload.

### Memory-retention diagnostics smoke

Use `scripts/memory_retention_smoke.mjs` as an **exclusive full-control fixture workload**, not a read-only production profiler. It records projected memory/DOM counters while switching Session, Indicators, Debug and Diff. The current tab layout is checked against source in portable tests; the helper probes Tech Spec availability and verifies active-tab readback instead of silently sampling an obsolete positional map.

What it captures:

- `get-memory`: verified physical-footprint buckets and known child counts, with unavailable values preserved.
- `get-dom-stats`: projected surface/lifecycle counters and active-tab label, **not raw state/DOM, top classes, viewport text or file paths**.
- Report `pivan.memory-retention.v3`: source/build/app/sample identity, observations and partial failure evidence. Older v2 consumers must adapt; reports remain private.
- Optional diff requires known baseline tab IDs and no existing diff tabs. It verifies one newly created active diff, rechecks that ID before closing and checks the close acknowledgement; it never closes all diff tabs. Exclusive control is still required—readback is not an atomic UI lock.

Prepare/admit an owned instance using the [manual diagnostic recipe](#operator-driven-manual-diagnostic-instance).
Resolve its actual port and app `pid:birth` identity; choose a new private output:

```bash
npm run memory-retention:smoke -- \
  --port "$PORT" --expected-app-identity "$APP_IDENTITY" --authorize-workload \
  --out "$OUT/surfaces.json" --settle-ms 750
# Optional: --diff-path /absolute/qualified/small/source-file
```

Both workload templates require explicit authorization/identity/output and a qualified
port; there is no default port or report path. Requests have 25-second/2-MiB bounds
and a default 15-minute cooperative run deadline (`--max-duration-ms` overrides it).
Existing outputs are refused before contact. Handled failures keep `ok: false`;
abrupt termination can leave incomplete output. No timeout proves target-work
cancellation, and failures never trigger automatic close/retry/kill.

If `--diff-path` is omitted, the helper still samples Cockpit tab transitions but skips the editor diff open/close leg. Use a small, stable source file for `--diff-path`; the goal is to exercise the diff/editor surface, not to benchmark a huge diff.

The helper prints numeric observations and reserves a new report with mode `0600`.
Keep it in private local storage (task scratch for managed work); share reviewed
summaries only. Raw build/process identities are not anonymous. Portable helper and
[bridge-boundary tests](../src/__tests__/profilingBridge.test.ts) are not live GUI proof.

Interpretation guidance:

- A stable WebContent/WebKit plateau is not automatically a product leak. Treat it as a candidate only when repeated samples show unbounded growth, a hidden mounted surface count stays unexpectedly high, or a specific transition creates memory that never plateaus/releases across a controlled repro.
- Primary `footprintTotalKb` includes only the backend and verified WebContent; GPU/Networking helpers and Pi children are separate diagnostics. Helper failure does not invalidate a complete primary sample.
- `directPiChildren` is expected while live Pi sessions or dev helpers are running. `defunctDirectPiChildren > 0` is cleanup/reaping evidence, not an explanation of footprint pressure.
- DOM counts are proxies for mounted/hidden policy; they do not expose WebKit layer/IOSurface ownership or allocation stacks.
- Dev builds include Vite/React/debug overhead and are not a substitute for production profiling.

Safety and profiling boundary:

- Do not relaunch, kill, or instrument a currently open production app without explicit task/operator approval.
- Native SDK reports, stack logging, Instruments and full-control production workloads need their own admitted method/target authority; do not change protections to force access.
- Use production profiles or approved launch-time profiling for conclusions about the production WebKit graphics/backing-store owner. Use this smoke to make future repros repeatable and to identify which surfaces/process buckets deserve deeper profiling.

For an already-running production app, use the [capture-only memory export](#production-memory-diagnostic-export), not a full-smoke launch, `get-memory` or a UI workload. Resolve the exact target/port and preserve its sessions. A separately authorized owned release fixture can use full control, but is not passive production observation.

### Session lifecycle memory leak profile

Use `scripts/session_lifecycle_memory_profile.mjs` when the question is whether repeated Pi session open → local prompt → close → settle cycles retain memory over time. This profiler complements `memory_retention_smoke.mjs`: instead of switching representative surfaces once, it repeats the session lifecycle and compares post-close settled samples across cycles.

Use the same [owned-fixture admission and bounds](#memory-retention-diagnostics-smoke).
The baseline must have known empty session/activity/diff/DOM ownership counters;
the driver binds input/close to the session ID returned by its own open command.
Do not interact with its UI or run another controller concurrently.

```bash
npm run session-lifecycle:profile -- \
  --port "$PORT" --expected-app-identity "$APP_IDENTITY" --authorize-workload \
  --cycles 3 --post-close-ms 30000,120000 --out "$OUT/lifecycle.json"
```

`--post-close-ms` lists **sequential extra waits** (30 seconds then another 120),
not absolute checkpoints; each sample records elapsed time since close. Prompt
settle timers do not certify provider completion or a GC barrier. A maximum of 100 cycles,
10 extra idle checkpoints per cycle and finite numeric options are enforced; `--help` does not contact a target.

For quick smoke of the profiler mechanics, use a shorter settle list such as `--cycles 1 --post-close-ms 1000`. Do not treat a short smoke as leak evidence; it only proves the bridge lifecycle and report writer work.

What it captures per sample:

- build/version identity from `get-about-info` (version, build mode, commit, dev instance, ports, pid);
- `get-memory` verified primary/backend/WebContent footprints, separate GPU/Networking helper footprints and direct/defunct/other child counts; report schema `pivan.session-lifecycle-memory.v3`, with app/sample identity and nullable unknown measurements/counters (v2 consumers must adapt);
- `get-dom-stats` surface proxies (element/hidden counts, cockpit tab, Pi session surfaces, editor/diff surface counts);
- projected lifecycle counts (Pi RPC, running/connected/registered sessions, questions, activity and diff records); no raw state/DOM or dynamic status/type payloads.

Safety and redaction:

- The default `/name` control needs no model workload. Custom prompts may invoke real providers/tools; the explicit workload grant must cover that. A leading slash is descriptive, not a safety certification.
- The JSON records prompt lengths and local slash-command status only. It does not write raw prompts, transcript text, tool-result content, or session IDs.
- The profiler uses bridge-visible process/DOM/session diagnostics only. It does not run root `footprint`, Instruments, MallocStackLogging, or relaunch/kill production apps.

Interpretation:

- `released` is a footprint classification: final settled value returned within the baseline window, not proof that every native object was released.
- `plateau` means settled samples stayed inside the documented threshold; a stable WebKit/WebContent plateau is not a leak by itself.
- `monotonic-growth` means every independently measured settled cycle grew beyond the per-cycle threshold and net growth exceeded the total threshold. Missing/unverified footprint, missing IDs or cached samples reused anywhere including baseline yield insufficient data. Unknown owner counters are not a zero-owner witness. Changed app identity/helper counts invalidate comparison; unchanged counts alone do not prove unchanged helper births. Retain build/cohort/settle and dominant-bucket evidence for further investigation.
- `inconclusive` means the run needs longer settle windows, more cycles, production-smoke confirmation, or deeper profiling before claiming a retained-memory leak.

These templates make controlled workload mechanics repeatable, not a proven WebKit graphics reproducer. Native ownership needs separately admitted evidence; neither mocks nor a low post-close footprint establish a cure.

## Native snapshot feasibility decision (T1520)

**Defer replacement; retain labeled `self-dom`.** Current capture uses html2canvas
with clone-only color normalization, then the native PNG validator/atomic writer;
it is DOM reconstruction, not WebKit/native pixels. Unsupported CSS, canvas/media
and color reproduction can differ from the real viewport. Native feasibility here
is source/API inspection, **not an implemented or tested snapshot**.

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

Evidence: current native inspection/screenshot source and local Xcode SDK public
`WKWebView.h`/`WKSnapshotConfiguration.h` inspected; no snapshot call, new dependency,
permission/configuration or capture replacement was introduced. A separate bounded
native experiment could establish fidelity/visibility before any adoption decision.

## Architecture and source routing

Backend:

- `src-tauri/src/dev_bridge.rs` — local HTTP server, bridge modes, command envelope, and frontend-result wait.
- `src-tauri/src/screenshot_ops.rs` — validates and writes frontend-rendered self-snapshot PNGs.
- Started from `src-tauri/src/lib.rs` during Tauri setup.

Frontend:

- `src/services/devBridgeEvents.ts` — Tauri event subscription wrapper.
- `src/hooks/useDevBridge.ts` — global bridge command handling and observation lifetime.
- `src/lib/renderingStatus.ts` — injected bounded rendering sample/identity/deadline logic.
- `src/surfaces/PiSessionPanel.tsx` — Pi session shell/provider, sidebar session list, cockpit dock, `open-pi-session`, and `send-pi-input` routing.
- `src/features/session-interaction/ui/PiHarnessPanel.tsx` — receives `send-pi-input` through the normal harness send path.

Scripts:

- `scripts/dev_bridge.sh`
- `scripts/capture_app_window.sh`
- `scripts/smoke_pi_bridge.sh`
- `scripts/launch_prod_smoke_bridge.sh`
- `scripts/smoke_first_run_wizard.sh`

Prefer semantic bridge commands over moving state into Redux just to make it scriptable. `dispatch` is an escape hatch for setup/debugging; happy-path smoke tests should use user-intent commands such as `open-cockpit`, `open-pi-session`, `send-pi-input`, or future semantic commands.

## Owned development processes

For read-only leftovers inventory use `node scripts/dev_process_audit.mjs inventory`.
`node scripts/dev_process_audit.mjs cleanup` is dry-run; `cleanup --execute` sends
explicit TERM only for separately authorized owned processes. Never broadly kill
apps or delete directories; Git worktrees and children containing `.git` are preserved.
For task resources use [scheduler ownership](task-scratch.md#automatic-terminal-task-retention),
not model-initiated worktree removal/retention apply. Read-only worktree inventory is
available through `pivan-harness worktree-audit` (read-only; removal options were dropped in T1743).
An inventory is not cleanup permission.

## Caveats

- Capture-only production bridge is for self-snapshot screenshots, not general production automation.
- Full production bridge use remains an explicit smoke opt-in through `PIVAN_SMOKE_BRIDGE=1`; do not use `PIVAN_DEV_BRIDGE` for production full-control smoke.
- Pi session tab/list state is local React state in `PiSessionShellProvider`, so not every state transition can be driven through Redux alone.
- `send-pi-input` can depend on model/API availability unless the input is local, such as `/name`.
- Screenshots review current live Tauri DOM state; browser/Vite preview screenshots are not equivalent. Neither proves animation-frame progress; use the [layered diagnosis](#hidden-webview-diagnosis-and-recovery) for hidden WebViews.
