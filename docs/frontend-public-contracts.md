# Frontend public contracts (T1019)

The checked [ownership inventory](../tooling/frontend-ownership.json) admits named
modules, not whole directories. Public means a **foreign production consumer needs
access**, not that every exported symbol is an ideal independent API. Owning-feature
imports and direct tests do not require public permission. The inventory suite now
rejects unused public modules and unused feature dependency admissions; real ESLint
fixtures reject retired paths through values, types, re-exports, import types, lazy
imports and normalized extension/index spellings. Runtime cycles, inward purity,
complete file ownership and typed test discovery remain separately checked.

## Measured contraction

Baseline: merged T1018 `03527807`. All 12 protected baseline suites passed 488 tests.
The same connected App/provider/Redux and Kanban workflow/adapter stories remain real;
no new internal collaborator double, state owner or framework was introduced.

- Public module permissions: **131 → 111**. Twenty modules had no foreign production
  consumer (even where internal callers or unit tests remain); their permission was
  removed, not their implementation. Session-launch drops seven permissions and
  Cockpit six; the other seven are unused Kanban, event, editor, onboarding and
  preference permissions. This does not imply twenty removed runtime imports.
- `app/EditorKanban.tsx → kanban/model/kanbanScheduler.ts` (types) is replaced by
  `→ kanban/domain/startIntent.ts`: three actual type definitions, no re-export
  facade. Internal UI/application/model/test consumers use those same definitions.
  Scheduler reconciliation, metadata generation, run IDs and formatting are no
  longer admitted to app consumers merely to describe a Start gesture.
- `lib/promptTemplateCompatibility.ts → kanban/model/kanbanScheduler.ts` (runtime)
  is removed. Its duplicate builder alias was the same function already retained
  through `model/kanbanPromptTemplate.ts`; only that direct compatibility edge stays.
  The scheduler builder re-export is gone and its focused test imports the real
  template owner. Prompt bytes and compatibility assertions do not change.
- Feature dependency permissions `preferences → session-launch` and
  `session-events → editor` are removed because the resolved graph has no such edge.
  All other declared feature edges are now checked against actual production use.
- Added surface: one pure type-only module containing the existing Start gates,
  model/thinking overrides and GUI navigation options. No runtime wrapper, barrel,
  provider, DTO translation or state is added. Existing providers, naming/preference
  adapters, commands, selectors and direct feature views are retained when justified.

## Change-impact probes and costs

| Probe                                                     | Before this task                                                                                                                                     | After / remaining cost                                                                                                                                                                                                                |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Internal scheduler reconciliation or serialization change | Mixed scheduler is public; EditorKanban reads its re-export trail for three Start types and compatibility imports it for an already imported builder | Scheduler can change privately. Start consumers inspect only `startIntent.ts`; real Start-intent changes still update UI/application/caller types atomically. One extra small type module is the explicit cost, with no runtime load. |
| Internal launch/provider or Cockpit projection change     | Public inventory unnecessarily admits launch lifetimes/presentation/guided thunk and Cockpit projection/selector internals                           | Those permissions are rejected; internal edits still need owning-feature tests. Existing context/provider, preference and naming contracts remain broad but genuinely consumed; they are not replaced with cosmetic wrappers.         |
| T1017 response-envelope field                             | Already isolated to `adapters/sessionOperations.ts` and its real RPC compatibility test                                                              | Unchanged: application policy uses semantic model/name values. Global protocol changes still affect platform/other consumers. Real connected Redux and disposable smoke remain necessary.                                             |
| T1018 diff presentation                                   | Already isolated to Git/editor views and focused renderer contracts                                                                                  | Unchanged: no new feature edge or wrapper; shell input/selection changes still need shell inspection.                                                                                                                                 |
| T1018 toolbar/artifact navigation                         | `app/EditorKanban.tsx` plus lifetime hook; Start types still reached through scheduler                                                               | Same owners and three callbacks; only Start contract knowledge narrows. Diff internals remain irrelevant. Full App/provider/native-boundary fixture setup is unchanged.                                                               |

## Reassessment

Ownership migration and inward import enforcement are complete within the checked
browser inventory, not a proof of whole-program purity. Application/domain policy
has useful framework-independent seams; UI/state remain deliberately React/Redux.
Kanban RPC envelope isolation survives. Public cohesion improves through actual
permission removal and a narrower Start contract, not through reduced path counts
or a promised maturity percentage. Static module admission is not symbol-level access
control: retained slices, selectors, shell context and legacy prompt compatibility
remain broad. Root inferred state types can be cyclic while the runtime graph is
acyclic. Native durability/admission, provider execution and timing are not proven by
frontend doubles. No performance, framework-independence or numerical maturity score
is claimed. Rollback is a source revert/compatible forward fix; no persisted migration.

## Retained module consumers and rationale

Snapshot below uses actual TypeScript-resolved foreign production imports, including
erased type edges. Paths are relative to `src/`; consumer classes name checked owners.
App includes shell/store/lifecycle and dev tooling composition. Compatibility means
the explicit legacy prompt-preservation aggregation, not a feature policy caller.
A module may serve both UI and type consumers. Exact caller files remain discoverable
through imports and the checked owner inventory; tests alone never justify admission.

| Public module                                                      | Foreign consumer classes                             | Why retained                                                   |
| ------------------------------------------------------------------ | ---------------------------------------------------- | -------------------------------------------------------------- |
| `features/kanban/domain/startIntent.ts`                            | app                                                  | Three shared Start-intent types, no scheduler implementation   |
| `features/kanban/events/taskReadyThunks.ts`                        | session-events                                       | Fact-only reconciliation/lifetime composition                  |
| `features/kanban/events/useTaskSuccessors.ts`                      | app                                                  | Fact-only reconciliation/lifetime composition                  |
| `features/kanban/model/kanbanBoard.ts`                             | cockpit                                              | Reused pure/view projection contract                           |
| `features/kanban/model/kanbanPromptTemplate.ts`                    | app                                                  | Explicit prompt compatibility preservation                     |
| `features/kanban/prompts/kanbanDispatcherPrompt.ts`                | app                                                  | Explicit prompt compatibility preservation                     |
| `features/kanban/prompts/kanbanHandoffPrompts.ts`                  | app                                                  | Explicit prompt compatibility preservation                     |
| `features/kanban/state/kanbanCostThunks.ts`                        | app, session-events                                  | Existing single-owner state, projection or command composition |
| `features/kanban/state/kanbanThunks.ts`                            | app, cockpit, session-events                         | Existing single-owner state, projection or command composition |
| `features/kanban/ui/KanbanBoardPane.tsx`                           | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/kanban/ui/KanbanTaskDetailContent.tsx`                   | cockpit                                              | Direct UI/provider composition, no pass-through wrapper        |
| `features/kanban/ui/KanbanVelocityDialog.tsx`                      | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-events/index.ts`                                 | app                                                  | Named feature command/outer composition API                    |
| `components/ManualPiSessionDialog.tsx`                             | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-launch/adapters/defaultModel.ts`                 | kanban                                               | Existing preference/naming capability adapter                  |
| `features/session-launch/adapters/defaultThinking.ts`              | kanban                                               | Existing preference/naming capability adapter                  |
| `features/session-launch/adapters/sessionNaming.ts`                | app                                                  | Existing preference/naming capability adapter                  |
| `features/session-launch/domain/shellModel.ts`                     | kanban                                               | Reused pure/view projection contract                           |
| `features/session-launch/hooks/useEditorPiSessionLaunchActions.ts` | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/session-launch/hooks/usePiSessionShell.ts`               | app, cockpit, kanban                                 | Named React lifecycle/gesture/context contract                 |
| `features/session-launch/hooks/useCreatorRequests.ts`              | app                                                  | Fact-only background creator reconciliation lifetime (T1443)   |
| `features/session-launch/state/openCreatorSession.ts`              | app                                                  | Exact notification Open gesture; stale targets never navigate  |
| `features/session-launch/prompts/epicAssistantPrompt.ts`           | app                                                  | Explicit prompt compatibility preservation                     |
| `features/session-launch/prompts/guidedCreateTaskPrompt.ts`        | app                                                  | Explicit prompt compatibility preservation                     |
| `features/session-launch/prompts/guidedCreateTaskPromptBuilder.ts` | app                                                  | Explicit prompt compatibility preservation                     |
| `features/session-launch/prompts/harnessSyncRepairPrompt.ts`       | app                                                  | Explicit prompt compatibility preservation                     |
| `features/session-launch/ui/NewPiSessionModeDialog.tsx`            | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `surfaces/PiSessionPanel.tsx`                                      | app, cockpit                                         | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/domain/piMarkdown.ts`                | cockpit                                              | Reused pure/view projection contract                           |
| `features/session-interaction/domain/questionnaire.ts`             | session-launch                                       | Reused pure/view projection contract                           |
| `features/session-interaction/state/piRpcSelectors.ts`             | cockpit, kanban, session-launch                      | Existing single-owner state, projection or command composition |
| `features/session-interaction/state/piRpcSlice.ts`                 | app, cockpit, kanban, session-events, session-launch | Existing single-owner state, projection or command composition |
| `features/session-interaction/ui/PiActivityEntry.tsx`              | cockpit                                              | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/ui/PiAuthDialog.tsx`                 | onboarding                                           | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/ui/PiHarnessPanel.tsx`               | session-launch                                       | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/ui/PiModelPickerModal.tsx`           | preferences                                          | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/ui/PiSessionOverridesFieldset.tsx`   | kanban, session-launch                               | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/ui/SessionIndicatorSet.tsx`          | cockpit                                              | Direct UI/provider composition, no pass-through wrapper        |
| `features/session-interaction/ui/ThinkingLevelPickerModal.tsx`     | preferences                                          | Direct UI/provider composition, no pass-through wrapper        |
| `store/thunks/toolBoundaryGuardThunks.ts`                          | app, preferences                                     | Existing single-owner state, projection or command composition |
| `features/cockpit/application/artifactReads.ts`                    | app                                                  | App binds explicit workflow capabilities/lifetime              |
| `features/cockpit/application/taskActivation.ts`                   | app                                                  | App binds explicit workflow capabilities/lifetime              |
| `features/cockpit/hooks/useCockpitOptimizationToolbarAction.ts`    | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/cockpit/ui/TaskCockpitPane.tsx`                          | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/application/watcherQueue.ts`                   | app                                                  | App binds explicit workflow capabilities/lifetime              |
| `features/workspace/domain/fileWatcherRoutes.ts`                   | app                                                  | Reused pure/view projection contract                           |
| `features/workspace/hooks/useFileContextMenu.ts`                   | git                                                  | Named React lifecycle/gesture/context contract                 |
| `features/workspace/hooks/useFileSearch.ts`                        | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/workspace/hooks/useFileSearchAutoFocus.ts`               | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/workspace/hooks/useWorkspaceAutoRefresh.ts`              | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/workspace/index.ts`                                      | app, cockpit, git, kanban                            | Named feature command/outer composition API                    |
| `features/workspace/model/project-tree.ts`                         | app, cockpit                                         | Reused pure/view projection contract                           |
| `features/workspace/model/sidebarTaskGroups.ts`                    | app                                                  | Reused pure/view projection contract                           |
| `features/workspace/state/modalSlice.ts`                           | app                                                  | Existing single-owner state, projection or command composition |
| `features/workspace/state/selectionSelectors.ts`                   | app                                                  | Existing single-owner state, projection or command composition |
| `features/workspace/state/selectionSlice.ts`                       | app                                                  | Existing single-owner state, projection or command composition |
| `features/workspace/state/selectionThunks.ts`                      | app                                                  | Existing single-owner state, projection or command composition |
| `features/workspace/state/sourceBrowserSlice.ts`                   | app                                                  | Existing single-owner state, projection or command composition |
| `features/workspace/state/workspaceSlice.ts`                       | app, git                                             | Existing single-owner state, projection or command composition |
| `features/workspace/ui/CreateEntryModal.tsx`                       | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/ui/DeleteEntryModal.tsx`                       | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/ui/EpicTaskGroup.tsx`                          | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/ui/FileContextMenu.tsx`                        | git                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/ui/FileSearchResults.tsx`                      | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/ui/ProjectTreePanel.tsx`                       | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/workspace/ui/SourcesTreePanel.tsx`                       | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/editor/commands.ts`                                      | app, cockpit, session-interaction, workspace         | Named feature command/outer composition API                    |
| `features/editor/domain/markdownLinks.ts`                          | cockpit, session-interaction                         | Reused pure/view projection contract                           |
| `features/editor/domain/tabView.ts`                                | app                                                  | Reused pure/view projection contract                           |
| `features/editor/saveEcho.ts`                                      | app                                                  | Named feature command/outer composition API                    |
| `features/editor/state/recentsSlice.ts`                            | app                                                  | Existing single-owner state, projection or command composition |
| `features/editor/state/tabsSelectors.ts`                           | app, cockpit, git, preferences                       | Existing single-owner state, projection or command composition |
| `features/editor/state/tabsSlice.ts`                               | app, cockpit, kanban, session-launch                 | Existing single-owner state, projection or command composition |
| `features/editor/ui/RecentsPickerModal.tsx`                        | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/editor/ui/TabEditorPane.tsx`                             | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/editor/ui/AgentDiffViewer.tsx`                           | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/git/commands.ts`                                         | app, cockpit, session-events                         | Named feature command/outer composition API                    |
| `features/git/domain/gitInventory.ts`                              | kanban                                               | Reused pure/view projection contract                           |
| `features/git/domain/gitSync.ts`                                   | app                                                  | Reused pure/view projection contract                           |
| `features/git/domain/taskGitState.ts`                              | cockpit                                              | Reused pure/view projection contract                           |
| `features/git/hooks/useDiffPathSync.ts`                            | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/git/hooks/useGitAutoLoad.ts`                             | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/git/hooks/useTaskGitInventory.ts`                        | kanban                                               | Named React lifecycle/gesture/context contract                 |
| `features/git/nativeSync.ts`                                       | app, session-events                                  | Named feature command/outer composition API                    |
| `features/git/state/gitSelectors.ts`                               | app, cockpit, preferences                            | Existing single-owner state, projection or command composition |
| `features/git/state/gitSlice.ts`                                   | app, cockpit, session-events                         | Existing single-owner state, projection or command composition |
| `features/git/state/harnessGitCleanupScheduler.ts`                 | app                                                  | Existing single-owner state, projection or command composition |
| `features/git/state/harnessGitRefreshScheduler.ts`                 | app                                                  | Existing single-owner state, projection or command composition |
| `features/git/ui/DiffRepoGroup.tsx`                                | app, cockpit                                         | Direct UI/provider composition, no pass-through wrapper        |
| `features/git/ui/GitImagePreview.tsx`                              | cockpit                                              | Direct UI/provider composition, no pass-through wrapper        |
| `features/git/ui/GitDiffViewer.tsx`                                | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/onboarding/diagnostics.ts`                               | preferences                                          | Named feature command/outer composition API                    |
| `features/onboarding/domain/workspaceSelectionDiagnostics.ts`      | preferences                                          | Reused pure/view projection contract                           |
| `features/onboarding/hooks/useStartupGateState.ts`                 | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/onboarding/ui/WorkspaceSetupWizard.tsx`                  | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/monitoring/domain/networkAvailability.ts`                | git, session-events                                  | Reused pure/view projection contract                           |
| `features/monitoring/hooks/useCiFailureMonitor.ts`                 | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/monitoring/hooks/useNetworkAvailabilityRecovery.ts`      | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/monitoring/hooks/useRemoteCiMonitor.ts`                  | app                                                  | Named React lifecycle/gesture/context contract                 |
| `features/monitoring/prompts/localHarnessCheckRepairPrompt.ts`     | app, session-launch                                  | Repair/launch prompt composition                               |
| `features/monitoring/prompts/remoteCiRepairPrompt.ts`              | app                                                  | Retained diagnostic compatibility; no ordinary repair launch   |
| `features/monitoring/state/ciMonitorSelectors.ts`                  | app, cockpit                                         | Existing single-owner state, projection or command composition |
| `features/monitoring/state/ciMonitorSlice.ts`                      | app                                                  | Existing single-owner state, projection or command composition |
| `features/monitoring/state/networkAvailabilitySlice.ts`            | app, git, session-events                             | Existing single-owner state, projection or command composition |
| `features/monitoring/state/remoteCiMonitorSelectors.ts`            | app                                                  | Existing single-owner state, projection or command composition |
| `features/monitoring/state/remoteCiMonitorSlice.ts`                | app                                                  | Existing single-owner state, projection or command composition |
| `features/monitoring/ui/NetworkAvailabilityIndicator.tsx`          | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/monitoring/ui/RemoteCiIndicator.tsx`                     | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/monitoring/ui/WorkspaceCiIndicator.tsx`                  | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/preferences/ui/AboutDialog.tsx`                          | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/preferences/ui/AppSettingsModal.tsx`                     | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/preferences/ui/HarnessDivergenceIndicator.tsx`           | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
| `features/preferences/ui/MemoryIndicator.tsx`                      | app                                                  | Direct UI/provider composition, no pass-through wrapper        |
