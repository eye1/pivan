# Dev bridge — Disposable launcher details

← [Dev bridge runbook](../dev-bridge.md)

Start with the runbook's [disposable smoke example](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures). Apply the fixture, isolation and admission rules here before running it. Follow the [smoke evidence contract](screenshots.md#smoke-evidence-contract).

## Managed sessions

Resolve both [task scratch categories](../task-scratch.md#explicit-recovery-and-disposable-categories): put the fixture in `disposable/`, and pass `--task-path "$PIVAN_TASK_PATH"` with the canonical task scratch root as `--scratch`. Runtime goes in disposable; receipts and logs in evidence. Launch from the default task worktree or a registered [secondary allocation](../cli/source.md#recovering-and-selecting-allocations), each with its own `src-tauri/target`. The launcher refuses primary, foreign or redirected targets and foreign `CARGO_TARGET_DIR` overrides. Preserve needed reproduction inputs before closure.

## Fixture rules

A fixture inside any repository (including task scratch) needs its own disposable Git repository and local bare origin, and `git -C <fixture> rev-parse --show-toplevel` must equal the fixture; otherwise native Git can discover the enclosing live repository. Before the first commit and launch, append `/.pivan-state-log/` and `/scratch.noindex/` to the fixture's `.git/info/exclude`: the app writes local Check history under `.pivan-state-log/` in the selected workspace, and without the exclusion Git status, the Git tab and comparison report that output as untracked changes (the Git tab can even select it by default). Use `info/exclude` rather than a committed `.gitignore`, so that the exclusion does not appear in the fixture's own diff. Git comparison fixtures also need a GitHub-shaped `origin` URL ([comparison fixture](git-ci-fixtures.md#git-comparison-provider-fixture)). The fixture must resolve strictly inside the scratch root and contain no symlinks. `start` requires a fresh instance directory and distinct, unoccupied ports; it never kills occupants. Use distinct instances, fixtures and ports for independent runs. Pick the dev port as `15NNN` and the bridge port as `18NNN` from the task number; when `--hmr-port` is omitted the launcher uses dev+1000 (`16NNN`), so one task's HMR port never equals the neighbouring task's dev port. Pass `--hmr-port` explicitly only to avoid a real conflict. `launch-dev.sh` keeps its own dev+1 fallback.

The launcher's `--rpc-fixture`, `--branch-health-fixture`, `--git-comparison-fixture` and `--source-harness` options are explained with their fixtures on the [scenario pages](../dev-bridge.md#scenario-pages).

The [required markers](../dev-bridge.md#disposable-development-smoke-recommended-for-task-fixtures) alone pass the app's automatic local harness Check, but epics or tasks that a scenario adds fail it until they follow the validator's shapes. A failing Check writes its history under `.pivan-state-log/`. Keep `README.md` and `AGENTS.md` non-empty. For each `epics/E000N-<slug>/` directory, add one epic row under `## Initiatives` or `## Ongoing` in `README.md`, an `epic.md` with a `**Status:**` line, and an `INDEX.md` with the task table shown below. If the scenario needs a passing Check, confirm before launch that `PIVAN_WORKSPACE_ROOT=<fixture> pivan-harness validate-harness` exits 0.

### Perpetual epic example

For an empty ongoing epic named `E0001-fixture`, put this two-column row in `README.md` under `## Ongoing`. If that table already exists, add only the row, not another heading or header. Do not copy the initiative progress and status cells into the ongoing row.

```text
## Ongoing

| Epic | Tasks |
| --- | --- |
| [E0001-fixture](epics/E0001-fixture/INDEX.md) | 0 done |
```

In `epics/E0001-fixture/epic.md`:

```text
# Epic — Fixture

**Status:** 🔵 Active — ongoing
```

In `epics/E0001-fixture/INDEX.md`:

```text
# Fixture task index

| # | Slug | Progress | Status |
|---|---|---|---|
```

If the disposable fixture already has a canonical README table and a clean `main` tracking its **local bare origin**, [create the epic with `pivan-harness create-epic --kind ongoing`](../cli/task.md#create-epic) instead of editing these files by hand. The command commits and pushes to `origin/main`, so use it only after verifying that the fixture's `origin` points to its disposable bare repository.

## Isolation

Git and `gh` use the managed tool root before `PATH`; use the [comparison fixture](git-ci-fixtures.md#git-comparison-provider-fixture) for fake GitHub replies. Fresh starts isolate HOME, workspace selection, config, temp, state logs, repositories and worktrees, and copy no operator settings or sessions. They clear the dev origin's `localStorage` once before preferences load, even on a reused port. Page reloads keep in-run edits. The child allows PATH, locale, Apple SDK settings and resolved Cargo/Rustup roots, with a Python-only adapter. It excludes shell hooks, stale `TAURI_CONFIG`, task/epic/source/GUI routing and credentials. `env -u` does not undo hooks already run. This is **not a security sandbox**: never run live task content or touch the operator app. In the isolated home, session timing and response measurements live under `Library/Application Support/com.pivan.app.dev.<instance>`, so copies seeded under `com.pivan.app` are ignored; the workspace selection stays under `com.pivan.app`. The `simple-kanban`, `task-created` and `task-start-selection` fixtures finish tasks, so their fresh HOME gets a far-future [Duty](../session-event-workflows.md#duty) cut-off. Keep npm and bundled Pi [checkout-local](../task-scratch.md#explicit-recovery-and-disposable-categories); prepare dependencies first.

## Build and admission

Every launch runs Tauri/Cargo against current source, including dirty inputs; there is no skip-build or binary reuse. Smoke launches always run `tauri dev --no-watch` (not overridable): stop and relaunch after a `src-tauri` edit. Vite still reloads saved frontend edits. On macOS, these launches use Vite's polling watcher because event-based watchers can miss worktree saves.

Preparation, non-focused local CI, production assembly and dev launch hold an exclusive nonblocking lease on the checkout's `src-tauri` inode; the smoke supervisor keeps it through process settlement. A competing supported writer or same-worktree run refuses (it does not wait or kill), so use separate worktrees for simultaneous runs. Raw Cargo/npm commands outside this scheme must not overlap a supported run. Compiler-writing diagnostics use the admission adapter in [development/testing](../development-testing.md#checkout-local-compiler-reuse-and-admission).

## Receipt, readiness and stop

`receipt.json` records status, paths, instance, ports and supervisor/launch/app PIDs. Readiness requires `wait-health` and matching `get-about-info` (workspace, development mode, instance, ports and app PID in the supervisor's group), not visibility, focus or animation. About is asked once and may take the rest of the readiness time, up to the bridge's 120-second cap. `readiness.log` records how long the answer took, or the failed response. Logs and About evidence stay on failure. `stop` asks the live supervisor to stop its own group; stored PIDs never authorize kills. After the owned group has stopped, a receipt port that still accepts connections fails the stop (`remainingEndpoints`) unless every such listener has a known PID outside the owned group and a readable working directory outside this checkout and the run directory. Then the stop is clean (`stopped`, exit 0, `cleanup` says only foreign listeners remain) and `foreignEndpoints` lists each one's role, address, port, PID, command and cwd; no foreign process is signalled. An unavailable lookup, an owned listener, an unreadable or in-checkout cwd, or surviving owned PIDs still fail. App exits after readiness record `launchExitCode` and `exitPhase` as failed. If the scenario itself quits the app, `stop --expect-exit` allows 30 seconds and succeeds only for exit 0 after readiness with confirmed cleanup; early, nonzero, unconfirmed or no exit stays failed. After a killed supervisor, inspect the receipt and process ownership manually. Do not start Pi/provider workers in this smoke.

For RPC fixtures that publish tickets through Git (`task-created`, `guided-creator`, `remote-ci-repair`, `task-create-session`), the launcher also runs the Git adapter provisioned in the fixture home once with `--version` before reporting ready. It uses only the fixture `HOME` and system `PATH`. Check `gitPreflight` in the launcher output or receipt for the adapter path and result. If the adapter is missing, ambiguous or fails, the launcher reports an error and does not report ready.

**`--present-window`** makes the development window visible and focused and may take focus. It needs explicit authorization for the exact owned instance and is never required by default: see [step 5 of the recipe](../dev-bridge.md#risk-selected-smoke-recipe) and [Live rendering](live-rendering.md#explicitly-authorized-visible-window).

## Restart and persistence checks

Stop the owned instance first, then relaunch from the same checkout using the scratch root and instance name from `start`:

```bash
env -u BASH_ENV -u ENV scripts/launch_dev_smoke.sh relaunch \
  --scratch "$SCRATCH" --instance t0123smoke --timeout 180
```

For managed runs, also pass the original `--task-path`. Relaunch needs a finished run with confirmed cleanup (a foreign-only clean stop counts) and no live process group; old receipts without saved options need a fresh start. It keeps HOME, workspace, browser origin and saved WebView preferences; saved options are reused except `--present-window`, without reseeding. A busy origin refuses; read the actual HMR and bridge ports from the new receipt. Earlier receipts and standalone logs move to `history/`; managed logs stay in their own evidence directories.

## Fixture captures

When capturing a fixture task, remove inherited `BASH_ENV`/`ENV` from the capture client before overriding `PIVAN_TASK_PATH` and `PIVAN_WORKSPACE_ROOT`, and verify the capture landed in the fixture's screenshot folder. DOM capture proves fixture UI, not native keyboard/Accessibility/TCC behavior. Inspect captured PNGs and record them with `pivan-harness smoke-evidence`; never commit new images.
