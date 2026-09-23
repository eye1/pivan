# Pivan — Agent Codebase Guide

Use this after the compact [`pivan-overview.md`](pivan-overview.md) when a task needs codebase orientation, ownership boundaries, app-surface structure, or runtime architecture context. Prefer durable directories and owner docs over exhaustive per-file inventories; inspect current source for exact filenames before editing.

For the whole-system diagram before diving into source ownership, see [`components-overview.md`](components-overview.md).
Rust capability contracts, crate direction, explicit Tauri composition and checked complete ownership live in [`backend-architecture.md`](backend-architecture.md).

## Runtime and build boundary

**Production operator requirements:** macOS, compatible Git (minimum 2.55.0), and an externally available `node` runtime. GitHub CLI workflows require gh 2.98.0 or newer. Pivan uses managed Homebrew-backed Git/gh with validated compatible fallback; see [`SETUP.md`](../SETUP.md) for repair and diagnostic behavior. Pivan bundles a pinned Pi CLI package for GUI RPC sessions by default, but intentionally does not bundle Node or npm. A system `pi` CLI is optional for Terminal convenience and can be selected for GUI development/testing with `PIVAN_PI_RPC_SOURCE=system`.

**Development requirements:** Node.js/npm for Vite/TypeScript/frontend dependencies and Rust/Cargo for the Tauri backend.

**Stack:** React 19 + TypeScript + Vite, Redux Toolkit, Monaco editor, react-arborist, react-markdown, Tauri 2, Rust, Vitest, and Cargo-based Rust validation.

## Source map

```text
src/
├── App.tsx, App.css       app shell, global layout/styles, surface composition
├── main.tsx               React entry/providers
├── sharedComponents.tsx   shared leaf UI
├── types.ts, types/       shared and domain TypeScript types
├── assets/, styles/       static assets and shared CSS modules
├── surfaces/              top-level shells: Sidebar, Editor Area, Pi session/Cockpit, Task Cockpit
├── components/            focused sub-components mounted by surfaces
├── components/kanban/     Kanban board/detail/start/transition UI pieces
├── hooks/                 one React lifecycle per hook
├── lib/                   pure non-React logic, including kanban*.ts policy/helpers
├── harness/               pure cockpit/session activity logic
├── parsers/               markdown/path/status parsing helpers
├── services/              typed Tauri invoke() wrappers
├── store/                 Redux slices, selectors, listeners, thunks
└── __tests__/             Vitest tests mirroring source ownership

src-tauri/src/
├── lib.rs, main.rs        native bootstrap, managed state and command registration
├── transport.rs           Tauri command/wire mappings and static capability wiring
├── *_ops.rs               native capability adapters: workspace, Git, Pi, CI, etc.
├── test_support.rs        cfg(test)-only native fixture isolation
├── dev_bridge.rs          development bridge and smoke command server
├── file_watcher.rs        filesystem watcher integration
├── workspace_scan.rs      native catalog/read adapter for core workspace scanning
└── small support modules  exec env, state log, single instance, etc.
```

If this map seems stale, trust the live source tree and update this guide only when a durable category or boundary changes.

## Frontend feature ownership

[`frontend-feature-boundaries.md`](frontend-feature-boundaries.md) owns the delivered
feature graph, public APIs and behavioral evidence. The exact checked browser-source
inventory is `tooling/frontend-ownership.json`; no temporary edges remain.
[App composition](frontend-app-composition.md) owns app/store/provider lifetimes,
shared/platform contracts and cycle/import enforcement for retained source paths.
Prefer the owning feature's domain/application/UI/state modules for new feature work,
not the older horizontal directory layout shown above.
Kanban eligibility now lives in `src/features/kanban/domain/`, consumed through the
outer `src/features/kanban/index.ts` TaskSummary adapter. Pure creation-state policy
is shared in `src/shared/taskCreation.ts`. [Kanban workflows](kanban-workflows.md)
owns Start/Resume capabilities, codecs, board/state/event adapters and the approved
Resume HITL-preservation correction. Native admission authority is unchanged.

Session interaction ownership and public API routing are in
[session-interaction.md](session-interaction.md): feature-local UI/hooks/domain,
framework-free commands/auth/hydration, and session Redux state. Shared activity
records/tool/model contracts serve event, launch and cockpit consumers without
pulling Redux inward. Launch retains provider/draft lifetime.

## Ownership rules

| Area                    | Owns                                                                    | Must not own                                                                             |
| ----------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `App.tsx`               | Shell composition and cross-surface wiring                              | Domain state, transport logic, unrelated lifecycle                                       |
| `surfaces/`             | One top-level UI surface per file                                       | Internals that should be focused `components/`                                           |
| `components/`           | Surface-scoped UI pieces with one responsibility                        | Cross-surface policy, runtime facts, unrelated lifecycle                                 |
| `hooks/`                | React lifecycle glue                                                    | UI rendering or Tauri transport                                                          |
| `lib/`                  | Pure logic and policy helpers                                           | React, JSX, side effects                                                                 |
| `harness/`              | Pure cockpit/session activity modeling                                  | UI or side effects                                                                       |
| `parsers/`              | Pure parsing/path/status extraction                                     | React or Tauri transport                                                                 |
| `services/`             | Typed `invoke()` wrappers                                               | React state, orchestration, raw business policy                                          |
| `store/`                | Redux Toolkit state, selectors, listener middleware, thunks             | UI intent mixed with runtime facts; see [`state-architecture.md`](state-architecture.md) |
| `styles/`               | Shared style assets                                                     | Hidden ownership/lifecycle behavior                                                      |
| Rust `lib.rs`           | Plugin/state wiring, setup and command registration                     | Capability policy or transport payload definitions                                       |
| Rust transport          | Tauri command/wire mappings and static cross-capability wiring          | Inner policy or new authority                                                            |
| Rust adapters           | Native effects, canonical observations, resource and transport lifetime | Copies of migrated inner policy                                                          |
| Rust application/domain | Capability use cases/ports and pure values/policy in separate crates    | Tauri, native I/O, clocks, process or environment reads                                  |

Practical defaults:

- New UI sub-pieces go in `components/`; split hooks/components when a surface gains a second lifecycle.
- New pure logic goes in `lib/`, `harness/`, or `parsers/` and usually gets a Vitest test.
- New Tauri calls go through `services/`; do not call raw `invoke()` from components.
- Update specialized docs instead of duplicating their details here.

## Editor document boundary

[Editor documents](editor-documents.md) routes public document commands, framework-free
capability operations, tabs/recents state, shared renderers and the approved autosave
completion correction. EditorArea stays app composition; Monaco owns live text and
view mechanics. Shared OpenTab formats live in `src/shared/editorTabs.ts`.

## Workspace browsing boundary

[Workspace browsing](workspace-browsing.md) routes feature-local UI/state/models,
public refresh/reveal commands, pure watcher policy/queue and transport composition.
`app/events/fileWatcher.ts` owns cross-feature wiring; `services/fileWatcher.ts`
owns subscriptions. `app/hooks/useTaskRetention.ts` owns selected-workspace lifetime.
Existing reducers, native scope and search semantics remain unchanged.

## Git workflow boundary

[Git workflows](git-workflows.md) routes public commands, Redux projections, native
capability workflows, scheduling and UI under `features/git/`. Native services and
process cleanup stay platform-owned. `app/commands/fileEntryThunks.ts` composes
Workspace IO, Editor tabs and Git selection without a feature dependency cycle.

## Onboarding boundary

[Onboarding workflows](onboarding-workflows.md) routes setup/readiness policy,
prepare/confirm capability sequencing, React form lifetime and public diagnostics
under `features/onboarding/`. Shared wire contracts keep native transport unchanged;
App still consumes the wizard's workspace-ready/startup callbacks.

## Monitoring boundary

[Monitoring workflows](monitoring-workflows.md) routes local/remote subscription
lifetimes, pure indicator/network decisions, state adapters and repair diagnostics
under `features/monitoring/`. Native services remain platform-owned; session-launch
retains repair confirmation and execution. Local and remote scheduler authority is
unchanged, and their state/lifetimes remain independent.

## Preferences and diagnostics boundary

[Preferences and diagnostics](preferences-diagnostics.md) routes Settings/About/memory
UI, pure serialization/export/pressure policy and capability-driven export/reclaim.
Existing shared-consumer preference state and browser instrumentation remain outer
adapters with exact checked ownership; no duplicate preferences or native authority.

## Workspace model

`scan_current_workspace` reads the harness workspace and returns a `WorkspaceSummary`:

- `epics/E**/` directories become `EpicSummary` records.
- `T**/` directories become `TaskSummary` records with status/progress parsed from the root checklist.
- direct children under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}` become `RepoSummary` records; `<workspace>/repos` is not scanned.

The GUI re-scans at startup, on focus, and from file-watcher events across the selected workspace, canonical repositories root, and app-owned worktrees root. The Rust file watcher is the canonical refresh source for task artifacts, open-tab cleanup, project-tree changes, git status refreshes, selected `.git` metadata changes, and pending native git sync path tracking. Checklist parsing reads status from the first `**Status:** ...` or `## Status: ...` line and progress from the first number in `**Progress:** ...`.

### Epic notes

Each newly created epic includes an empty shared `notes.md` beside `epic.md` and `INDEX.md`. The expanded epic's **notes.md** action opens the existing editable Markdown editor; free-form ideas need no headings or schema. Save/reopen and external refresh use the normal editor lifecycle. Legacy epics may lack notes: opening a missing file reports the normal file error without creating it or migrating the workspace. Existing workspaces require an explicitly scoped, missing-only backfill; opening/upgrading Pivan never backfills notes automatically.

Epic assistants read notes only when relevant or requested and tolerate missing/empty files. Requested assistant edits still require an owning task; ideas never authorize task creation or execution. The historical personal `ideas/` notebook is unchanged. Packaged creation and scaffold prompt updates become normally available through a subsequent runtime/app update, not merely a source merge.

## App surfaces

```text
┌──────────────┬────────────────────────────────────────┐
│   Sidebar    │         Editor / Cockpit / Kanban       │
│ tasks/files/ │   Cockpit Session tab hosts Pi Harness  │
│ diff/pi tabs │                                        │
└──────────────┴────────────────────────────────────────┘
```

- **Sidebar:** Tasks, Files, Diff, and AI Sessions views. The width is user-resizable and persisted. Files composes independent Workspace and on-demand [Sources](sources-browser.md) roots; source capability/state stays separate from workspace watching.
- **EditorArea:** hosts editable project files, read-only task artifacts, read-only git/agent diffs, singleton live cockpit tab, and the Kanban landing surface.
- **Pi session shell:** Sidebar AI Sessions lists live sessions; Cockpit Session hosts the full Pi Harness UI.
- **Task Cockpit:** read-only task/activity tabs derived from the live Pi RPC session and task artifacts.

`OpenTab` is a discriminated union in `shared/editorTabs.ts`; render by `kind`, not by string-matching IDs. Diff surfaces use static React tables and fail closed to metadata for large payloads rather than building huge Monaco render trees.

## Live cockpit and Pi RPC

The cockpit is a singleton user-driven surface. Its Session tab hosts the live/selected Pi Harness UI; its read-only task/activity tabs include General, Checklist, Trace, Friction, Plan, optional Tech Spec, and Diff. Cockpit visibility is `uiPrefsSlice.cockpitVisible`; harness events must not auto-open, hide, or retarget it. Content is derived from the live Pi RPC session via selectors. See [`state-architecture.md`](state-architecture.md) for A14.

Each Pi tab starts `pi --mode rpc` through Rust `pi_rpc_start_session`. The backend assigns a numeric cockpit session ID for GUI state while the Pi RPC UUID remains the stdin/RPC routing key. There is no embedded terminal support: no PTY commands, xterm surface, terminal-output events, or shell tab list.

Kanban-started Pi RPC sessions store explicit task context in `harnessSlice.piRpcSessionContextByCockpitId[sid]`; Cockpit selectors prefer the current `sessionsSlice.byId[sid].taskPath` assignment, with launch context as fallback. Explicit same-session task switches may replace that launch assignment. File-watcher `.lock` events can activate a task only for the live registered Pi RPC cockpit session and only when they do not conflict with explicit Kanban context.

## Event sources

Frontend session event policy and reconciliation live at
`src/features/session-events/application/`; `events/` adapts Redux, presentation,
transport, profiling and clock. `usePiRpcEvents` is the React subscription shell.
See [session event workflows](session-event-workflows.md) for public APIs and successor routing.

The full contract lives in [`integration-event-sources.md`](integration-event-sources.md). Keep the high-level rule here: external/harness/native events write domain facts only; user gestures own UI intent such as selected task, active tab, cockpit visibility, and live session.

Supported runtime sources include Pi prompt/RPC activity, `pi-rpc:done`/idle, Pi edit-location events, `.lock` watcher events, task artifact watcher events, non-noisy file watcher events, and `.git` metadata watcher events. No external event type may open, hide, retarget, or activate a UI surface.

## Kanban and Cockpit source routing

Do not maintain an exhaustive per-file Kanban inventory in this guide; it drifts as focused components are extracted. Use these durable routes instead:

- Board and detail UI: `src/features/kanban/ui/`.
- Eligibility public adapter and pure contract: `src/features/kanban/index.ts` and `src/features/kanban/domain/index.ts`.
- Board/scheduler/serialization projections: `src/features/kanban/model/` and `prompts/`.
- Orchestration: `src/features/kanban/application/`, composed by `state/kanbanThunks.ts`; native-driven reconciliation lives in `events/`.
- Parsed task metadata: `src-tauri/crates/pivan-domain/src/task/metadata.rs`; read orchestration in `pivan-application/src/workspace/metadata.rs`. See [backend wiring and contracts](backend-architecture.md#task-metadata-and-workspace-scanning-t0978).
- Workspace helper used by task runs: `scripts/kanban_session_transition.py`.

Cockpit feature contracts and evidence live in [Cockpit projections](cockpit-projections.md):
`features/cockpit/application/` owns artifact reads/activation, `domain/` owns pure
projections/parsers, and `state/`, `hooks/`, `ui/` adapt the existing state owners.
Shared activity/edit facts and identity helpers live in `shared/`; cross-feature
receipt/naming/cost wiring remains app composition in `store/thunks/harnessThunks.ts`.

Kanban/Cockpit share the public `features/kanban/ui/KanbanTaskDetailContent.tsx` surface. Inspect [Kanban ownership](kanban-workflows.md) and the checked source inventory before editing; [state architecture](state-architecture.md) retains slice/state rules.

### Task-run duration and legacy compatibility

Task runs have no Pivan-imposed wall-clock deadline. Start and explicit Resume are governed by unfinished work, real interruption/recovery, Stop/Pause and policy gates, not elapsed task duration. Request, process, network, bridge and CI-probe timeouts remain technical safeguards.

Schema-v1 `scheduler.deadline` is optional inert legacy input (including malformed values), never an active metadata field. Normal frontend, native and helper metadata serialization omits it; validation does not mutate files. Historical timeout outcomes, traces and execution evidence remain unchanged and readable, and stopped tasks require explicit Resume rather than automatic restart.

The dispatcher renderer removes the exact old stock `Deadline: {{deadline}}` template line in memory while preserving other customization. Other customized deadline instructions fail with an explicit alignment diagnostic instead of being silently deleted or passed to a new run. Align the selected workspace template/schema through the source-first workflow; do not rewrite already-delivered session prompts or bulk migrate tasks. Operators receive packaged behavior through a subsequent app/runtime update.

## Guided Create and questionnaire source routing

Guided task creation is the **New AI Session → Create task** path. Do not confuse it with `src/features/workspace/ui/CreateEntryModal.tsx`, which owns file/folder creation in the workspace tree.

Use these durable routes before broad searches:

- Launch lifecycle, public APIs and compatibility matrix: [session launch workflows](session-launch-workflows.md).
- Intake UI and per-session model/thinking overrides: `src/features/session-launch/ui/NewPiSessionModeDialog.tsx`.
- Guided category, target, validation, friction-lookback, and session-ID policy: `src/lib/guidedTaskCreation.ts`.
- Epic-local guidance presets: [authoring and diagnostics](epic-task-templates.md); `src/features/session-launch/hooks/useEpicTaskTemplates.ts` owns dialog-local loading, `src/features/session-launch/adapters/epicTaskTemplates.ts` the typed native boundary, `src-tauri/src/epic_task_template_ops.rs` bounded discovery, and `pivan-domain/src/workspace/task_templates.rs` literal parsing.
- Clarification prompt contract and workspace/epic context formatting: `src/features/session-launch/prompts/guidedCreateTaskPrompt.ts` and `src/features/session-launch/prompts/guidedCreateTaskPromptBuilder.ts`. The common executable-chain contract is unconditional in both builders (the workspace path reuses `readyToCreateContractBlock`); only the execution handoff is opt-in. Declaration/verification details belong to [the guided chain creation recipe](task-successors.md#guided-creation-recipe), not the autostart tail.
- Pi RPC session startup, task-specific naming, and first prompt dispatch: `src/features/session-launch/application/`; `src/store/thunks/guidedTaskCreationThunks.ts` retains the Redux adapter.
- Questionnaire protocol parsing, confirmation detection, and answer formatting: `src/features/session-interaction/domain/questionnaire.ts`.
- Inline questionnaire/confirmation rendering and answer submission: `src/features/session-interaction/ui/QuestionnaireToolWidget.tsx`; transcript/backlog/recent collapse behavior is in `src/features/session-interaction/ui/ActivityFeed.tsx`.
- Deterministic stub-created task evidence and fail-closed Cockpit association: `src/lib/guidedTaskCreationAssociation.ts`; session/task inference helpers live nearby under `src/lib/piSessionTask*.ts` and feed the assignment thunks.
- Regression tests usually start in `src/__tests__/guidedTaskCreation*.test.ts`, `src/__tests__/guidedTaskCreationAssociation.test.ts`, `src/__tests__/questionnaire.test.ts`, `src/__tests__/QuestionnaireToolWidget.test.tsx`, `src/__tests__/ActivityFeed.test.tsx`, `src/__tests__/PiHarnessPanelStreamingRegression.test.tsx`, and assignment coverage such as `src/__tests__/harnessThunks.test.ts`.

Ordinary questionnaires automatically show **Additional comments (optional)** below their questions, including legacy `repohub-questionnaire` blocks and native fallback widgets. No payload flag is needed. Submission still requires every answer (and nonblank active Other text); it sends one `Questionnaire answers:` message with the existing answer lines. Nonblank commentary is outer-trimmed and appended as `\n\nAdditional comments:\n<comment>`, preserving internal line breaks. Blank commentary leaves the message unchanged. Commentary shares the session/instance draft lifetime: retained across tab/session switches, cleared on manual/stale/container collapse or session close, never persisted across app restarts. Confirmation questionnaires retain their separate confirm-or-comment behavior and do not display this additional field.

For task assignment semantics, keep this section as source routing and link to [`integration-event-sources.md#task-assignment-and-activation`](integration-event-sources.md#task-assignment-and-activation) instead of duplicating the event decision matrix.

## State ownership and restart philosophy

Pi RPC and file-watcher facts own live cockpit data. The GUI intentionally does not persist an active task across restarts: startup begins with blank task selection and the editor lands on the Kanban projection until user or live-session activity says otherwise.

Persisted UI preferences are limited to preference-like values such as hidden done tasks, sidebar visibility/width, and default Pi model/thinking preferences. Do not add localStorage keys for active task, epic, session, or tab selection; that recreates stale phantom state after restart.

## Removed runtime paths

Do not reintroduce these removed integration paths:

- embedded PTY/xterm terminals;
- HTTP event ingestion from scripts, Claude Code, Pi CLI/non-RPC sessions, or shell processes;
- `.repohub-gui-bridge*.json` discovery files;
- `.claude/bin/rh-gui-emit`;
- `POST /api/harness/event` and `harness-activity` Tauri events;
- `RH_GUI_TERMINAL_SESSION_ID` threading;
- `.pi/extensions/repohub-gui-bridge.ts` GUI event emission;
- hook-spawned GUI git lifecycle notifications.

## Route specialized detail elsewhere

- Redux/state rules, action naming, and A13/A14/A15 — [`state-architecture.md`](state-architecture.md).
- Pi RPC/file watcher/native git event catalog — [`integration-event-sources.md`](integration-event-sources.md).
- Dev bridge and screenshot smoke commands — [`dev-bridge.md`](dev-bridge.md).
- Release-note fragments and release-cut workflow — [`release-notes.md`](release-notes.md).
- Blank windows, HMR storms, cursor jumps, stale process groups, recurring Pi RPC gotchas — [`gotchas.md`](gotchas.md).
