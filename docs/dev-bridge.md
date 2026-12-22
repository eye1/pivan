# Pivan — Bridge and Screenshot Smoke Tests

The bridge is Pivan's local HTTP control surface for development smoke tests. It lets scripts drive a live Tauri app, inspect state/DOM, set up UI state, and request app-owned screenshots without manual clicking.

For app smoke, read this introduction, the [quick path](#quick-path-for-task-smoke), selected [launch mode](#launch-modes), [commands](#commands-and-results), [capture](dev-bridge/screenshots.md#screenshot-capture), [evidence contract](dev-bridge/screenshots.md#smoke-evidence-contract), [risk-selected recipe](#risk-selected-smoke-recipe) and [summary](#taskpr-evidence-summary). Use `scripts/dev_bridge.sh help` for syntax and `scripts/dev_bridge.sh help <command>` for one command. Read the [scenario pages](#scenario-pages) for fixtures or diagnostics only when needed.

The bridge is local and opt-in:

- Binds only to `127.0.0.1`.
- Dev builds enable the full bridge by default; disable with `PIVAN_DEV_BRIDGE=0`.
- Production builds expose only capture and bounded memory export, not UI control. Read [Production bridge](dev-bridge/production.md) before capturing from a production app.
- The listener uses `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_CAPTURE_BRIDGE_PORT`, then `PIVAN_PROD_BRIDGE_PORT`; default is `17654`. Client port order is in [Screenshot capture](dev-bridge/screenshots.md#screenshot-capture).

## Scenario pages

Every page below follows this runbook's launch and evidence rules. For an ordinary development launch and assertion, read only the common sections above and the applicable capture and evidence guidance. Put a new task-specific recipe on the matching page, not in this file, so the common runbook stays one complete read. See the [CI documentation budgets](ci-infrastructure.md#documentation-byte-budgets).

Read a page when the task:

- needs to capture screenshots, assess smoke evidence or publish curated product images: [Screenshots and evidence](dev-bridge/screenshots.md).
- uses the disposable launcher: [Disposable launcher details](dev-bridge/disposable-launcher.md) covers fixture setup, isolation, build admission, owned shutdown, restart and fixture captures.
- needs disposable Kanban metadata or deterministic session content without a provider (text-stream measurements, Sidebar AI Session row states, saved operator-message counts, Indicators widget evidence, a quiet Context chart sample, tool-log links and previews, a nonpublishing guided Create capture): [Session and Cockpit fixtures](dev-bridge/session-fixtures.md).
- changes Remote CI monitoring or repair, the Scheduler report, native Git background sync or Git comparison, or needs fake GitHub (`gh`) responses in the dev app: [Git and CI fixtures](dev-bridge/git-ci-fixtures.md).
- needs fake GitHub (`gh`) responses for the harness CLI or app operations without the GUI: [Fake GitHub for harness smoke](harness-testing.md#fake-github-for-harness-smoke).
- changes frame-dependent behavior such as animation, follow or scrolling, needs `--present-window`, `get-rendering-status` or a real app switch, or has a required assertion failing although capture works: [Live rendering and hidden WebView](dev-bridge/live-rendering.md).
- must capture from a production build: [Production bridge](dev-bridge/production.md).
- investigates memory growth or needs a manual diagnostic instance on a real workspace: [Memory diagnostics](dev-bridge/diagnostics.md).
- needs the real app on fictional mock data, such as for screenshots: [Demo mode](dev-bridge/demo-mode.md).
- needs examples of sufficient evidence, a deterministic Pi rename, first-run wizard setup, the tooltip focus and Escape recipe, a synthetic image paste or a fixed GUI prompt read: [Helpers and small recipes](dev-bridge/helpers-and-recipes.md).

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
5. **Record evidence** using [Screenshot capture](dev-bridge/screenshots.md#screenshot-capture) and the [evidence contract](dev-bridge/screenshots.md#smoke-evidence-contract), including its nonvisual route.

Do not launch `src-tauri/target/debug/Pivan` directly for dev smoke; Vite will not be running and the webview can be blank. If DOM/capture works but animation or follow does not, use [Hidden WebView diagnosis and recovery](dev-bridge/live-rendering.md#hidden-webview-diagnosis-and-recovery) before requesting manual visibility.

## Launch modes

Choose [Dev build](#dev-build) for an ordinary authorized development instance or
[Disposable development smoke](#disposable-development-smoke-recommended-for-task-fixtures)
for isolated fixtures. Managed fixture work reads both: the dev preparation/readiness
rules still apply.

Before promising a real model run, confirm how the worker will access the configured
login. The [disposable launcher](dev-bridge/disposable-launcher.md#isolation) isolates
`HOME` and excludes credentials. It does not support using the operator’s login;
fixtures cannot prove a real model ran. Do not copy credentials. An ordinary dev build
can share the operator’s app settings and saved workspace selection even with a
synthetic workspace. Get separate approval for that shared state and the real run.

Production and manual diagnostics use their separate
[production](dev-bridge/production.md) and [diagnostic](dev-bridge/diagnostics.md#operator-driven-manual-diagnostic-instance)
routes; selecting a mode supplies no launch or presentation authority.

## Dev build

For ordinary feature work, launch from the repo or task worktree:

```bash
PIVAN_WORKSPACE_ROOT=/path/to/pivan-workspace ./launch-dev.sh
```

Feature worktrees get isolated Vite/bridge ports and a unique dev app id. Use the bridge port printed by `launch-dev.sh`, or set all ports explicitly as shown in the quick path.

`launch-dev.sh` runs `npm run bundled-node:prepare` and `npm run bundled-pi:prepare` before detaching Tauri. A fresh checkout fetches the checksum-verified pinned Node and installs the pinned Pi bundle; a warm checkout verifies and reuses both, so dev sessions run on the bundled Node. Preparation errors return nonzero directly to the caller without printing a launch-success message or falling back to system Pi. After preparation succeeds, `wait-health` is still required to verify actual app readiness. If a later Pi session start is rejected, its tab retains the original startup diagnostic in an error state instead of staying Connecting; close it and open a new session after correcting the reported prerequisite.

Bundled Pi preparation resolves the physical package even through a source alias.
Cold preparation uses the committed lock with `npm ci`; missing-lock bootstrap uses
`npm install`. Verified warm runtime is reused without rewriting the lock. No
caller-side `cd -P` or lockfile restoration is needed.

Use `wait-health` immediately after launch. It waits for `/health` and for the frontend bridge handler to complete a safe `get-state`; this avoids the startup window where Rust is listening but the UI has not subscribed yet.

## Disposable development smoke (recommended for task fixtures)

Port/app labels alone do **not** isolate HOME or the persisted workspace selection.
Use the disposable launcher when smoke must never select the operator workspace.
Before launch, read the [launcher rules](dev-bridge/disposable-launcher.md), including the [local Git origin requirement](dev-bridge/disposable-launcher.md#fixture-rules) for fixtures inside any repository. Follow the [managed session setup](dev-bridge/disposable-launcher.md#managed-sessions) for task worktrees; the example below is standalone. Use the launcher page for [readiness and owned stop](dev-bridge/disposable-launcher.md#receipt-readiness-and-stop), [restart](dev-bridge/disposable-launcher.md#restart-and-persistence-checks) and [fixture captures](dev-bridge/disposable-launcher.md#fixture-captures).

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
# Epics or tasks you add must follow the launcher page's fixture rules to pass local Check,
# and a fixture with its own Git repository needs the exclusions listed there.
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh start \
  --scratch "$SCRATCH" --workspace "$SCRATCH/fixture" --instance t0123smoke \
  --port 15123 --hmr-port 16123 --bridge-port 18123 --timeout 180

# start returns zero only after both bridge layers and matching workspace/app identity.
PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh get-about-info
PIVAN_DEV_BRIDGE_PORT=18123 scripts/dev_bridge.sh capture-self \
  "$SCRATCH/t0123smoke/tmp/screenshots/fixture.png"

# Stop through the live supervisor; never pkill by app/config name.
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh stop \
  --run-dir "$SCRATCH/t0123smoke"
```

## Commands and results

Use `scripts/dev_bridge.sh` instead of hand-written `curl` for routine work. Run `scripts/dev_bridge.sh help` for the exact current usage.

`scripts/dev_bridge.sh help <command>` gives one command's purpose, arguments, defaults, limits, example and result. `scripts/dev_bridge.sh help results` gives the response envelope, exit statuses, timeouts and bridge modes. Help is local and contacts no app.

Selector, click, key, scroll and value commands deliver synthetic DOM events, never trusted native input. The raw `press-arrow-selector` command accepts `requireFocus: true` to refuse unless its selected target is the actual `document.activeElement`; it does not move focus. `send-pi-input` can depend on model/API availability unless the input is local, such as `/name`. It reports success only when the target session's composer took the text; otherwise it fails with "not sent" (for example right after `open-pi-session`, before the session is ready), and you can retry once the session is ready.

HTTP `409` means the frontend reported failure (for example, a failed assertion or
refused capture). HTTP `504` means no result arrived before
`responseTimeoutMs`/`timeoutMs`; it does not establish the outcome or cancel the work.
The wrapper exits non-zero on either. Preserve the response before trying again.

## Screenshot and evidence routes

<a id="screenshot-capture"></a>
<a id="curated-product-images"></a>
<a id="smoke-evidence-contract"></a>

Use [screenshot capture](dev-bridge/screenshots.md#screenshot-capture) for capture
methods and port selection. Follow the [evidence contract](dev-bridge/screenshots.md#smoke-evidence-contract)
for inspected captures or stronger nonvisual evidence, and use the
[summary](#taskpr-evidence-summary) to report what was actually tested.
Only [curated product images](dev-bridge/screenshots.md#curated-product-images)
may be committed.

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
   live or integration assertion fails, retain it and use [bounded recovery](dev-bridge/live-rendering.md#bounded-decision-sequence)
   before an applicable gate. Only explicit authorization/coordination for the exact
   owned dev instance permits disruptive `--present-window`; it may cover other apps
   and take focus, is not universally required and guarantees no scenario result.
   Recheck the **same assertions**, not visibility alone, and stop through its supervisor.
   No runtime focus endpoint, permission change or installed-app action is implied.
6. Report each layer honestly using the [evidence summary](#taskpr-evidence-summary), keeping existing local smoke
   helper records verbatim. Failed/missing required smoke still needs the applicable
   accepted fallback/blocker; never silently replace live assertions with static evidence.

See [evidence selection examples](dev-bridge/helpers-and-recipes.md#evidence-selection-examples) for what static, live and retained evidence can prove.

## Task/PR evidence summary

This is explanatory text, not a new lifecycle certificate or runtime schema:

- **Tested inputs:** revision; staged/unstaged/untracked/deleted/HMR inputs; locks,
  toolchain, dev/production mode and generated config; artifact inventory/reuse basis.
- **Build/artifact:** actual checks/assembly and artifact identity, or not tested + reason.
- **Transport/identity:** receipt, owned process, workspace/instance, all three ports;
  frontend readiness and expected/pre/post About tuple. Unavailable is not matching.
- **Capture:** actual `self-dom` or `native-webkit` method, success, local reference,
  actual inspection/visible state/changed-and-adjacent result; helper records verbatim.
  Temporary images are local-only, not remotely viewable; no new uploads/Git images
  ([curated product images](dev-bridge/screenshots.md#curated-product-images) are the only exception).
- **Live behavior:** actual required scenario assertions and, when applicable,
  sample interval/count/visibility/focus/status separately; otherwise not tested +
  risk-based reason. Include failures, recovery and untested limits.
- **Interaction:** synthetic fixture/events versus trusted/native interaction actually
  exercised. No real provider start unless independently authorized/necessary.
- **Production artifact/installed app:** tested identity/results or not tested + reason.
  A dev pass proves neither production-artifact behavior nor installed adoption.

## Architecture and source routing

Backend:

- `src-tauri/src/dev_bridge.rs` — local HTTP server, bridge modes, command envelope, and frontend-result wait.
- `src-tauri/src/screenshot_ops.rs` — app-owned snapshot adapters and atomic PNG publication.
- Started from `src-tauri/src/lib.rs` during Tauri setup.

Frontend:

- `src/services/devBridgeEvents.ts` — Tauri event subscription wrapper.
- `src/hooks/useDevBridge.ts` — global subscription, command routing, result reporting and observation lifetime.
- `src/app/devBridge*.ts` — command handling by area: DOM, window and capture, diagnostics, tabs and Cockpit, and smoke fixtures.
- `src/lib/renderingStatus.ts` — injected bounded rendering sample/identity/deadline logic.
- `src/features/session-launch/hooks/usePiSessionShellBridge.ts` — handles `open-pi-session`, `close-pi-session` and `send-pi-input` for the session shell that `src/surfaces/PiSessionPanel.tsx` provides.
- `src/features/session-interaction/hooks/usePiHarnessInputController.ts` — receives `send-pi-input` through the normal harness send path.

Scripts:

- `scripts/dev_bridge.sh` — CLI wrapper for bridge commands.
- `scripts/capture_app_window.sh` — app-owned screenshot capture helper.

Prefer semantic bridge commands over moving state into Redux just to make it scriptable. `dispatch` is an escape hatch for setup/debugging; happy-path smoke tests should use user-intent commands such as `open-cockpit`, `open-pi-session`, `send-pi-input`, or future semantic commands.

Pi session tab/list state is local React state in `PiSessionShellProvider`, so not every state transition can be driven through Redux alone.

## Owned development processes

For a read-only inventory of leftover dev processes, use `pivan-harness dev-process-audit`
(add `--json` for machine-readable output). Pivan automatically stops only safe stale
processes; the audit does not stop anything. Never broadly kill apps or delete
directories; Git worktrees and children containing `.git` are preserved.
For task resources use [scheduler ownership](task-scratch.md#automatic-terminal-task-retention),
not model-initiated worktree removal/retention apply. Read-only worktree inventory is
available through `pivan-harness worktree-audit` (read-only; no removal options).
An inventory is not cleanup permission.
