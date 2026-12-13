# Pivan — Bridge and Screenshot Smoke Tests

The bridge is Pivan's local HTTP control surface for development smoke tests. It lets scripts drive a live Tauri app, inspect state/DOM, set up UI state, and request app-owned screenshots without manual clicking.

For app smoke, read this introduction, the [quick path](#quick-path-for-task-smoke), selected [launch mode](#launch-modes), [commands](#commands-and-results), [capture](#screenshot-capture), [evidence contract](#smoke-evidence-contract), [risk-selected recipe](#risk-selected-smoke-recipe) and [summary](#taskpr-evidence-summary). Use `scripts/dev_bridge.sh help` for syntax and `scripts/dev_bridge.sh help <command>` for one command. Read the [scenario pages](#scenario-pages) for fixtures or diagnostics only when needed.

The bridge is local and opt-in:

- Binds only to `127.0.0.1`.
- Dev builds enable the full bridge by default; disable with `PIVAN_DEV_BRIDGE=0`.
- Production builds expose only capture and bounded memory export, not UI control. Read [Production bridge](dev-bridge/production.md) before capturing from a production app.
- The listener uses `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_CAPTURE_BRIDGE_PORT`, then `PIVAN_PROD_BRIDGE_PORT`; default is `17654`. Client port order is in [Screenshot capture](#screenshot-capture).

## Scenario pages

The launch, isolation, stop and evidence rules in this file apply to every page below. A page adds to them and never relaxes them. Nothing on these pages is needed for an ordinary launch, assertion, capture and evidence record. Put a new task-specific recipe on the matching page, not in this file: `tools/pivan-harness/tests/ci/test_contributor_docs.py` limits this file to 30,000 bytes so that it stays one complete read.

Read a page when the task:

- needs disposable Kanban metadata or deterministic session content without a provider (text-stream measurements, Sidebar AI Session row states, saved operator-message counts, Indicators widget evidence, tool-log links and previews, a nonpublishing guided Create capture): [Session and Cockpit fixtures](dev-bridge/session-fixtures.md).
- changes Remote CI monitoring or repair, the Scheduler report, native Git background sync or Git comparison, or needs fake GitHub (`gh`) responses in the dev app: [Git and CI fixtures](dev-bridge/git-ci-fixtures.md).
- needs fake GitHub (`gh`) responses for the harness CLI or app operations without the GUI: [Fake GitHub for harness smoke](harness-testing.md#fake-github-for-harness-smoke).
- changes frame-dependent behavior such as animation, follow or scrolling, needs `--present-window` or `get-rendering-status`, or has a required assertion failing although capture works: [Live rendering and hidden WebView](dev-bridge/live-rendering.md).
- must capture from a production build: [Production bridge](dev-bridge/production.md).
- investigates memory growth or needs a manual diagnostic instance on a real workspace: [Memory diagnostics](dev-bridge/diagnostics.md).
- needs the real app on fictional mock data, such as for screenshots: [Demo mode](dev-bridge/demo-mode.md).
- wants a deterministic Pi rename, first-run wizard setup, the tooltip focus and Escape recipe, a synthetic image paste or a fixed GUI prompt read: [Helpers and small recipes](dev-bridge/helpers-and-recipes.md).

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
5. **Capture evidence** as [Screenshot capture](#screenshot-capture) and the [evidence contract](#smoke-evidence-contract) describe:
   - Visual change: capture the app with `scripts/capture_app_window.sh`, then open and inspect the PNG.
   - Docs-only/non-visual change: record `Screenshot: not applicable — <reason>` plus alternate evidence such as link checks, grep output, rendered-doc inspection, bridge assertions, DOM snapshots, or command logs.

Do not launch `src-tauri/target/debug/Pivan` directly for dev smoke; Vite will not be running and the webview can be blank. If DOM/capture works but animation or follow does not, use [Hidden WebView diagnosis and recovery](dev-bridge/live-rendering.md#hidden-webview-diagnosis-and-recovery) before requesting manual visibility.

## Launch modes

Choose [Dev build](#dev-build) for an ordinary authorized development instance or
[Disposable development smoke](#disposable-development-smoke-recommended-for-task-fixtures)
for isolated fixtures. Managed fixture work reads both: the dev preparation/readiness
rules still apply. Production and manual diagnostics use their separate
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

Production launches and the operator-driven manual diagnostic instance have their own rules: see [Production bridge](dev-bridge/production.md) and [Memory diagnostics](dev-bridge/diagnostics.md#operator-driven-manual-diagnostic-instance).

## Disposable development smoke (recommended for task fixtures)

Port/app labels alone do **not** isolate HOME or the persisted workspace selection.
Use the disposable launcher when smoke must never select the operator workspace:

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

**Managed sessions.** Resolve both [task scratch categories](task-scratch.md#explicit-recovery-and-disposable-categories): put the fixture in `disposable/`, and pass `--task-path "$PIVAN_TASK_PATH"` with the canonical task scratch root as `--scratch`. Runtime goes in disposable; receipts and logs in evidence. Launch from the default task worktree or a registered [secondary allocation](pivan-harness-cli.md#recovering-and-selecting-allocations), each with its own `src-tauri/target`. The launcher refuses primary, foreign or redirected targets and foreign `CARGO_TARGET_DIR` overrides. Preserve needed reproduction inputs before closure.

**Fixture rules.** A fixture inside any repository (including task scratch) needs its own disposable Git repository and local bare origin, and `git -C <fixture> rev-parse --show-toplevel` must equal the fixture; otherwise native Git can discover the enclosing live repository. Git comparison fixtures also need a GitHub-shaped `origin` URL ([comparison fixture](dev-bridge/git-ci-fixtures.md#git-comparison-provider-fixture-t1633)). The fixture must resolve strictly inside the scratch root and contain no symlinks. `start` requires a fresh instance directory and distinct, unoccupied ports; it never kills occupants. Use distinct instances, fixtures and ports for independent runs.

**Restart and persistence checks.** Stop the owned instance first, then relaunch from the same checkout using the scratch root and instance name from `start`:

```bash
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh relaunch \
  --scratch "$SCRATCH" --instance t0123smoke --timeout 180
```

For managed runs, also pass the original `--task-path`. Relaunch needs a finished run with confirmed cleanup and no live process group; old receipts without saved options need a fresh start. It keeps HOME, workspace, browser origin and saved WebView preferences; saved options are reused except `--present-window`, without reseeding. A busy origin refuses; read the actual HMR and bridge ports from the new receipt. Earlier receipts and standalone logs move to `history/`; managed logs stay in their own evidence directories.

**`--present-window`** makes the development window visible and focused and may take focus. It needs explicit authorization for the exact owned instance and is never required by default: see [step 5 of the recipe](#risk-selected-smoke-recipe) and [Live rendering](dev-bridge/live-rendering.md#explicitly-authorized-visible-window).

**Isolation.** Git and `gh` use the managed tool root before `PATH`; use the [comparison fixture](dev-bridge/git-ci-fixtures.md#git-comparison-provider-fixture-t1633) for fake GitHub replies. Fresh starts isolate HOME, workspace selection, config, temp, state logs, repositories and worktrees, and copy no operator settings or sessions. They clear the dev origin's `localStorage` once before preferences load, even on a reused port. Page reloads keep in-run edits. The child allows PATH, locale, Apple SDK settings and resolved Cargo/Rustup roots, with a Python-only adapter. It excludes shell hooks, stale `TAURI_CONFIG`, task/epic/source/GUI routing and credentials. `env -u` does not undo hooks already run. This is **not a security sandbox**: never run live task content or touch the operator app. Keep npm and bundled Pi [checkout-local](task-scratch.md#explicit-recovery-and-disposable-categories); prepare dependencies first.

**Build and admission.** Every launch runs Tauri/Cargo against current source, including dirty inputs; there is no skip-build or binary reuse. Smoke launches always run `tauri dev --no-watch` (not overridable): `src-tauri` edits do not rebuild a live instance, so stop and relaunch; Vite hot reload still applies. Preparation, non-focused local CI, production assembly and dev launch hold an exclusive nonblocking lease on the checkout's `src-tauri` inode; the smoke supervisor keeps it through process settlement. A competing supported writer or same-worktree run refuses (it does not wait or kill), so use separate worktrees for simultaneous runs. Raw Cargo/npm commands outside this scheme must not overlap a supported run. Compiler-writing diagnostics use the admission adapter in [development/testing](development-testing.md#checkout-local-compiler-reuse-and-admission).

**Receipt, readiness and stop.** `receipt.json` records status, paths, instance, ports and supervisor/launch/app PIDs. Readiness requires `wait-health` and matching `get-about-info` (workspace, development mode, instance, ports and app PID in the supervisor's group), not visibility, focus or animation. Logs and About evidence stay on failure. `stop` asks the live supervisor to stop its own group; stored PIDs never authorize kills. App exits after readiness record `launchExitCode` and `exitPhase` as failed. If the scenario itself quits the app, `stop --expect-exit` allows 30 seconds and succeeds only for exit 0 after readiness with confirmed cleanup; early, nonzero, unconfirmed or no exit stays failed. After a killed supervisor, inspect the receipt and process ownership manually. Do not start Pi/provider workers in this smoke.

**Captures.** When capturing a fixture task, remove inherited `BASH_ENV`/`ENV` from the capture client before overriding `PIVAN_TASK_PATH` and `PIVAN_WORKSPACE_ROOT`, and verify the capture landed in the fixture's screenshot folder. DOM capture proves fixture UI, not native keyboard/Accessibility/TCC behavior. Inspect captured PNGs and record them with `pivan-harness smoke-evidence`; never commit new images.

**Fixture options.** The launcher's `--rpc-fixture`, `--branch-health-fixture`, `--git-comparison-fixture` and `--source-harness` options are explained with their fixtures on the [scenario pages](#scenario-pages).

## Commands and results

Use `scripts/dev_bridge.sh` instead of hand-written `curl` for routine work. Run `scripts/dev_bridge.sh help` for the exact current usage.

`scripts/dev_bridge.sh help <command>` gives one command's purpose, arguments, defaults, limits, example and result. `scripts/dev_bridge.sh help results` gives the response envelope, exit statuses, timeouts and bridge modes. Help is local and contacts no app.

Selector, click, key, scroll and value commands deliver synthetic DOM events, never trusted native input. The raw `press-arrow-selector` command accepts `requireFocus: true` to refuse unless its selected target is the actual `document.activeElement`; it does not move focus. `send-pi-input` can depend on model/API availability unless the input is local, such as `/name`.

HTTP `409` means the frontend reported failure (for example, a failed assertion or
refused capture). HTTP `504` means no result arrived before
`responseTimeoutMs`/`timeoutMs`; it does not establish the outcome or cancel the work.
The wrapper exits non-zero on either. Preserve the response before trying again.

## Screenshot capture

Normal task screenshots use `capture-self` with its unchanged `self-dom` default.
It reconstructs the live app DOM, including in production capture-only mode.
Whole-window DOM capture refuses documents with more than 8,000 elements before
cloning, including hidden elements. Use a narrower CSS selector or, in macOS
development builds, `native`. The element limit bounds DOM work, not elapsed time:
if an admitted whole-window `capture-self` still times out, its `504` points to the
same alternatives and the original render may still finish.
Closed native disclosures show only their summary; open disclosures retain their content.
`capture-self <out> [css-selector] native` opts into [native WebKit stills](dev-bridge/live-rendering.md#native-webkit-stills)
in macOS development builds only; pass `""` to omit the selector. Native results say
`captureMethod: "native-webkit"` and include pixel `width` and `height`. Neither method
needs Screen Recording, proves live frame progress, or is equivalent to a Vite preview.

```bash
# PIVAN_TASK_PATH and PIVAN_WORKSPACE_ROOT must identify the captured task.
SCREENSHOT=$(PIVAN_DEV_BRIDGE_PORT=18123 scripts/capture_app_window.sh)
```

Port order: `PIVAN_CAPTURE_BRIDGE_PORT`, `PIVAN_DEV_BRIDGE_PORT`, `PIVAN_PROD_BRIDGE_PORT`, then `17654`; the helper prints `captureBridgePort=<port>` to stderr. `--help` never captures.

Without an output argument, the helper creates a unique timestamp/UUID PNG under tooling-resolved canonical task scratch `evidence/screenshots/`; full task/workspace context is required. Explicit output paths remain supported for generic captures. Both methods use the backend's PNG validator and atomic writer, so partial files do not appear.
`capture_app_window.sh` checks bridge health, requests the DOM method and prints the output path
on stdout and metadata on stderr. Its second argument is ignored for compatibility; pass a
CSS selector as the third argument for a DOM subtree. If capture fails, preserve the helper output.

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
- **Optional managed task evidence:** after inspecting automatic captures, run `pivan-harness smoke-evidence --source-worktree "/absolute/source-worktree" --task <TNNNN> --task-path "$PIVAN_TASK_PATH" --label "<scenario>" --screenshot <absolute-path> --analysis "<actual visual inspection result>"`. See [CLI inputs and records](pivan-harness-cli.md#gui-prompt-helper-commands). Standalone contributors record the same scenario, tested revision, capture and actual inspection outcome in PR text without needing this task helper. Copy printed `Local smoke evidence: {...}` records into durable task state. Images are local-only, temporary, not remotely viewable and expire with unchanged scratch retention; never commit/upload new screenshots. Records preserve scenario, source, task-confined reference, capture/inspection outcomes, analysis and inspection timestamp/hash after expiration. Historical GitHub assets remain unchanged; failure/fallback and unrelated delivery gates still bind.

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
  ([curated product images](#curated-product-images) are the only exception).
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
