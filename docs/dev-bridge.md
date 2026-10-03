# Pivan — Bridge and Screenshot Smoke Tests

The bridge is Pivan's local HTTP control surface for task smoke tests. It lets scripts drive a live Tauri app, inspect state/DOM, set up UI state, and request app-owned screenshots without manual clicking.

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
- Production capture-only mode accepts `capture-self`, `memory-diagnostic-export`, plus the narrow `ui-profiler-enable`, `ui-profiler-summary`, `ui-profiler-reset`, and `ui-profiler-disable` diagnostics. These commands do not drive UI intent; screenshots render current DOM state, the memory export only reads bounded diagnostics, and profiler commands only toggle/fetch the bounded in-memory UI-blocking profiler.
- Ports come from `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_SMOKE_BRIDGE_PORT`, `PIVAN_CAPTURE_BRIDGE_PORT`, or `PIVAN_PROD_BRIDGE_PORT`; default is `17654`.

## Quick path for task smoke

1. **Prepare the task worktree** so local binaries exist:
   ```bash
   scripts/prepare_dev_checkout.sh
   ```
2. **Launch the app** with an explicit task instance when repeatability matters:
   ```bash
   PIVAN_DEV_INSTANCE_ID=t0123 PIVAN_DEV_PORT=15123 PIVAN_DEV_BRIDGE_PORT=18123 \
     PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
   ```
3. **Wait for both bridge layers** before driving the app:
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

Do not launch `src-tauri/target/debug/Pivan` directly for dev smoke; Vite will not be running and the webview can be blank.

## Launch modes

### Dev build

For ordinary feature work, launch from the repo or task worktree:

```bash
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
```

Feature worktrees get isolated Vite/bridge ports and a unique dev app id. Use the bridge port printed by `launch-dev.sh`, or set all ports explicitly as shown in the quick path.

`launch-dev.sh` runs the existing `npm run bundled-pi:prepare` prerequisite before detaching Tauri. A fresh checkout installs the pinned Pi bundle; a warm checkout verifies and reuses it. Preparation errors return nonzero directly to the caller without printing a launch-success message or falling back to system Pi. After preparation succeeds, `wait-health` is still required to verify actual app readiness. If a later Pi session start is rejected, its tab retains the original startup diagnostic in an error state instead of staying Connecting; close it and open a new session after correcting the reported prerequisite.

Use `wait-health` immediately after launch. It waits for `/health` and for the frontend bridge handler to complete a safe `get-state`; this avoids the startup window where Rust is listening but the UI has not subscribed yet.

### Disposable development smoke (recommended for task fixtures)

Port/app labels alone do **not** isolate HOME or override persisted workspace selection.
Use the explicit disposable launcher when smoke must never select the operator workspace:

```bash
# Prepare dependencies in the source worktree first; no host tool installation is automatic.
scripts/prepare_dev_checkout.sh
SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
# Create your compatible disposable fixture at "$SCRATCH/fixture" first.
# Required markers: README.md, AGENTS.md, epics/, .agents/skills/.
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

To exercise **this launcher's source checkout** instead of installed/ambient harness
commands, add `--source-harness` to `start`. Omit it for the unchanged default:

```bash
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$SCRATCH" --workspace "$SCRATCH/fixture" --instance t0123source \
  --port 15133 --bridge-port 18133 --source-harness
```

For lifecycle storage and exact-file sync qualification, use the source-owned
controller with a **fresh** scratch child:

```bash
python3 scripts/smoke_lifecycle_records.py --scratch "$SCRATCH/lifecycle-story" \
  --instance t1125story --port 15125 --bridge-port 18125
```

It opts into `start --native-git-sync` only for the validated disposable workspace,
then enables that workspace's saved preference through the real Settings controls.
The flag sets the dev build gate explicitly; inherited native-sync environment is
still stripped and ordinary launch stays unchanged/Off. Selected-root preference
and native admission remain independent. The controller proves canonical and legacy
closure consumption, real app-owned exact-file commits, unrelated index/artifact
preservation and explicit inactive migration; the final fixture Start drives the
ordinary Pi lifecycle flush instead of waiting through cleanup cooldowns. No operator
workspace/settings or installed runtime are touched. Retain receipt, bridge/helper
logs, result JSON, inspected screenshots and owned stop proof.

Source mode resolves the physical checkout (including source aliases), CLI package
and selected Python. Before creating the run or launching the app, it probes the
exact source CLI's version and nonmutating app capabilities (10 seconds per probe,
16 KiB accepted output). Missing/broken source, unusable Python or incompatible
capabilities fail closed: repair that checkout, never substitute an installed helper.
Interpreter selection still belongs to `python_runtime.sh`; no Python is installed.
A fresh run-local `pivan-harness` adapter leads child PATH and is selected by the
existing debug-only `PIVAN_APP_OPERATIONS_CLI` seam. Parent/global/installed routing
is untouched; argv, stdin, output and exit status pass through without shell evaluation.

The additive `receipt.json.harness` object records `mode`, physical `checkout`,
`cli`, `python`, `adapter`, `probe` and `invocationMarker`; it survives ready/failed/
stopped writes. Its absence means default/legacy mode, not source provenance.
The marker (`harness-invocation.json`) atomically retains only the **last dispatch**:
CLI/Python paths, PID/parent PID, `kind` (`app` or `cli`) and `event: dispatch`.
It contains no argument list, request body or environment and is not an invocation
history. A probe does not create this marker. Neither readiness nor a marker alone
proves a successful native operation: correlate an actual app response and app PID
with an `app` dispatch's parent PID. Keep that separate smoke evidence before later
calls replace the marker. Selection is observational, not an immutable source-tree
attestation; source edits after launch require fresh validation/smoke. Stop retains
the receipt/marker, and old receipts still work with `stop`. This option does not
verify installed-app behavior or permit provider workers/operator-state mutation.

The fixture must resolve strictly inside the declared existing scratch root. It must
contain no symlinks; a symlink alias **to** a scratch/fixture root is canonicalized.
The alphanumeric instance name selects a **fresh** scratch child, separate from the
fixture. Reusing a run directory or any of the three occupied/duplicate ports fails
rather than killing occupants or silently selecting another port. Use different
instance names, fixtures and ports for independent runs.

The launcher creates a fresh HOME, persisted `workspace.json`, config, temp files,
state logs, repository/worktree roots and a `receipt.json` under that instance.
No operator settings, Pi sessions or credentials are copied. Child environment is
allowlisted: executable PATH, locale and selected Apple SDK settings are retained;
Cargo/Rustup roots are resolved before HOME changes, and a python3-only adapter
retains the interpreter selected by `python_runtime.sh`. Checkout build/dependency
caches and those explicit toolchain roots remain shared prerequisites. Missing tools
fail with diagnostics; prepare dependencies first. This is routing/state isolation,
**not a security sandbox** for arbitrary fixture code, toolchain config or executables.
Never supply live task content for execution or interact with the operator app.

Inherited shell hooks, stale `TAURI_CONFIG`, task/epic/source/GUI routing and provider
credentials are not forwarded. The `env -u` entry prevents BASH_ENV/ENV hooks before
the wrapper starts; no launcher can undo a hook already run by the calling shell.
Ordinary `launch-dev.sh` defaults, bundled-Pi preparation and production selection
are unchanged. A failed bundled-Pi preparation retains its exit code and launch log.

`receipt.json` distinguishes `starting`, `ready`, `stopped` and `failed`, recording
absolute workspace/HOME/log paths, instance, ports and supervisor/launch/app PIDs.
Readiness reuses `wait-health`, then checks `get-about-info.result.about` for the
exact workspace, development mode, instance/ports and an app PID in the supervisor's
owned process group. Logs (`launch.log`, `readiness.log`, `supervisor.log`) and
`about.json` remain in the run directory on failure. A bounded timeout is not success.

`stop` requests shutdown via a run-owned file. Only the live supervisor signals its
own process group (including Vite); stored PIDs never authorize process kills. It
retains evidence and reports incomplete cleanup/remaining PIDs rather than using a
broad kill or force-deleting directories. If the supervisor is externally killed,
inspect the receipt and process ownership manually; a stale receipt is not safe
kill authority. Do not start Pi/provider workers in ordinary launch-isolation smoke.
For provider-free script-evidence/phase/Resume qualification, prepare the exact
source-owned `tools/pivan-harness/tests/fixtures/task_evidence_rpc_driver.py
--prepare <scratch-child> --durable-evidence` (or `--explicit-phase`) and use
`--source-harness --rpc-fixture task-evidence`. The guarded opt-in checks that exact
driver and disposable marker, strips credentials/routing, and never inherits an
ambient Pi override. The old native-recovery fixture and launch mode are removed.

Prefer the owning controllers `scripts/smoke_task_evidence.py` and
`scripts/smoke_task_phase_separation.py` with fresh `--scratch`, `--instance`,
`--port` and `--bridge-port`. Actual app Start creates v3/journal2 from absent
metadata. Real helpers/Git execute checks and failures. The evidence story performs
actual disconnected Resume, preserves original observations, repairs source,
assesses publication, supplies exact provider-fixture squash proof, closes without
a helper notification channel and checks byte-identical cleanup replay.
`app-created-default.json`, `workers.jsonl`, `helpers.jsonl`, source-dispatch markers
and result files separate fresh creation, worker identity, facts, close and cleanup.

`task_completion_fixture.py` with `--rpc-fixture task-completion` and
`smoke_task_completion.py` separately composes actual helper publication, native
acceptance and exactly one independently approved successor. Provider transport is
fixture data; helpers, Git, native authority and dispatcher are real. Neither story
certifies live GitHub, installed-app adoption or consent for another task. Controllers
stop only their owned app groups. Inspect PNGs and promote with `pr_smoke_assets.sh`;
DOM capture is not native keyboard/Accessibility/TCC certification.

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

For full UI-driving production smoke, use the helper that launches the installed app binary with bridge env inherited. The explicit `PIVAN_SMOKE_BRIDGE=1` mode used by the helper disables the release single-instance lock so smoke can run alongside an active operator app without killing it. Release builds ignore `PIVAN_WORKSPACE_ROOT` as a live workspace fallback, so the helper uses that variable only as smoke input: it writes an isolated persisted `workspace.json` under a temporary HOME before launch. If you need to exercise `/Applications/Pivan.app` instead of the default `$HOME/Applications/Pivan.app`, pass `PIVAN_PROD_APP_PATH=/Applications/Pivan.app` explicitly:

```bash
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace scripts/launch_prod_smoke_bridge.sh
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace PIVAN_DRY_RUN=1 scripts/launch_prod_smoke_bridge.sh
```

Do not rely on `PIVAN_SMOKE_BRIDGE=1 open "Pivan.app"`; LaunchServices is not reliable for passing shell env vars into the app, and production workspace selection must come from persisted startup setup state.

## Command wrapper

Use `scripts/dev_bridge.sh` instead of hand-written `curl` for routine work. Run `scripts/dev_bridge.sh help` for the exact current usage.

Core commands by category:

- Health/readiness: `health`, `wait-health` (`wait-health [timeout-ms]` is the standard post-launch gate).
- State/diagnostics: `get-state`, `get-memory`, `get-dom-stats`, `memory-diagnostic-export`, and `ui-profiler-*` production-safe responsiveness profiler commands.
- Cockpit/Pi flow: `open-cockpit`, `toggle-cockpit`, `open-pi-session`, `send-pi-input` (`/name` avoids model/API dependency).
- Diff/tab flow: `open-git-diff`, `close-active-tab`, `close-all-diff-tabs`.
- DOM assertions: `assert-selector`, `wait-for-selector`, `assert-text`, `wait-for-text` (failures return HTTP `409`).
- DOM interactions: `click-selector`, `contextmenu-selector`, `focus-selector`, `press-escape-selector`, `set-input-value`, `scroll-selector`.
- State setup/debug: `dispatch`; prefer semantic commands for happy-path smoke.
- Screenshot internals: `capture-self` (called by `capture_app_window.sh`).
- Raw/debug: `raw`.

Examples: `scripts/dev_bridge.sh get-state`, `scripts/dev_bridge.sh capture-self tmp/screenshots/self.png`, `scripts/dev_bridge.sh wait-for-text 'SmokeBridge' 5000`, `scripts/dev_bridge.sh open-git-diff "$PWD/src/App.tsx"`, `scripts/dev_bridge.sh raw '{"type":"open-cockpit"}'`.

### Tooltip focus and Escape smoke (full bridge only)

```bash
scripts/dev_bridge.sh focus-selector '.memory-indicator' 0
scripts/dev_bridge.sh wait-for-selector '.memory-details-surface[role="dialog"]' 5000
scripts/dev_bridge.sh capture-self tmp/screenshots/tooltip-focus.png
scripts/dev_bridge.sh press-escape-selector '.memory-indicator' 0
scripts/dev_bridge.sh wait-for-selector 'body:not(:has(.memory-details-surface))' 5000
```

Both commands accept a nonempty CSS selector and optional nonnegative safe-integer index (default `0`). Invalid selectors/indexes, missing HTML targets, and failed focus return structured failures and nonzero CLI exits. Focus succeeds only when `document.activeElement` is the addressed light-DOM target; it does not alter tabindex or disabled state. Already-focused targets succeed.

Escape dispatches a synthetic bubbling, cancelable `keydown` with `key`/`code` `Escape` to the addressed target without focusing it. `escapeDispatched`, `defaultPrevented`, and `isTrusted: false` describe delivery, not application handling; cancellation is successful delivery. Assert tooltip closure separately. This is not trusted/native input, Tab navigation, arbitrary keys, shadow-DOM traversal, or accessibility certification. Neither command is allowed in production capture-only mode.

### Command result semantics

Bridge commands are sent as JSON to `POST /command`. Full bridge mode emits the command to the frontend, waits for the frontend handler, and returns a structured result. The frontend listener stays subscribed for its mounted lifetime; commands read current committed state without unsubscribe/re-subscribe gaps during RPC or watcher updates:

```json
{
  "ok": true,
  "accepted": "get-state",
  "requestId": "bridge-...",
  "result": { "ok": true, "tabCount": 3 }
}
```

If a smoke assertion fails, the bridge returns HTTP `409` and `curl -f`/the wrapper exits non-zero. Scoped `assert-text`/`wait-for-text` failures include the selector match count and up to 4096 characters of observed text, with explicit truncation. Unscoped failures never implicitly dump page/session text; successful results are unchanged. If no frontend result arrives before `responseTimeoutMs`/`timeoutMs`, it returns HTTP `504`. `capture-self` is available in production capture-only mode and writes an in-app DOM-rendered PNG without macOS Screen Recording.

## Screenshot capture

Use Pivan's in-app self-snapshot bridge for normal task screenshots. It renders the app DOM to a PNG from inside the frontend and asks the Rust backend to write the file, avoiding macOS Screen Recording/TCC, window IDs, and desktop visibility issues.

```bash
SCREENSHOT="tmp/screenshots/T0123-window-smoke-$(date +%Y%m%d-%H%M%S).png"
PIVAN_CAPTURE_BRIDGE_PORT=17654 scripts/capture_app_window.sh "$SCREENSHOT"
```

The helper captures the Pivan app instance that owns the selected bridge port. The optional second argument is retained only for backwards compatibility and is ignored; pass a CSS selector as the third argument to capture a specific DOM subtree.

`capture_app_window.sh`:

1. verifies the bridge is healthy and advertises `capture-self`;
2. sends a `capture-self` command to the app frontend;
3. renders the current app DOM to a PNG data URL without `screencapture`;
4. asks the Rust backend to write the PNG and verify its signature;
5. prints the output path and capture metadata.

If `capture-self` fails, record the helper output. Screen Recording/TCC settings are not relevant to this path.

### Smoke evidence contract

Every E0007 task needs a final smoke phase before close.

- **Visual UI behavior:** launch the app, exercise the changed behavior end to end and adjacent surfaces likely to regress, save a targeted screenshot under `tmp/screenshots/`, and record the exact path.
- **Non-visual or docs-only behavior:** screenshots can be omitted only when they would not prove the change better than textual evidence. Record `Screenshot: not applicable — <reason>` and alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, memory output, or command logs.
- **Capture failures:** repeated screenshot failure is not completion evidence by itself. Record a valid PNG path or an explicit operator-accepted blocker/fallback with `capture_app_window.sh` and `prod_app_identity.sh` diagnostics.
- **PR assets:** when automatic visual smoke captured screenshots and a source branch exists, run `scripts/pr_smoke_assets.sh --task <TNNNN> --label "<scenario>" --screenshot <path>`, commit the generated `.github/pr-assets/<task-id>/` files, and include the durable GitHub file links in the PR body/comment. Treat those committed files as 30-day retention-limited review evidence, not permanent archives; `python3 scripts/pr_smoke_assets_retention.py --days 30` dry-runs cleanup by Git last-commit date, and `--execute` performs the tracked-file deletion only for scoped retention tasks.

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

For public WebKit opt-in, privacy/lifetime, isolated release-path acceptance and
A/B/C native capture, use [Web Inspector memory capture](web-inspector-memory-capture.md).
That document records development and operator-assisted isolated release capture
proof, fixture Git-isolation requirements and tool limitations. The aggregate bridge exports below do not replace
native heap retainers or Memory timelines. No inspection mutation command is added
to the production capture-only bridge.

### Production memory diagnostic export

Use the production-safe memory diagnostic export when a `pivan://localhost` app is already running and memory is high enough that restarting would lose evidence. The export is read-only and bounded: it combines About/build identity, WebView origin, verified physical-footprint buckets and process identities, WebKit helper and direct Pi child buckets, redacted per-process summaries, aggregate/per-session DOM/session/activity counters, and a redacted UI-profiler summary. It does not include raw prompts, transcripts, tool bodies, file contents, secrets, full command lines, or unbounded activity payloads.

From a production capture-only bridge or an isolated dev/prod-smoke bridge:

```bash
scripts/dev_bridge.sh health
scripts/dev_bridge.sh memory-diagnostic-export 15 > tmp/memory-diagnostic-export.json
```

The same export is available in the app from About → Diagnostics → **Copy memory export**, which copies the bounded JSON to the clipboard for attachment to a task or PR. Prefer the bridge command for automation because it records the exact command output, and prefer the About button when the operator needs an immediate clipboard artifact from the visible app.

Interpretation guidance:

- Export schema is `pivan.memory-diagnostic.v2` (breaking migration from v1). Memory snapshots and maintained reports no longer serialize resident-size values or select a fallback metric. Require `attributionStatus: verified`, available primary status, and complete WebContent count before treating a total as valid. Unavailable values are null, not zero.
- Attribution reads the current app's launchd PID-domain WebKit XPC services, not process ages, names, PPIDs or shared coalitions. Public `proc_pid_rusage` supplies physical footprint and precise process-birth identity; cohort/service/birth checks detect exit or replacement during collection. Discovery output is bounded and drained while running; raw launchd environment output is never exported. Unsupported/changed command output fails closed.
- The toolbar retains its last complete footprint on failure, visibly marked stale with advancing age and measurement timestamp; without history it shows `?`. Stale/pending/cache replays do not generate growth warnings or fresh trend points. App identity changes clear history; native success/failure cache windows remain 30/5 seconds and polling remains one minute after settlement.
- Compare `webContent`, `webKitGpu`, `webKitNetworking`, direct Pi child, defunct Pi child, and `otherDirectChildren` buckets before attributing memory to a product leak.
- `memory.processes` contains PID, parent PID, nullable measured footprint/birth identity, elapsed seconds, state and executable basename; full commands and arguments stay excluded. Only verified measured WebContent footprints rank pressure diagnostic PIDs. Pi/direct-child buckets remain counts and redacted identities, not part of the primary total.
- DOM/lifecycle counters are proxies for mounted surfaces and activity-log volume; per-session lifecycle summaries include ordinal, connection/running/error flags, status, activity-entry counts, estimated JSON size, and type counts without session IDs or raw content. They do not expose WebKit IOSurface/backing-store allocation stacks.
- Stable WebKit plateaus are not proof of a leak. File a follow-up leak-fix task only when repeated exports or profiler runs show bounded-repro growth and a contained source owner.

### UI-blocking profiler smoke

Use the production-safe UI-blocking profiler when typing or multi-session work feels stuttery and you need ranked event/action evidence without browser devtools or a source rebuild. It is off by default, keeps only bounded in-memory aggregate buckets, and uses the narrow production-safe `ui-profiler-*` bridge commands. For file-based opt-in diagnostics and backpressure guidance, see [state architecture](state-architecture.md#action-log-and-perf-trace).

```bash
# Start a fresh bounded collection window through the local bridge.
node scripts/ui-blocking-profiler.mjs enable

# Exercise several Pi sessions and representative typing, then fetch ranked tables.
node scripts/ui-blocking-profiler.mjs summary --limit=15

# Turn collection off when finished.
node scripts/ui-blocking-profiler.mjs disable --limit=15
```

The summary ranks buckets by total blocking time and by frequency across Redux actions, Pi RPC handlers, file-watcher routes/dispatches, existing perf-trace timing points, and main-thread stalls. Main-thread stalls are attributed to recent safe event/action context when available; otherwise they use an explicit `unattributed` bucket. Metadata is bounded and redacts prompt/content/text/body/secret-like fields.

Screenshot: not required for the profiler itself because the durable evidence is the fetched JSON/table output; capture a visual screenshot only when validating a UI surface around the workload.

### Memory-retention diagnostics smoke

Use `scripts/memory_retention_smoke.mjs` when investigating renderer/process memory retention or validating changes near Cockpit Session, General, AI Trace, Diff, editor diff, markdown, or process-tree diagnostics. The helper is reusable task evidence, not a production profiler: it records bridge-accessible memory buckets plus DOM/surface proxies while switching representative surfaces.

What it captures:

- `get-memory` buckets: backend plus verified WebContent physical footprint, separate GPU/Networking helper footprint/status, and direct Pi/defunct/other child counts. The retention report is `pivan.memory-retention.v2`; unknown footprints are explicit and no process-tree resident-size total is produced.
- `get-dom-stats` proxies: total/hidden elements, details/pre/code counts, active Cockpit tab, Session rows, General quadrants, AI Trace rich surfaces, Diff pane state, Pi session panels, markdown previews, editor surfaces, and top tags/classes.
- Surface transitions: Cockpit open, Session, General, AI Trace, Session return, optional editor diff open/close, and Cockpit Diff.

Run it against an isolated dev app:

```bash
# From a task worktree.
scripts/prepare_dev_checkout.sh

PIVAN_DEV_INSTANCE_ID=t0471 PIVAN_DEV_PORT=15371 PIVAN_DEV_BRIDGE_PORT=18371 \
  PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh

PIVAN_DEV_BRIDGE_PORT=18371 scripts/dev_bridge.sh wait-health 60000
PIVAN_DEV_BRIDGE_PORT=18371 scripts/dev_bridge.sh get-memory

PIVAN_DEV_BRIDGE_PORT=18371 npm run memory-retention:smoke -- \
  --port 18371 \
  --out tmp/memory-retention-smoke.json \
  --diff-path src/features/preferences/ui/MemoryIndicator.tsx \
  --settle-ms 750
```

If `--diff-path` is omitted, the helper still samples Cockpit tab transitions but skips the editor diff open/close leg. Use a small, stable source file for `--diff-path`; the goal is to exercise the diff/editor surface, not to benchmark a huge diff.

The helper prints a compact line per sample and writes the full JSON report to `--out`. Keep full reports under `tmp/` unless the task explicitly needs a durable artifact. For PRs, summarize the before/after lines and attach a screenshot only when the task changed a visual surface. For non-visual diagnostics/docs changes, record `Screenshot: not applicable — memory/DOM JSON and command output are the primary evidence`.

Interpretation guidance:

- A stable WebContent/WebKit plateau is not automatically a product leak. Treat it as a candidate only when repeated samples show unbounded growth, a hidden mounted surface count stays unexpectedly high, or a specific transition creates memory that never plateaus/releases across a controlled repro.
- Primary `footprintTotalKb` includes only the backend and verified WebContent; GPU/Networking helpers and Pi children are separate diagnostics. Helper failure does not invalidate a complete primary sample.
- `directPiChildren` is expected while live Pi sessions or dev helpers are running. `defunctDirectPiChildren > 0` is cleanup/reaping evidence, not an explanation of footprint pressure.
- DOM counts are proxies for mounted/hidden policy; they do not expose WebKit layer/IOSurface ownership or allocation stacks.
- Dev builds include Vite/React/debug overhead and are not a substitute for production profiling.

Safety and profiling boundary:

- Do not relaunch, kill, or instrument a currently open production app without explicit task/operator approval.
- Do not run root-only `footprint`, MallocStackLogging, Instruments, or production full-control smoke against the live app unless the task explicitly authorizes that profiling path.
- Use production profiles or approved launch-time profiling for conclusions about the production WebKit graphics/backing-store owner. Use this smoke to make future repros repeatable and to identify which surfaces/process buckets deserve deeper profiling.

For lightweight production memory checks, launch the production smoke bridge, run `wait-health`, exercise cockpit/Pi flow, record `get-memory`, and capture the app DOM through `capture_app_window.sh`. That path still records process-level evidence only; it is not a replacement for an approved profiler capture.

### Session lifecycle memory leak profile

Use `scripts/session_lifecycle_memory_profile.mjs` when the question is whether repeated Pi session open → local prompt → close → settle cycles retain memory over time. This profiler complements `memory_retention_smoke.mjs`: instead of switching representative surfaces once, it repeats the session lifecycle and compares post-close settled samples across cycles.

Run it against an isolated dev app and keep the JSON under `tmp/` unless a task explicitly asks for a durable artifact:

```bash
PIVAN_DEV_INSTANCE_ID=t0535 PIVAN_DEV_PORT=15535 PIVAN_DEV_BRIDGE_PORT=18535 \
  VITE_PIVAN_STATE_LOG_DEFAULT=off PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
PIVAN_DEV_BRIDGE_PORT=18535 scripts/dev_bridge.sh wait-health 60000
PIVAN_DEV_BRIDGE_PORT=18535 npm run session-lifecycle:profile -- \
  --port 18535 \
  --cycles 3 \
  --post-close-ms 30000,120000 \
  --out tmp/session-lifecycle-memory-profile.json
```

For quick smoke of the profiler mechanics, use a shorter settle list such as `--cycles 1 --post-close-ms 1000`. Do not treat a short smoke as leak evidence; it only proves the bridge lifecycle and report writer work.

What it captures per sample:

- build/version identity from `get-about-info` (version, build mode, commit, dev instance, ports, pid);
- `get-memory` verified primary/backend/WebContent footprints, separate GPU/Networking helper footprints and direct/defunct/other child counts; report schema `pivan.session-lifecycle-memory.v2`, with app/sample identity and nullable unavailable measurements;
- `get-dom-stats` surface proxies (element/hidden counts, cockpit tab, Pi session surfaces, editor/diff surface counts);
- lifecycle counters (Pi RPC session count, connected/running counts, registered cockpit session count, active questions, sessions with errors, activity-log entry count, estimated activity-log character size, status/type counts).

Safety and redaction:

- The default prompt is a local `/name` command; no external model/API-heavy prompt is required.
- The JSON records prompt lengths and local slash-command status only. It does not write raw prompts, transcript text, tool-result content, or session IDs.
- The profiler uses bridge-visible process/DOM/session diagnostics only. It does not run root `footprint`, Instruments, MallocStackLogging, or relaunch/kill production apps.

Interpretation:

- `released` means the final settled sample returned within the conservative baseline window.
- `plateau` means settled samples stayed inside the documented threshold; a stable WebKit/WebContent plateau is not a leak by itself.
- `monotonic-growth` means every independently measured settled cycle grew beyond the per-cycle threshold and net growth exceeded the total threshold. Missing/unverified footprint or repeated cached samples yield insufficient data, not fabricated zero or growth. Changed app identity or helper counts invalidate a stable-cohort comparison. File a follow-up leak-fix task with JSON/table evidence, build identity, settle windows and the dominant footprint or DOM/activity bucket.
- `inconclusive` means the run needs longer settle windows, more cycles, production-smoke confirmation, or deeper profiling before claiming a retained-memory leak.

For conclusions about production WebKit graphics/backing-store ownership, use this profiler to make the repro repeatable, then request/record an approved production profiling task if root-only or Instruments evidence is needed.

## Architecture and source routing

Backend:

- `src-tauri/src/dev_bridge.rs` — local HTTP server, bridge modes, command envelope, and frontend-result wait.
- `src-tauri/src/screenshot_ops.rs` — validates and writes frontend-rendered self-snapshot PNGs.
- Started from `src-tauri/src/lib.rs` during Tauri setup.

Frontend:

- `src/services/devBridgeEvents.ts` — Tauri event subscription wrapper.
- `src/hooks/useDevBridge.ts` — global bridge command handling.
- `src/surfaces/PiSessionPanel.tsx` — Pi session shell/provider, sidebar session list, cockpit dock, `open-pi-session`, and `send-pi-input` routing.
- `src/surfaces/PiHarnessPanel.tsx` — receives `send-pi-input` through the normal harness send path.

Scripts:

- `scripts/dev_bridge.sh`
- `scripts/capture_app_window.sh`
- `scripts/smoke_pi_bridge.sh`
- `scripts/launch_prod_smoke_bridge.sh`
- `scripts/smoke_first_run_wizard.sh`

Prefer semantic bridge commands over moving state into Redux just to make it scriptable. `dispatch` is an escape hatch for setup/debugging; happy-path smoke tests should use user-intent commands such as `open-cockpit`, `open-pi-session`, `send-pi-input`, or future semantic commands.

## Caveats

- Capture-only production bridge is for self-snapshot screenshots, not general production automation.
- Full production bridge use remains an explicit smoke opt-in through `PIVAN_SMOKE_BRIDGE=1`; do not use `PIVAN_DEV_BRIDGE` for production full-control smoke.
- Pi session tab/list state is local React state in `PiSessionShellProvider`, so not every state transition can be driven through Redux alone.
- `send-pi-input` can depend on model/API availability unless the input is local, such as `/name`.
- Screenshots review current live Tauri state; browser/Vite preview screenshots are not equivalent.
