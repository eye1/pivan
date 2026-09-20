# Pivan — Agent Quickstart

This is the required E0007 pre-read for Pivan tasks. It is intentionally short: read it first, then follow only the deeper links that match the files or workflow you are about to touch.

## Routine releases

Use the [four-step release runbook](release-notes.md#releaseversion-cut-runbook) for version/notes-only releases: record exact-main source/signing readiness, cut and merge through a normal checked PR, build with the pinned **Codexa Pivan** app signature inside an unsigned, non-notarized PKG, then verify/publish. Hosted CI is task-linked asynchronous hygiene, not a green prerequisite; pending/unavailable observations alone do not require Pi waits or operator resume. Known failures, actual merge/protection refusals and explicit human gates still stop; pending-required-check refusals route to runner-owned merge pending without claiming release completion. No local CI-suite prerequisite, local app launch/quit/restart/install, or automatic installer opening. Artifact-only smoke replaces app-window smoke. Finish cleanup and evidence-backed task close when the active run authorizes it, without an extra release-only close question; normal implementation tasks still follow the workflow below.

## Five-minute task path

1. Read the active task's `checklist.md`, `plan.md`, and latest `trace.md` before editing.
2. For repo changes, use the installed source-setup helper and record the printed branch/base/alias facts. It resolves the epic source repo, delegates Git lifecycle to `task-worktree`, updates task/Kanban source metadata, and creates a short root task-scratch alias:
   ```bash
   pivan-harness task-source-setup /path/to/pivan-workspace/epics/E0007-task/T0123-task-slug
   git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
   ```
   Later Pi RPC Bash calls automatically receive `PIVAN_SOURCE_WORKTREE`/`PIVAN_SOURCE_REPO` for one-repo tasks. Multi-repo tasks intentionally omit the ambiguous default; choose explicitly from indexed variables such as `PIVAN_SOURCE_REPO_1_WORKTREE` and state the repo per command.
   `pivan-harness task-worktree` remains the sole Git worktree lifecycle owner. The repository-local preparation script only installs/checks Pivan development dependencies in the selected checkout.
3. For tasks touching `src-tauri/workspace-scaffold/**` or scaffold-drift behavior, follow the source-first/workspace-second sequence in [`agent-task-workflow.md#scaffold-owned-workspace-files`](agent-task-workflow.md#scaffold-owned-workspace-files) before patching any selected workspace.
4. Check [`.github/workflows/ci.yaml`](../.github/workflows/ci.yaml) before claiming guardrails passed. Mirror relevant jobs locally where practical.
5. Keep the final task phase as E0007 smoke evidence. Visual changes need a saved screenshot path; docs-only/non-visual changes need an explicit screenshot-not-applicable reason plus alternate evidence.
6. Before close, decide release-note impact using [`release-notes.md`](release-notes.md). Add a fragment under `release-notes/unreleased/` when the change affects operators, users, repo operation, install/build behavior, workflow behavior, or public docs.
7. For normal source tasks, target one planned feature-branch publication plus one post-merge `main` CI run by following the source handoff order: post-sync validation → final smoke → asset promotion → final local commit → single push → PR. Commit reviewed repo deliverables on the task branch, open/update the PR with the harness-owned `pivan-harness task-pr --repo <source-worktree> --task <task-path>` helper (or an equivalent canonical PR backlink body), and record PR/validation/smoke evidence in task state.

## What the app is

Pivan is a macOS desktop app built with Tauri 2, React 19, TypeScript, Vite, and Rust. It gives the operator one window for:

- browsing/editing workspace files;
- viewing active task artifacts (`checklist.md`, `trace.md`, `friction.md`, `plan.md`, and optional `tech-spec.md`);
- running Pi RPC harness sessions in GUI tabs;
- inspecting git diffs;
- watching live Pi RPC activity in the cockpit.

The normal operator flow is: select a task, manage AI sessions from the Sidebar AI Sessions tab, run Pi in the Cockpit Session tab, and monitor progress in the live cockpit.

For the public product overview (positioning, the five-step product loop, operator UI flow, and the local-first data-trust boundary), see [`product-overview.md`](product-overview.md).

For a whole-system Mermaid diagram and the boundaries between the desktop, Pi, operational CLI, files, and external services, see [`components-overview.md`](components-overview.md).

## Read-on-demand map

| If you are touching / verifying...                                                                               | Read                                                                                                |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Code location, ownership boundaries, app surfaces, workspace model, Pi session shell structure                   | [`agent-codebase-guide.md`](agent-codebase-guide.md)                                                |
| Guided Create task intake, questionnaire widgets/protocol, prompt templates, task association                    | [`agent-codebase-guide.md`](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing) |
| Worktree setup, scaffold-owned workspace flow, validation, dev launch, PR, release-note, and smoke evidence flow | [`agent-task-workflow.md`](agent-task-workflow.md)                                                  |
| Redux slices, selectors, action naming, A13/A14/A15 state rules, action log, watcher performance                 | [`state-architecture.md`](state-architecture.md)                                                    |
| Retained local harness Check errors, JSONL schema, path, and recovery semantics                                  | [`local-ci-history.md`](local-ci-history.md)                                                        |
| Pi RPC events, file watcher routes, native git sync, removed runtime paths                                       | [`integration-event-sources.md`](integration-event-sources.md)                                      |
| Bridge commands, dev/prod smoke, memory-retention diagnostics, screenshot capture contract                       | [`dev-bridge.md`](dev-bridge.md)                                                                    |
| Release-note fragment requirements and release-cut runbook                                                       | [`release-notes.md`](release-notes.md)                                                              |
| Blank window, HMR storms, cursor jumps, stale ports/processes, recurring Pi RPC gotchas                          | [`gotchas.md`](gotchas.md)                                                                          |
| Current CI source of truth                                                                                       | [`.github/workflows/ci.yaml`](../.github/workflows/ci.yaml)                                         |

## Hot code ownership map

- `src/App.tsx` and `src/App.css` — app shell, global layout/styles, cross-surface composition only.
- `src/surfaces/` — top-level UI surfaces such as Sidebar, Editor Area, the Pi session shell/Cockpit dock, and Task Cockpit.
- `src/components/` — focused sub-components scoped to surfaces.
- `src/hooks/` — one React lifecycle per hook; no UI rendering ownership.
- `src/lib/`, `src/harness/`, `src/parsers/` — pure logic; no React/JSX.
- `src/services/` — typed Tauri `invoke()` wrappers only.
- `src/store/` — Redux Toolkit slices, selectors, thunks, and listener wiring.
- `src-tauri/src/*_ops.rs` — Rust domain command modules; keep `lib.rs` as bootstrap/thin delegation.

Detailed boundaries and file tables live in [`agent-codebase-guide.md`](agent-codebase-guide.md). New pure logic should usually ship with a Vitest test.

## Runtime guardrails to keep in mind

- The supported agent runtime is Pi RPC plus file watcher plus native git operations.
- Git/gh use a shared managed-first minimum policy (Git 2.55.0, gh 2.98.0) across native operations, packaged helpers and Pi Bash children. Compatible installed fallback is allowed; automatic probes never install or update tools. See [`SETUP.md`](../SETUP.md) for repair and source/CI requirements.
- Pi RPC Bash tool calls receive reusable Pivan shell context through the session environment: root variables are always exported, and task/epic/repo variables such as `PIVAN_TASK_PATH`, `PIVAN_EPIC_PATH`, `PIVAN_REPO_NAME`, and `PIVAN_REPO_PATH` are exported only when the GUI safely knows them. After task source setup, one-repo tasks also export `PIVAN_SOURCE_WORKTREE`, `PIVAN_SOURCE_REPO`, and indexed `PIVAN_SOURCE_REPO_1_*` variables; multi-repo tasks export indexed `PIVAN_SOURCE_REPO_<N>_*` variables only and leave default source variables unset. Agents should quote these expansions instead of repeatedly re-declaring shell-local task/repo variables; unknown facts are intentionally unset rather than guessed.
- Pi readiness keeps model catalog availability separate from local provider authentication: automatic checks may call `pi auth check --json --no-refresh` for one unambiguous configured target, but must never request credential output or infer auth readiness from catalog size.
- Pi sessions support `/login` and `/logout` in the GUI through a Pi-owned auth bridge. API-key values stay masked and are passed only to Pi credential storage; `/logout` removes saved Pi credentials without deleting environment variables or `models.json` provider config.
- Do not reintroduce embedded PTY/xterm terminal support, local HTTP harness event ingestion, `.repohub-gui-bridge*.json`, `rh-gui-emit`, or `RH_GUI_TERMINAL_SESSION_ID` paths. See [`integration-event-sources.md`](integration-event-sources.md#unsupported-runtime-paths).
- Harness/native events write domain/session facts only. User gestures own UI intent such as selected task, active tab, cockpit visibility, and live session. See A13/A14/A15 in [`state-architecture.md`](state-architecture.md).
- The live cockpit is a read-only singleton surface derived from the live Pi RPC session and task artifacts; events should not auto-open or auto-hide it.

## Validation and smoke quick reference

Routine push CI is Linux-only: path classification keeps docs/release-note-only pushes lightweight, while source-impacting pushes run Node format/lint/TypeScript/Vite build, uninstrumented Vitest, knip, portable harness tooling checks, and split Rust format/backend guardrails, clippy, build, and test jobs on Ubuntu. Per-push CI intentionally does not run coverage or macOS runners.

Routine and nightly workflows keep dependency caches conservative: `actions/setup-node` owns the npm cache from `package-lock.json` without caching `node_modules`, and the existing Rust toolchain setup action owns `src-tauri` Cargo/Tauri caches with OS/toolchain/lockfile-aware keys. Routine Rust matrix jobs add a matrix-id cache discriminator to avoid save contention, while nightly macOS validation uses a separate macOS-only cache key.

The successful-path publication target is one planned feature-branch publication plus one post-merge `main` CI run. Treat that as an ordering discipline, not a validation cap: every real post-push content change must be pushed normally and receive another feature CI run.

For implementation iteration, use focused Vitest/Cargo commands selected for the edited behavior plus the fast change-aware profile when useful:

```bash
npm run ci:local-fast   # cheap affected-domain feedback; not final pre-PR evidence
```

Before PR handoff, fetch and merge current `origin/main` into the task branch, then run the final change-aware local profile once on that synchronized branch unless branch content changes afterward:

```bash
git fetch origin main && git merge origin/main --no-edit
npm run ci:local-full
```

Pivan keeps the local harness Check and asynchronous task-linked remote-CI hygiene as separate scheduler/Redux/UI lifecycles. Eligible Kanban tasks persist exact feature/base requests in optional task-local `remoteCi` metadata; the remote observer resumes those requests while the workspace is open without dispatching or rerunning workflows. Local CI/build evidence is the default task-flow gate for merge routing unless structured task/epic policy explicitly opts into hosted-CI gating; pending or unavailable hosted checks alone are app-owned async hygiene, while known failures and non-pending-check GitHub branch-protection refusals still stop truthfully.

Both local tiers classify the committed branch delta plus staged, unstaged, and untracked files against `origin/main`. Frontend-only, Rust-only, and portable-harness-only changes run the complete affected-domain final suite and skip unrelated domains. Mixed heavyweight domains and dependency/workflow/build/config/script/unknown changes fail closed to the complete non-coverage profile, including `cargo-udeps` and `./build-prod.sh --bundles app`; raw Tauri DMG generation remains skipped. Docs, release-note fragments, and committed PR smoke assets are exempt/neutral. Normal local tiers do not run frontend or Rust coverage; nightly macOS validation owns coverage. Check the deterministic decision with `npm run ci:local-full:applicability -- <paths>` or let the command diff the branch against `origin/main`. Use `npm run -s format:js` directly when only a targeted cacheless JS format preflight is needed.

Nightly macOS validation runs separately at 02:00 UTC and on manual dispatch. A cheap Linux preflight compares `main` with the latest successful scheduled validation before any macOS runner is allocated; unchanged scheduled runs stop after the preflight, while changed, first-use, uncertain, or manually dispatched runs execute the macOS job with a full unsigned Tauri build plus frontend and Rust coverage without uploading app/DMG artifacts.

Smoke evidence is mandatory before close:

- Visual UI behavior: launch the app, exercise the changed behavior, and capture a targeted screenshot under `tmp/screenshots/`.
- Non-visual/docs-only behavior: record why screenshot is not applicable and include alternate evidence such as link checks, grep results, rendered-doc inspection, or command logs.
- If automatic visual smoke produced screenshots, promote them before terminalization with `scripts/pr_smoke_assets.sh` and include the durable GitHub file links in the PR body/comment; committed `.github/pr-assets` review evidence has a 30-day Git-date retention cleanup helper at `scripts/pr_smoke_assets_retention.py`.

See [`agent-task-workflow.md`](agent-task-workflow.md) and [`dev-bridge.md`](dev-bridge.md#smoke-evidence-contract) for command details.

## Minimal read order

1. This quickstart.
2. Active task files.
3. [`agent-task-workflow.md`](agent-task-workflow.md) for any repo-changing task.
4. [`agent-codebase-guide.md`](agent-codebase-guide.md) plus specialized docs matching the files you will touch.
5. [`release-notes.md`](release-notes.md) and smoke evidence docs before close.
