# Pivan — Agent Codebase Guide

After [`pivan-overview.md`](pivan-overview.md), read only the selected ownership/runtime sections. Boundary links below route to canonical state rules and their specialist contracts, not additional whole-guide prereads. Inspect current source and matching tests for exact filenames; prefer durable boundaries over exhaustive inventories. See [components](components-overview.md) for the system diagram and [backend architecture](backend-architecture.md) for Rust contracts, crate direction, Tauri composition and checked ownership.

## Runtime and build boundary

**Production operator requirements:** macOS, compatible Git (minimum 2.55.0), and an externally available `node` runtime. GitHub CLI workflows require gh 2.98.0 or newer. Pivan uses managed Homebrew-backed Git/gh with validated compatible fallback; see the [installer reference](installer.md#managed-git-and-gh) for repair and diagnostic behavior. Pivan bundles a pinned Pi CLI package for GUI RPC sessions by default, but intentionally does not bundle Node or npm. A system `pi` CLI is optional for Terminal convenience and can be selected for GUI development/testing with `PIVAN_PI_RPC_SOURCE=system`.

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
└── small support modules  exec env, state log, production admission, etc.
```

If this map seems stale, trust the live source tree and update this guide only when a durable category or boundary changes.

## Frontend feature ownership

[Feature boundaries](frontend-feature-boundaries.md) owns the delivered graph/APIs/evidence; `tooling/frontend-ownership.json` declares feature owners, explicit outside-tree
assignments and exact named permissions, with no temporary edges. Files in a declared
`src/features/<name>/` folder are owned without per-file entries; complete browser
scanning still rejects unknown feature folders, unowned files and stale/duplicate
assignments. Folder ownership does not make private modules public. [App composition](frontend-app-composition.md) owns app/store/provider lifetimes, shared/platform contracts and cycle/import enforcement. Prefer feature-local domain/application/UI/state over the older horizontal layout above.

[Kanban workflows](kanban-workflows.md) owns Start/Resume, codecs, board/state/events and Resume HITL preservation; native admission authority is unchanged. Eligibility: `src/features/kanban/domain/` through `src/features/kanban/index.ts` TaskSummary adapter; shared creation policy: `src/shared/taskCreation.ts`.

[Session interaction](session-interaction.md) owns UI/hooks/domain, framework-free commands/auth/hydration and session Redux. Shared activity/tool/model contracts keep Redux out of event/launch/cockpit consumers; launch owns provider/draft lifetime.

## Ownership rules

| Area                                                   | Owns                                                                    | Must not own                                                                             |
| ------------------------------------------------------ | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `App.tsx`                                              | Shell composition and cross-surface wiring                              | Domain state, transport logic, unrelated lifecycle                                       |
| `surfaces/`                                            | One top-level UI surface per file                                       | Internals that should be focused `components/`                                           |
| `components/`                                          | Surface-scoped UI pieces with one responsibility                        | Cross-surface policy, runtime facts, unrelated lifecycle                                 |
| `hooks/`                                               | React lifecycle glue                                                    | UI rendering or Tauri transport                                                          |
| `lib/`                                                 | Pure logic and policy helpers                                           | React, JSX, side effects                                                                 |
| `harness/`                                             | Pure cockpit/session activity modeling                                  | UI or side effects                                                                       |
| `parsers/`                                             | Pure parsing/path/status extraction                                     | React or Tauri transport                                                                 |
| `services/`                                            | Typed `invoke()` wrappers                                               | React state, orchestration, raw business policy                                          |
| `store/`                                               | Redux Toolkit state, selectors, listener middleware, thunks             | UI intent mixed with runtime facts; see [`state-architecture.md`](state-architecture.md) |
| `styles/`                                              | Shared style assets                                                     | Hidden ownership/lifecycle behavior                                                      |
| Rust `lib.rs`                                          | Plugin/state wiring, setup and command registration                     | Capability policy or transport payload definitions                                       |
| Rust transport                                         | Tauri command/wire mappings and static cross-capability wiring          | Inner policy or new authority                                                            |
| Rust native support (`app_paths.rs`, `atomic_file.rs`) | App-owned path resolution and durable whole-file replacement            | Capability policy or references to other native capabilities                             |
| Rust adapters                                          | Native effects, canonical observations, resource and transport lifetime | Copies of migrated inner policy                                                          |
| Rust application/domain                                | Capability use cases/ports and pure values/policy in separate crates    | Tauri, native I/O, clocks, process or environment reads                                  |

Practical defaults:

- Prefer feature-local `ui/` and `hooks/` for feature UI/lifecycles; retained surface pieces may use `components/`. Split when a surface gains a second lifecycle.
- Put feature logic in `domain/`, `application/` or `model/` according to responsibility: `domain/` holds pure decisions and values (no clock, no packages); `application/` sequences effects behind injected capabilities; `model/` holds pure projections, serializers and text builders that may read the clock. A feature needs only the layers it has real logic for: do not create a layer folder for one small function; keep it beside its only consumer or in the nearest existing layer. Only genuinely reused contracts belong in shared ownership. Retained horizontal pure logic uses `lib/`, `harness/` or `parsers/`. Add appropriate Vitest coverage.
- Adding files within a declared feature requires no ownership-list edit. Outside-feature paths still need explicit assignments; public/dependency/purity permissions always remain explicit.
- Before writing a low-level path or file mechanism inside a native capability, use native support, or extend it when two capabilities need the same mechanism.
- New Tauri calls go through `services/`; do not call raw `invoke()` from components.
- Update specialized docs instead of duplicating their details here.

## Editor document boundary

Read the canonical [editor state boundary](state-architecture.md#editor-document-boundary) and [editor contract](editor-documents.md) for document operations, Monaco ownership and save completion. Shared OpenTab formats live in `src/shared/editorTabs.ts`; EditorArea stays app composition.

## Workspace browsing boundary

Read the canonical [workspace state boundary](state-architecture.md#workspace-browsing-boundary) and [browsing contract](workspace-browsing.md). `app/hooks/useTaskRetention.ts` owns selected-workspace lifetime; event composition/subscriptions route through the event guide.

## Git workflow boundary

Read the canonical [Git state boundary](state-architecture.md#git-workflow-boundary) and [Git contract](git-workflows.md). `app/commands/fileEntryThunks.ts` composes Workspace IO, Editor tabs and Git selection without a feature dependency cycle.

## Onboarding boundary

Read the canonical [onboarding state boundary](state-architecture.md#onboarding-form-and-workflow-boundary) and [onboarding contract](onboarding-workflows.md) for setup/readiness sequencing and local form lifetime.

## Monitoring boundary

Read the canonical [monitoring state boundary](state-architecture.md#monitoring-boundary) and [monitoring contract](monitoring-workflows.md) for independent local/protected-branch lifetimes, finite task results and user-owned repair. Durable remote facts live in the workspace Git-private branch-health store; ordinary observation does not reconcile historical task alarms or send task-history notifications.

## Preferences and diagnostics boundary

Read the canonical [preference state boundary](state-architecture.md#preference-and-diagnostic-boundary) and [preferences/diagnostics contract](preferences-diagnostics.md) for serialization, automated export, About and instrumentation.

## Workspace model

`scan_current_workspace` returns `WorkspaceSummary`: `epics/E**/` → `EpicSummary`, `T**/` → `TaskSummary` (root-checklist status/progress), and direct canonical `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}` children → `RepoSummary`. It does not scan `<workspace>/repos`.

Rescans occur at startup, focus and watcher events across selected workspace/canonical repos/app-owned worktrees. Rust watching owns task artifacts, tab cleanup, tree/git refresh, selected `.git` metadata and pending native-sync paths. Parsing takes the first `**Status:**`/`## Status:` and first number in `**Progress:**`.

### Epic notes

New epics include empty shared `notes.md` beside epic/INDEX. The expanded epic's **notes.md** action uses the normal Markdown editor/save/reopen/external-refresh lifecycle; no schema/headings required. Missing legacy notes produce a normal file error, never automatic creation/migration. Backfill must be explicitly scoped and missing-only; app opening/upgrading does not do it.

Assistants read notes only when relevant/requested and tolerate missing/empty files. Requested note edits are ordinary workspace administration (T1767); ideas do not authorize creation/execution. Historical personal `ideas/` is unchanged. Packaged creation/prompts arrive through a later runtime/app update, not source merge alone.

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

The cockpit is a singleton user-driven surface. Its Session tab hosts the live/selected Pi Harness UI; its read-only task/activity tabs include General, Checklist, Trace, Plan, optional Tech Spec, and Diff, plus Friction and Smoke only while the assigned task has friction entries or screenshots, and Git only once the task records at least one repository feature branch (`deriveCockpitTabAvailability`, `taskHasRecordedFeatureBranch`; a known-empty source hides its tab, an unknown one never ejects the viewed tab, and the stored selection is never rewritten). Cockpit visibility is `uiPrefsSlice.cockpitVisible`; harness events must not auto-open, hide, or retarget it. Content is derived from the live Pi RPC session via selectors. See [`state-architecture.md`](state-architecture.md) for A14.

Each Pi tab starts `pi --mode rpc` through Rust `pi_rpc_start_session`. The backend assigns a numeric cockpit session ID for GUI state while the Pi RPC UUID remains the stdin/RPC routing key. There is no embedded terminal support: no PTY commands, xterm surface, terminal-output events, or shell tab list.

Kanban-started Pi RPC sessions store explicit task context in `harnessSlice.piRpcSessionContextByCockpitId[sid]`; Cockpit selectors prefer the current `sessionsSlice.byId[sid].taskPath` assignment, with launch context as fallback. Explicit same-session task switches may replace that launch assignment. File-watcher `.lock` events can activate a task only for the live registered Pi RPC cockpit session and only when they do not conflict with explicit Kanban context.

## Event sources

Frontend session event policy and reconciliation live at
`src/features/session-events/application/`; `events/` adapts Redux, presentation,
transport, profiling and clock. `usePiRpcEvents` is the React subscription shell.
See [session event workflows](session-event-workflows.md) for public APIs and successor routing.

Read [integration event contracts](integration-event-sources.md) for Pi prompt/RPC activity, done/idle, edit locations, lock/artifact/non-noisy file and `.git` watchers. External/harness/native events write domain facts, never UI intent: only user gestures own task/tab/session selection and cockpit visibility. No external event may open/hide/retarget/activate a surface.

## Kanban and Cockpit source routing

Do not maintain an exhaustive per-file Kanban inventory in this guide; it drifts as focused components are extracted. Use these durable routes instead:

- Board and detail UI: `src/features/kanban/ui/`.
- Eligibility public adapter and pure contract: `src/features/kanban/index.ts` and `src/features/kanban/domain/index.ts`.
- Board/scheduler/serialization projections: `src/features/kanban/model/` and `prompts/`.
- Orchestration: `src/features/kanban/application/`, composed by `state/kanbanThunks.ts`; native-driven reconciliation lives in `events/`.
- Parsed task metadata: `src-tauri/crates/pivan-domain/src/task/metadata.rs`; read orchestration in `pivan-application/src/workspace/metadata.rs`. See [backend wiring and contracts](backend-architecture.md#task-metadata-and-workspace-scanning-t0978).
- Workspace helper used by task runs: `pivan-harness kanban-transition`; canonical implementation `tools/pivan-harness/runtime/agent/kanban_transition.py` (source script remains a compatibility wrapper). Local-only smoke evidence uses `pivan-harness smoke-evidence --source-worktree <absolute-Git-root>` with full task path and actual visual analysis; see [CLI helper contract](pivan-harness-cli.md#gui-prompt-helper-commands).

Cockpit feature contracts and evidence live in [Cockpit projections](cockpit-projections.md):
`features/cockpit/application/` owns artifact reads/activation, `domain/` owns pure
projections/parsers, and `state/`, `hooks/`, `ui/` adapt the existing state owners.
Shared activity/edit facts and identity helpers live in `shared/`; cross-feature
receipt/naming/cost wiring remains app composition in `store/thunks/harnessThunks.ts`.

Kanban/Cockpit share the public `features/kanban/ui/KanbanTaskDetailContent.tsx` surface. Inspect [Kanban ownership](kanban-workflows.md) and the checked source inventory before editing; [state architecture](state-architecture.md) retains slice/state rules.

### Task-run duration and legacy compatibility

Task runs have no Pivan-imposed wall-clock deadline. Start and explicit Resume are governed by unfinished work, real interruption/recovery, Stop/Pause and policy gates, not elapsed task duration. Request, process, network, bridge and CI-probe timeouts remain technical safeguards.

Schema-v1 `scheduler.deadline` is optional inert legacy input (including malformed values), never an active metadata field. Normal frontend, native and helper metadata serialization omits it; validation does not mutate files. Historical timeout outcomes, traces and execution evidence remain unchanged and readable, and stopped tasks require explicit Resume rather than automatic restart.

The dispatcher renderer rejects obsolete constraints in the app-owned compiled corpus with a source-correction/rebuild diagnostic. It never aligns or edits workspace prompt copies. Already-delivered session prompts and historical tasks remain unchanged; operators receive new corpus bytes through a subsequent app update.

## Guided Create and questionnaire source routing

Fixed GUI launch/repair/dispatcher/resume prompts are app-owned Markdown in `src-tauri/harness-prompts/`, compiled in the native adapter under pure domain ID policy and served by the compatibility `read_workspace_prompt_template` command. `src/services/promptTemplates.ts` retains compatibility names, but provenance is an app asset identity and `pivan-bundled://` logical URI, never a workspace path. Dev and packaged apps use the same corpus; retained `.agents/prompts` copies cannot override it. Custom Pi prompt discovery and epic-local task guidance are separate and unchanged.

Guided task creation is the **New AI Session → Create task** path. Do not confuse it with `src/features/workspace/ui/CreateEntryModal.tsx`, which owns file/folder creation in the workspace tree.

Use these durable routes before broad searches:

- Launch lifecycle, public APIs and compatibility matrix: [session launch workflows](session-launch-workflows.md).
- Background creator delegation: [T1443 contract](task-create-session.md); `task_start/creation.rs` native lifecycle, domain `task_authority/creation.rs` strict input, `services/taskCreateSession.ts`, launch `state/creatorRequestThunks.ts`, `hooks/useCreatorRequests.ts` and `state/openCreatorSession.ts`.
- Intake UI and per-session model/thinking overrides: `src/features/session-launch/ui/NewPiSessionModeDialog.tsx`.
- Guided category, target, validation, friction-lookback, and session-ID policy: `src/lib/guidedTaskCreation.ts`.
- Epic-local guidance presets: [authoring and diagnostics](epic-task-templates.md); `src/features/session-launch/hooks/useEpicTaskTemplates.ts` owns dialog-local loading, `src/features/session-launch/adapters/epicTaskTemplates.ts` the typed native boundary, `src-tauri/src/epic_task_template_ops.rs` bounded discovery, and `pivan-domain/src/workspace/task_templates.rs` literal parsing.
- GUI-wide clarification guidance is the compiled `src-tauri/harness-prompts/questionnaire-clarification.md`, appended once by native Pi process startup independently of role prompts. Create retains its own task-formation safeguards. Workspace/epic input formatting: `src/features/session-launch/prompts/guidedCreateTaskPrompt.ts` and `src/features/session-launch/prompts/guidedCreateTaskPromptBuilder.ts`. The common executable-chain contract is unconditional in the shared asset; only the execution handoff is opt-in. Declaration/verification details belong to [the guided chain creation recipe](task-successors.md#guided-creation-recipe), not the autostart tail. Packet-authoring ownership (one owner per fact, standing policy cited by route rather than copied) is stated in the shared `src-tauri/harness-prompts/guided-create-task.md` asset rendered by both assembly paths; the on-demand owner is [task-lifecycle → Nonredundant packet authoring](../src-tauri/harness-skills/.agents/skills/rh-task/task-lifecycle.md#nonredundant-packet-authoring).
- Pi RPC session startup, task-specific naming, and first prompt dispatch: `src/features/session-launch/application/`; `src/store/thunks/guidedTaskCreationThunks.ts` retains the Redux adapter.
- Questionnaire protocol parsing, confirmation detection, and answer formatting: `src/features/session-interaction/domain/questionnaire.ts`.
- Inline questionnaire/confirmation rendering and answer submission: `src/features/session-interaction/ui/QuestionnaireToolWidget.tsx`; transcript/backlog/recent collapse behavior is in `src/features/session-interaction/ui/ActivityFeed.tsx`.
- Deterministic stub-created task evidence and fail-closed Cockpit association: `src/lib/guidedTaskCreationAssociation.ts`; session/task inference helpers live nearby under `src/lib/piSessionTask*.ts` and feed the assignment thunks.
- Regression tests usually start in `src/__tests__/guidedTaskCreation*.test.ts`, `src/__tests__/guidedTaskCreationAssociation.test.ts`, `src/__tests__/questionnaire.test.ts`, `src/__tests__/QuestionnaireToolWidget.test.tsx`, `src/__tests__/ActivityFeed.test.tsx`, `src/__tests__/PiHarnessPanelStreamingRegression.test.tsx`, and assignment coverage such as `src/__tests__/harnessThunks.test.ts`.

Ordinary questionnaires automatically show **Additional comments (optional)** below their questions, including legacy `repohub-questionnaire` blocks and native fallback widgets. No payload flag is needed. Submission still requires every answer (and nonblank active Other text); it sends one `Questionnaire answers:` message. Answer lines include a bracketed value only when it differs exactly from the label. Nonblank commentary is outer-trimmed and appended as `\n\nAdditional comments:\n<comment>`, preserving internal line breaks. Blank commentary leaves the message unchanged. Commentary shares the session/instance draft lifetime: retained across tab/session switches, cleared on manual/stale/container collapse or session close, never persisted across app restarts. Confirmation questionnaires retain their separate confirm-or-comment behavior and do not display this additional field.

Questions are single-choice (radios) by default. A question opts into several answers only with an explicit boolean `"multiSelect": true` (strings, other truthy values and prompt wording never enable it; confirmation questionnaires ignore it). Multi-select questions render independent checkboxes with a "Select all that apply" hint, may combine listed choices with Other, still require at least one selection, and require nonblank text while Other is checked; unchecking Other keeps its text in the draft but never sends it. Multi-select drafts live in `QuestionnaireDraft.multiAnswersByQuestionId` beside the scalar `answersByQuestionId` and share its session/instance lifetime. The single `Questionnaire answers:` message lists a multi-select question as a bullet followed by one nested `  - user selected: <label> [<value>]` / `  - user wrote: <text>` line per active answer: listed choices in payload order, then Other. Single-choice lines are unchanged. The shared producer guidance and example are in `src-tauri/harness-prompts/questionnaire-clarification.md`.

Remote CI Repair's deterministic complete packet is owned by
`runtime/agent/remote_ci_repair_tasks.py` / `remote_ci_repair_packet.py` under
`tools/pivan-harness/`, with typed app/native inspection/publication/Start commitment.
`EditorKanban` composes the explicit failed-job gesture with normal Kanban Start;
no ordinary launch hook or forged guided receipt remains. The retained diagnostic
prompt ID is not a launch contract. See [the owning-task contract](monitoring-workflows.md#explicit-remote-ci-repair-t1250).

For task assignment semantics, keep this section as source routing and link to [`integration-event-sources.md#task-assignment-and-activation`](integration-event-sources.md#task-assignment-and-activation) instead of duplicating the event decision matrix.

## State ownership and restart philosophy

Pi RPC and file-watcher facts own live cockpit data. Full native-app restart begins with blank task selection and the editor on Kanban. The narrow [frontend-only recovery path](frontend-reset-recovery.md) can reattach surviving native sessions and recover validated prior navigation/recents after a document replacement. It starts no replacement workers, restores no drafts or physical file tabs, and grants ordinary live events no navigation authority.

Persisted UI preferences are limited to preference-like values such as hidden done tasks, sidebar visibility/width, and default Pi model/thinking preferences. Do not add localStorage keys for active task, epic, session, or tab selection; that recreates stale phantom state after restart.

## Removed runtime paths

The canonical prohibition list is [Unsupported runtime paths](integration-event-sources.md#unsupported-runtime-paths). Read it before integration/runtime changes; the removed paths must not be reintroduced. This anchor remains for existing links.

## Route specialized detail elsewhere

- Redux/state rules, action naming, and A13/A14/A15 — [`state-architecture.md`](state-architecture.md).
- Pi RPC/file watcher/native git event catalog — [`integration-event-sources.md`](integration-event-sources.md).
- Dev bridge and screenshot smoke commands — [`dev-bridge.md`](dev-bridge.md).
- Release-note fragments and release-cut workflow — [`release-notes.md`](release-notes.md).
- Blank windows, HMR storms, cursor jumps, stale process groups, recurring Pi RPC gotchas — [`gotchas.md`](gotchas.md).
