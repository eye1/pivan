# Pivan — Agent Codebase Guide

After [`pivan-overview.md`](pivan-overview.md), read only the sections you need. This guide owns the source map and routes from an area of code to its ownership and behavior contracts. It does not hold behavior contracts itself: when a rule about a feature changes, edit that feature's guide, not this file. Inspect current source and matching tests for exact filenames. See [components](components-overview.md) for the system diagram and [backend architecture](backend-architecture.md) for Rust contracts, crate direction, Tauri composition and checked ownership.

## Runtime and build boundary

Use [contributor setup](contributor-setup.md#gui-contributor-setup) for the development
stack and optional system-Pi selection; [runtime dependencies](components-overview.md#runtime-dependencies-and-delivery)
and the [installer reference](installer.md#managed-git-and-gh) own production tools and version requirements.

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
├── src/transport{.rs,/}   Tauri command/wire mappings and capability-specific wiring
├── src/*_ops.rs           native capability adapters and their owner submodules
├── src/app_paths.rs, atomic_file.rs, writer_lock.rs
│                          native support: app paths, durable replacement, writer locks
├── src/file_watcher.rs, workspace_scan.rs, dev_bridge.rs
│                          watcher, workspace scan adapter, development bridge
├── src/test_support.rs    cfg(test)-only native fixture isolation
├── command-contract.json  Tauri command snapshot
├── crates/pivan-domain/   pure values and policy
├── crates/pivan-application/
│                          capability use cases and ports
├── harness-prompts/       app-owned GUI prompt corpus, compiled into the app
├── harness-skills/        bundled skills package, compiled into the app
└── workspace-scaffold/    files seeded into a new workspace

tools/pivan-harness/       shipped pivan-harness CLI and Python runtime, with tests
installer/                 files shipped inside the installer PKG
scripts/                   repo automation: CI, guardrails, build, packaging, release, smoke, dev and demo
frontend-tooling/          frontend ownership declarations, ESLint boundaries and Vitest sequencing
test-fixtures/             test data shared by Rust, TypeScript and Python
```

The root holds the public `install.sh` and daily developer entry points (`build-prod.sh`, `install-prod.sh`, `launch-dev.sh` and `launch-prod.sh`). Package builders live in `scripts/`, not alongside the files they ship.

When the registered Tauri command names or argument names change, update [`src-tauri/command-contract.json`](../src-tauri/command-contract.json) alongside them. See [Final composition and local reasoning](backend-architecture.md#final-composition-and-local-reasoning) for what the snapshot pins.

The features are `cockpit`, `editor`, `git`, `kanban`, `monitoring`, `onboarding`, `preferences`, `session-events`, `session-interaction`, `session-launch` and `workspace`. If this map seems stale, trust the live source tree and update this guide only when a durable category or boundary changes.

## Frontend feature ownership

`frontend-tooling/frontend-ownership.json` declares feature owners, explicit outside-tree assignments and exact named permissions, with no temporary edges. Files in a declared `src/features/<name>/` folder are owned without per-file entries; complete browser scanning still rejects unknown feature folders, unowned files and stale or duplicate assignments. Folder ownership does not make private modules public. [Feature boundaries](frontend-feature-boundaries.md) owns the allowed graph and public APIs; [app composition](frontend-app-composition.md) owns app/store/provider lifetimes, shared/platform contracts and cycle/import enforcement. Prefer feature-local code over the retained horizontal folders.

Each area has one contract guide. Before changing that area, read its introduction
and read map, the contracts selected for the affected operation, and its state
boundary where one exists. Links below select owners, not a mandatory whole-file
read of unrelated operations. Without a map, use the affected named H2 contracts
and shared ownership context. Union adjacent/shared consumers; uncertain or
cross-cutting impact expands the read. Explicit complete-guide/packet obligations
remain binding under the [source-guide selection rules](pivan-overview.md#how-to-select-and-read-sections):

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
- Event ingress: [Integration event sources](integration-event-sources.md) (routes to the Pi, publication and watcher/native-sync guides); state: [file watcher facts](state-architecture.md#file-watcher-facts).

## Ownership rules

Before changing code, read [Source ownership](source-ownership.md#ownership-rules):
it owns the cross-layer responsibility matrix and practical defaults.
This route is required for code changes, including existing packet prerequisites.
Then follow the feature/state routes above for the affected behavior.
Code carries no comments: record a decision in [docs/adr](adr/README.md) and let `scripts/check_no_comments.py` enforce it.

## App surfaces and runtime model

Read the owning contract for the surface you change; inspect its source for current
field names rather than treating this router as a second behavior specification.

| Surface or lifecycle                        | Contract owner                                                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sidebar, Workspace, Sources and Built-ins   | [Workspace browsing](workspace-browsing.md), [Sources](sources-browser.md), [built-in browser](bundled-harness-skills.md#read-only-browser)                        |
| Editor tabs and diff rendering              | [Editor documents](editor-documents.md), [Git workflows](git-workflows.md)                                                                                         |
| Cockpit visibility, tabs and projections    | [Cockpit projections](cockpit-projections.md), [state rules](state-architecture.md#architecture-rules-a10-a15)                                                     |
| Pi launch, transport and session identities | [Session launch read map](session-launch-workflows.md#public-contracts-and-single-owners), [Pi event read map](integration-event-sources.md#pi-rpc-cockpit-events) |
| Task assignment and activation              | [Assignment matrix](guided-publication-events.md#task-assignment-and-activation)                                                                                   |
| Workspace discovery and refresh             | [Workspace scanning](backend-architecture.md#task-metadata-and-workspace-scanning)                                                                                 |
| Native restart and frontend-only recovery   | [Persistence](state-architecture.md#localstorage-persistence), [frontend recovery](frontend-reset-recovery.md)                                                     |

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
- Task-run helper: `pivan-harness kanban-transition` enters through `tools/pivan-harness/runtime/agent/kanban_transition.py`; `kanban_writer.py` sequences the write using `kanban_transition_rules.py`. Local smoke evidence uses `pivan-harness smoke-evidence`; see the [CLI helper contract](cli/kanban.md#gui-prompt-helper-commands).

**Cockpit**

- `features/cockpit/application/` owns artifact reads/activation, `domain/` owns pure projections/parsers, and `state/`, `hooks/`, `ui/` adapt the existing state owners.
- Shared activity/edit facts and identity helpers live in `shared/`; cross-feature receipt/naming/cost wiring remains app composition in `store/thunks/harnessThunks.ts`.

**Session events**

- Event policy and reconciliation: `src/features/session-events/application/`; `events/` adapts Redux, presentation, transport, profiling and clock. `usePiRpcEvents` is the React subscription shell.

**Remote CI Repair**

- The deterministic repair packet is built by `runtime/agent/remote_ci_repair_tasks.py` and `remote_ci_repair_packet.py` under `tools/pivan-harness/`; `EditorKanban` composes the explicit failed-job gesture with normal Kanban Start. Repair does not use the ordinary launch path, and the retained diagnostic prompt ID is not a launch contract. See the [owning-task contract](monitoring-workflows.md#explicit-remote-ci-repair).

## Guided Create and questionnaire source routing

Guided task creation is the **New AI Session → Create task** path. Do not confuse it with `src/features/workspace/ui/CreateEntryModal.tsx`, which owns file/folder creation in the workspace tree. Behavior contracts: [session launch workflows](session-launch-workflows.md) for launch, [task-create-session](task-create-session.md) for background delegation, and [session interaction](session-interaction.md#questionnaire-answers-comments-and-multi-select) for questionnaire answers.

- **Prompt corpus:** fixed GUI launch/repair/dispatcher/resume prompts are app-owned Markdown in `src-tauri/harness-prompts/`, compiled into the app and served by the `read_bundled_prompt_template` command (`src/services/promptTemplates.ts`). Dev and packaged apps use the same corpus; retained workspace `.agents/prompts` copies cannot override it. Custom Pi prompt discovery and epic-local task guidance are separate.
- **Intake UI and per-session model/thinking overrides:** `src/features/session-launch/ui/NewPiSessionModeDialog.tsx`.
- **Guided intake rules** (category and target admission, screenshot limits): `src/features/session-launch/model/guidedCreateTaskIntake.ts`. Category prompt guidance and session IDs stay in `src/features/session-launch/prompts/guidedTaskCreation.ts`.
- **Prompt assembly:** `src/features/session-launch/prompts/guidedCreateTaskPrompt.ts` and `guidedCreateTaskPromptBuilder.ts` format workspace/epic input; the shared body is `src-tauri/harness-prompts/guided-create-task.md`. Chain declaration details belong to the [guided chain creation recipe](task-successors.md#guided-creation-recipe); packet-authoring ownership belongs to [documentation → Task packet](../src-tauri/harness-skills/.agents/skills/documentation/SKILL.md#task-packet).
- **Session startup, task naming and first prompt dispatch:** `src/features/session-launch/application/`; `src/features/session-launch/state/guidedTaskCreationThunks.ts` retains the Redux adapter.
- **Background creator delegation:** native lifecycle in `src-tauri/src/task_start/creation.rs`, strict input in domain `task_authority/creation.rs`, frontend in `services/taskCreateSession.ts` and session-launch `state/creatorRequestThunks.ts`, `hooks/useCreatorRequests.ts`, `state/openCreatorSession.ts`.
- **Epic-local guidance presets:** [authoring and diagnostics](epic-task-templates.md); `hooks/useEpicTemplates.ts` and `adapters/epicTaskTemplates.ts` in session-launch, `src-tauri/src/epic_task_template_ops.rs` for bounded discovery, `pivan-domain/src/workspace/task_templates.rs` for parsing.
- **Stop-message and clarification guidance:** the compiled `src-tauri/harness-prompts/operator-stop-messages.md` (mid-work stops that wait for the operator) and `questionnaire-clarification.md`, each appended once by native Pi process startup independently of role prompts.
- **Questionnaires and quick replies:** parsing and form answer formatting in `src/features/session-interaction/domain/questionnaire.ts`; transcript lifetime in `domain/openQuestionnaire.ts`, feed layout in `domain/piRpcActivityFeedPlan.ts`, answer controls in `ui/ActivityFeedQuestionnaireEntries.tsx` and `ui/QuestionnaireToolWidget.tsx`. See [assistant interaction blocks](session-interaction.md#assistant-interaction-blocks).
- **Stub-created task association and Resume inference:** `src/features/session-launch/model/`, with the named `adapters/taskAssociation.ts` contract for app, Cockpit and Kanban readers. Assignment semantics belong to the [assignment matrix](guided-publication-events.md#task-assignment-and-activation).
- **Regression tests** usually start in the `guidedTaskCreation*`, `questionnaire`, `QuestionnaireToolWidget`, `ActivityFeed`, `PiHarnessPanelStreamingRegression` and `harnessThunks` suites under `src/__tests__/`.

## Other routes

- Dev bridge and screenshot smoke commands: [`dev-bridge.md`](dev-bridge.md).
- Validation, checkout preparation and PRs: [validation read map](development-testing.md#validation), [preparation](contributor-setup.md#prepare-a-checkout) and [PR delivery](development-testing.md#propose-a-change); CI internals: [`ci-infrastructure.md`](ci-infrastructure.md).
- Release-note fragments and release-cut workflow: [`release-notes.md`](release-notes.md).
- Blank windows, HMR storms, cursor jumps, stale process groups, recurring Pi RPC gotchas: [`gotchas.md`](gotchas.md).
