# Pivan — Agent Codebase Guide

After [`pivan-overview.md`](pivan-overview.md), read only the sections you need. This guide owns the source map, the ownership rules and the routes from an area of the code to the guide that holds its contract. It does not hold behavior contracts itself: when a rule about a feature changes, edit that feature's guide, not this file. Inspect current source and matching tests for exact filenames. See [components](components-overview.md) for the system diagram and [backend architecture](backend-architecture.md) for Rust contracts, crate direction, Tauri composition and checked ownership.

## Runtime and build boundary

**Stack:** React 19 + TypeScript + Vite, Redux Toolkit, Monaco editor, react-arborist, react-markdown, Tauri 2, Rust, Vitest, and Cargo-based Rust validation. Development needs Node.js/npm and Rust/Cargo; see [contributor setup](development-testing.md#gui-contributor-setup).

**Production:** macOS, an externally available `node` runtime, and managed Git/gh with enforced minimum versions ([installer reference](installer.md#managed-git-and-gh)). Pivan bundles a pinned Pi CLI package for GUI RPC sessions but intentionally bundles neither Node nor npm. A system `pi` CLI is optional and can be selected for GUI development/testing with `PIVAN_PI_RPC_SOURCE=system`.

## Source map

```text
src/
├── App.tsx, main.tsx      app shell and React entry/providers
├── app/                   app composition: cross-feature commands, events and hooks
├── features/<name>/       feature-owned code (most of the frontend), in layers:
│                          domain/ application/ model/ adapters/ state/ hooks/ ui/ events/ prompts/
├── shared/                contracts and presentation reused by several features
├── services/              typed Tauri invoke()/listen wrappers (platform-owned)
├── store/                 store composition and retained slices, selectors, thunks, middleware
├── surfaces/              retained top-level shells: Sidebar, EditorArea, PiSessionPanel
├── components/, hooks/    retained app-level UI pieces and React lifecycles
├── lib/, parsers/         retained pure helpers
├── piExtensions/          Pi-side extensions (tool-boundary guard), outside the browser inventory
├── types.ts, types/       workspace/task/tree records and Pi RPC types
├── assets/, styles/       static assets and shared CSS
└── __tests__/             Vitest suites

src-tauri/
├── src/lib.rs, main.rs    native bootstrap, managed state and command registration
├── src/transport.rs       Tauri command/wire mappings and static capability wiring
├── src/*_ops.rs           native capability adapters: workspace, Git, Pi, CI, etc.
├── src/app_paths.rs, atomic_file.rs
│                          native support: app-owned paths, durable file replacement
├── src/file_watcher.rs, workspace_scan.rs, dev_bridge.rs
│                          watcher, workspace scan adapter, development bridge
├── src/test_support.rs    cfg(test)-only native fixture isolation
├── crates/pivan-domain/   pure values and policy
├── crates/pivan-application/
│                          capability use cases and ports
├── harness-prompts/       app-owned GUI prompt corpus, compiled into the app
├── harness-skills/        bundled skills package, compiled into the app
└── workspace-scaffold/    files seeded into a new workspace

tools/pivan-harness/       pivan-harness CLI and Python runtime helpers, with tests
scripts/                   CI, build, smoke and release scripts; scripts/tests/
tooling/                   frontend ownership declarations, ESLint boundaries, Vitest sequencing
```

The features are `cockpit`, `editor`, `git`, `kanban`, `monitoring`, `onboarding`, `preferences`, `session-events`, `session-interaction`, `session-launch` and `workspace`. If this map seems stale, trust the live source tree and update this guide only when a durable category or boundary changes.

## Frontend feature ownership

`tooling/frontend-ownership.json` declares feature owners, explicit outside-tree assignments and exact named permissions, with no temporary edges. Files in a declared `src/features/<name>/` folder are owned without per-file entries; complete browser scanning still rejects unknown feature folders, unowned files and stale or duplicate assignments. Folder ownership does not make private modules public. [Feature boundaries](frontend-feature-boundaries.md) owns the allowed graph and public APIs; [app composition](frontend-app-composition.md) owns app/store/provider lifetimes, shared/platform contracts and cycle/import enforcement. Prefer feature-local code over the retained horizontal folders.

Each area has one contract guide; read it, and its state boundary where one exists, before changing that area:

- `kanban`: [Kanban workflows](kanban-workflows.md); state: [feature eligibility](state-architecture.md#feature-eligibility-boundary).
- `session-events`: [Session event workflows](session-event-workflows.md); state: [Pi RPC event facts](state-architecture.md#pi-rpc-event-facts).
- `session-launch`: [Session launch workflows](session-launch-workflows.md).
- `session-interaction`: [Session interaction](session-interaction.md).
- `cockpit`: [Cockpit projections](cockpit-projections.md); state: [Cockpit read model](state-architecture.md#cockpit-read-model-boundary).
- `workspace`: [Workspace browsing](workspace-browsing.md) and [Sources](sources-browser.md); state: [workspace browsing](state-architecture.md#workspace-browsing-boundary).
- `editor`: [Editor documents](editor-documents.md); state: [editor document](state-architecture.md#editor-document-boundary).
- `git`: [Git workflows](git-workflows.md); state: [Git workflow](state-architecture.md#git-workflow-boundary).
- `onboarding`: [Onboarding workflows](onboarding-workflows.md); state: [onboarding](state-architecture.md#onboarding-form-and-workflow-boundary).
- `monitoring`: [Monitoring workflows](monitoring-workflows.md); state: [monitoring](state-architecture.md#monitoring-boundary).
- `preferences`: [Preferences and diagnostics](preferences-diagnostics.md); state: [preference and diagnostic](state-architecture.md#preference-and-diagnostic-boundary).
- App composition: [App composition](frontend-app-composition.md); state: [app composition](state-architecture.md#app-composition-boundary).
- Event ingress: [Integration event sources](integration-event-sources.md); state: [file watcher facts](state-architecture.md#file-watcher-facts).

## Ownership rules

| Area                           | Owns                                                   | Must not own                                        |
| ------------------------------ | ------------------------------------------------------ | --------------------------------------------------- |
| Feature `domain/`              | Pure decisions and values                              | Clock, packages, UI, state, services, effects       |
| Feature `application/`         | Effect sequencing behind injected capabilities         | Frameworks, adapters, direct transport              |
| Feature `model/`               | Pure projections and serializers; may read the clock   | IO, npm packages, browser/timer/process globals     |
| Feature outer layers           | Framework, Redux and transport glue for the feature    | Other features' private modules                     |
| `app/`, `App.tsx`              | Shell composition and cross-feature wiring             | Domain state, feature policy, transport logic       |
| `shared/`                      | Genuinely reused leaf contracts and presentation       | Feature policy or app implementation                |
| `services/`                    | Typed `invoke()`/listen wrappers                       | React state, orchestration, business policy         |
| `store/`                       | Redux state, selectors, listeners, thunks              | UI intent mixed with runtime facts                  |
| Retained UI folders            | Top-level shells, app-level UI, one lifecycle per hook | Cross-surface policy, runtime facts, transport      |
| Retained pure folders          | Pure logic and parsing                                 | React, JSX, side effects                            |
| Rust `lib.rs`                  | Plugin/state wiring, setup, command registration       | Capability policy, transport payload definitions    |
| Rust transport                 | Command/wire mappings, static capability wiring        | Inner policy or new authority                       |
| Rust native support            | App-owned paths, durable whole-file replacement        | Capability policy, references to other capabilities |
| Rust adapters                  | Native effects, observations, resource lifetime        | Copies of migrated inner policy                     |
| Rust application/domain crates | Capability use cases/ports, pure values and policy     | Tauri, native I/O, clocks, process or env reads     |

Feature outer layers are `adapters/`, `state/`, `hooks/`, `ui/` and `events/`. The retained UI folders are `surfaces/`, `components/` and `hooks/`; the retained pure folders are `lib/` and `parsers/`. Native support is `app_paths.rs` and `atomic_file.rs`. [State architecture](state-architecture.md) owns the Redux rules; [feature boundaries](frontend-feature-boundaries.md#allowed-graph) owns the exact import rules for each layer.

Practical defaults:

- Prefer feature-local `ui/` and `hooks/` for feature UI/lifecycles; retained surface pieces may use `components/`. Split when a surface gains a second lifecycle.
- A feature needs only the layers it has real logic for: do not create a layer folder for one small function; keep it beside its only consumer or in the nearest existing layer. Only genuinely reused contracts belong in shared ownership. Add appropriate Vitest coverage.
- Adding files within a declared feature requires no ownership-list edit. Outside-feature paths still need explicit assignments; public/dependency/purity permissions always remain explicit.
- Before writing a low-level path or file mechanism inside a native capability, use native support, or extend it when two capabilities need the same mechanism.
- New Tauri calls go through `services/`; do not call raw `invoke()` from components.
- External Pi/watcher/native events write domain facts, never UI intent: only user gestures own task/tab/session selection and cockpit visibility.
- Update specialized docs instead of duplicating their details here.

## App surfaces and runtime model

```text
┌──────────────┬────────────────────────────────────────┐
│   Sidebar    │         Editor / Cockpit / Kanban       │
│ tasks/files/ │   Cockpit Session tab hosts Pi Harness  │
│ diff/pi tabs │                                        │
└──────────────┴────────────────────────────────────────┘
```

- **Sidebar:** Tasks, Files, Diff and AI Sessions views; the width is user-resizable and persisted. Files composes independent Workspace, on-demand [Sources](sources-browser.md) and Built-ins roots.
- **EditorArea:** editable project files, read-only task artifacts, read-only git/agent diffs, the singleton live cockpit tab and the Kanban landing surface. `OpenTab` is a discriminated union in `shared/editorTabs.ts`; render by `kind`, not by string-matching IDs. Diff surfaces use static React tables and fail closed to metadata for large payloads.
- **Cockpit:** a singleton user-driven surface. Its Session tab hosts the live or selected Pi Harness UI; the other tabs are read-only projections of the live Pi RPC session and task artifacts. Visibility is `uiPrefsSlice.cockpitVisible`; harness events must not open, hide or retarget it ([A14](state-architecture.md#architecture-rules-a10-a15)). [Cockpit projections](cockpit-projections.md) owns the tab rail and its availability rules.
- **Pi RPC:** each Pi tab starts `pi --mode rpc` through Rust `pi_rpc_start_session`. The backend assigns a numeric cockpit session ID for GUI state; the Pi RPC UUID remains the stdin/RPC routing key. There is no embedded terminal: no PTY commands, xterm surface, terminal-output events or shell tab list.
- **Task assignment:** Kanban-started sessions store explicit task context in `harnessSlice.piRpcSessionContextByCockpitId[sid]`; Cockpit selectors prefer the current `sessionsSlice.byId[sid].taskPath`, with launch context as fallback. The [assignment and activation matrix](integration-event-sources.md#task-assignment-and-activation) owns same-session switches and `.lock` watcher activation.
- **Workspace model:** `scan_current_workspace` returns `WorkspaceSummary` with epics, their tasks and the direct children of the canonical repositories root; it does not scan `<workspace>/repos`. Rescans run at startup, on focus and on watcher events. [Workspace scanning](backend-architecture.md#task-metadata-and-workspace-scanning-t0978) owns status and progress parsing.
- **Restart:** a full native-app restart begins with blank task selection and the editor on Kanban. Persisted UI state is limited to preference-like values; do not add localStorage keys for active task, epic, session or tab selection. See [localStorage persistence](state-architecture.md#localstorage-persistence) and the narrow [frontend-only recovery path](frontend-reset-recovery.md).

## Removed runtime paths

The canonical prohibition list is [Unsupported runtime paths](integration-event-sources.md#unsupported-runtime-paths). Read it before integration or runtime changes; the removed paths must not be reintroduced. This heading remains for existing links.

## Source routes by area

Do not maintain per-file inventories here; they drift. Use these durable routes.

**Kanban**

- Board and detail UI: `src/features/kanban/ui/`. Kanban and Cockpit share the public `features/kanban/ui/KanbanTaskDetailContent.tsx` surface.
- Eligibility public adapter and pure contract: `src/features/kanban/index.ts` and `src/features/kanban/domain/index.ts`; shared creation policy: `src/shared/taskCreation.ts`.
- Board/scheduler/serialization projections: `src/features/kanban/model/` and `prompts/`.
- Orchestration: `src/features/kanban/application/`, composed by `state/kanbanThunks.ts`; native-driven reconciliation lives in `events/`.
- Parsed task metadata: `src-tauri/crates/pivan-domain/src/task/metadata.rs`; read orchestration in `pivan-application/src/workspace/metadata.rs`.
- Task-run helper: `pivan-harness kanban-transition`, implemented in `tools/pivan-harness/runtime/agent/kanban_transition.py`. Local smoke evidence uses `pivan-harness smoke-evidence`; see the [CLI helper contract](pivan-harness-cli.md#gui-prompt-helper-commands).

**Cockpit**

- `features/cockpit/application/` owns artifact reads/activation, `domain/` owns pure projections/parsers, and `state/`, `hooks/`, `ui/` adapt the existing state owners.
- Shared activity/edit facts and identity helpers live in `shared/`; cross-feature receipt/naming/cost wiring remains app composition in `store/thunks/harnessThunks.ts`.

**Session events**

- Event policy and reconciliation: `src/features/session-events/application/`; `events/` adapts Redux, presentation, transport, profiling and clock. `usePiRpcEvents` is the React subscription shell.

**Remote CI Repair**

- The deterministic repair packet is built by `runtime/agent/remote_ci_repair_tasks.py` and `remote_ci_repair_packet.py` under `tools/pivan-harness/`; `EditorKanban` composes the explicit failed-job gesture with normal Kanban Start. Repair does not use the ordinary launch path, and the retained diagnostic prompt ID is not a launch contract. See the [owning-task contract](monitoring-workflows.md#explicit-remote-ci-repair-t1250).

## Guided Create and questionnaire source routing

Guided task creation is the **New AI Session → Create task** path. Do not confuse it with `src/features/workspace/ui/CreateEntryModal.tsx`, which owns file/folder creation in the workspace tree. Behavior contracts: [session launch workflows](session-launch-workflows.md) for launch, [task-create-session](task-create-session.md) for background delegation, and [session interaction](session-interaction.md#questionnaire-answers-comments-and-multi-select) for questionnaire answers.

- **Prompt corpus:** fixed GUI launch/repair/dispatcher/resume prompts are app-owned Markdown in `src-tauri/harness-prompts/`, compiled into the app and served by the compatibility `read_workspace_prompt_template` command (`src/services/promptTemplates.ts`). Dev and packaged apps use the same corpus; retained workspace `.agents/prompts` copies cannot override it. Custom Pi prompt discovery and epic-local task guidance are separate.
- **Intake UI and per-session model/thinking overrides:** `src/features/session-launch/ui/NewPiSessionModeDialog.tsx`.
- **Guided category, target, validation, friction-lookback and session-ID policy:** `src/lib/guidedTaskCreation.ts`.
- **Prompt assembly:** `src/features/session-launch/prompts/guidedCreateTaskPrompt.ts` and `guidedCreateTaskPromptBuilder.ts` format workspace/epic input; the shared body is `src-tauri/harness-prompts/guided-create-task.md`. Chain declaration details belong to the [guided chain creation recipe](task-successors.md#guided-creation-recipe); packet-authoring ownership belongs to [task-lifecycle → Nonredundant packet authoring](../src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md#nonredundant-packet-authoring).
- **Session startup, task naming and first prompt dispatch:** `src/features/session-launch/application/`; `src/store/thunks/guidedTaskCreationThunks.ts` retains the Redux adapter.
- **Background creator delegation:** native lifecycle in `src-tauri/src/task_start/creation.rs`, strict input in domain `task_authority/creation.rs`, frontend in `services/taskCreateSession.ts` and session-launch `state/creatorRequestThunks.ts`, `hooks/useCreatorRequests.ts`, `state/openCreatorSession.ts`.
- **Epic-local guidance presets:** [authoring and diagnostics](epic-task-templates.md); `hooks/useEpicTaskTemplates.ts` and `adapters/epicTaskTemplates.ts` in session-launch, `src-tauri/src/epic_task_template_ops.rs` for bounded discovery, `pivan-domain/src/workspace/task_templates.rs` for parsing.
- **Clarification guidance:** the compiled `src-tauri/harness-prompts/questionnaire-clarification.md`, appended once by native Pi process startup independently of role prompts.
- **Questionnaire protocol:** parsing, confirmation detection and answer formatting in `src/features/session-interaction/domain/questionnaire.ts`; rendering and submission in `ui/QuestionnaireToolWidget.tsx`; transcript collapse behavior in `ui/ActivityFeed.tsx`.
- **Stub-created task association:** `src/lib/guidedTaskCreationAssociation.ts`, with session/task inference helpers in `src/lib/piSessionTaskAssociation.ts` and `piSessionTaskInference.ts`. Assignment semantics belong to the [assignment matrix](integration-event-sources.md#task-assignment-and-activation).
- **Regression tests** usually start in the `guidedTaskCreation*`, `questionnaire`, `QuestionnaireToolWidget`, `ActivityFeed`, `PiHarnessPanelStreamingRegression` and `harnessThunks` suites under `src/__tests__/`.

## Other routes

- Dev bridge and screenshot smoke commands: [`dev-bridge.md`](dev-bridge.md).
- Validation, checkout preparation and PRs: [`development-testing.md`](development-testing.md); CI internals: [`ci-infrastructure.md`](ci-infrastructure.md).
- Release-note fragments and release-cut workflow: [`release-notes.md`](release-notes.md).
- Blank windows, HMR storms, cursor jumps, stale process groups, recurring Pi RPC gotchas: [`gotchas.md`](gotchas.md).
