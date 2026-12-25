# Pivan — Source guide

Read this router, then the matching sections. Start with [contributor setup](contributor-setup.md#gui-contributor-setup) and [validation](development-testing.md#validation). Installing Pivan and using managed tasks or native sessions are optional for contributors.

## Orientation and authority

[Pivan's product overview](product-overview.md) explains the task flow. [Components](components-overview.md) maps the desktop, Pi runtime and CLI; its [responsibility balance](components-overview.md#llmharness-responsibility-balance) explains who owns each action.

Repository docs own technical intent; source/tests are evidence, not permission to waive controls. Investigate disagreement. Ordinary contributions use feature branches and PRs. Managed work additionally follows the active workspace, skills/plugins, task/epic policy and run contract. This router grants no authority.

## Guardrails before action

- **State and events:** [Quick rules](state-architecture.md#quick-rules-for-state-touching-agents), then the relevant route below. [Native sync](watcher-native-sync.md#native-git-sync) owns Git effects; [unsupported runtime paths](integration-event-sources.md#unsupported-runtime-paths) owns retired paths.
- **Quality checks:** [Quality guardrails](quality-guardrails.md) lists every automatic check.
- **Validation, recovery, delivery:** [Validation](development-testing.md#validation), [focused recovery](development-testing.md#isolated-focused-checks-and-failure-recovery) and [proposing a change](development-testing.md#propose-a-change).
- **Smoke and images:** [Evidence rules](dev-bridge/screenshots.md#smoke-evidence-contract) and [curated images](dev-bridge/screenshots.md#curated-product-images).
- **Release or operator-app effects:** use the release route below and active authority policy. [Launch modes](dev-bridge.md#launch-modes) owns dev/production opt-ins.
- **Authentication:** [Provider authentication](backend-runtime-capabilities.md#provider-authentication).
- **Documentation:** [Documentation skill](../src-tauri/harness-skills/.agents/skills/documentation/SKILL.md) owns placement, authoring and size; see the docs-only route below.

## How to select and read sections

Combine all matching routes and adjacent affected boundaries. An unfragmented guide link selects its intro/read map, then the named affected contracts, not every command. With no read map use the relevant H2s and shared ownership context. Explicit whole-guide/runbook and packet obligations remain binding. If unsure, read further.

1. Locate current headings with `rg -n '^#{1,6} ' -- "<file>"`. Disambiguate missing, renamed or repeated headings instead of silently omitting a requirement.
2. Read from the named heading through the line before the next heading at its level or above, including children unless intro-only. Use both 1-based `offset` and positive `limit` (`end - start + 1`); the last section ends at EOF. Read disjoint ranges separately and continue truncated responses within the chosen range.
3. A fragment does not bound the tool read. For example, locate **Close-time checklist for agents** in release notes and read that section, not the first 100 lines. A `limit` alone starts at the beginning.

Inspect actual code and tests, not only the listed entrypoint names.

## Required delivery sections

- **All repo changes:** [Prepare checkout](contributor-setup.md#prepare-a-checkout), [validation](development-testing.md#validation), [sequencing](development-testing.md#early-behavior-feedback-and-stable-head-validation), [impact/adaptive evidence](development-testing.md#adaptive-validation-and-parallel-worktrees) and [PR guidance](development-testing.md#propose-a-change). The validation read map selects compiler admission and focused failure recovery when needed.
- **UI:** [UI design and copy](ui-design-and-copy.md#ui-design-and-copy) before finalizing a plan, then for implementation and review; record proportionate presentation intent in the packet.
- **App smoke:** [Dev bridge read map](dev-bridge.md) for launch/capture, inspectable evidence, risk-selected recipe and summary. Fixtures are runtime inputs, not managed-workflow requirements.
- **Public docs, operator or repo-operation impact:** [fragment checklist](release-notes.md#close-time-checklist-for-agents) and [format](../release-notes/README.md).
- **Scaffold/runtime/workspace alignment:** [Scaffold ownership](bundled-harness-skills.md#scaffold-ownership-and-drift).
- **CI runner/classifier/isolation/toolchain:** complete [CI infrastructure](ci-infrastructure.md), including [runtime diagnostics](ci-infrastructure.md#local-runtime-diagnostics), plus current hosted jobs.
- **Release/version/sign/package/publish:** [version ownership](release-notes.md#app-version-source-of-truth), fragments and the **complete nested [release runbook](release-notes.md#releaseversion-cut-runbook)**. Its release-only profile is not an implementation exception. Verify exact source, production build, pinned Codexa app signature and the unsigned/non-notarized PKG. Smoke the shipped artifact; the active policy owns approvals.
- **Retained outputs and privacy:** [Workspace artifacts](workspace-artifacts.md), including backup retirement.

## Optional managed workflows

Use workspace AGENTS and advertised `task`, `task-state` and `gh-git`. Read checklist, applicable spec and latest trace delta; use plan for referenced rationale. Built-ins resolve to advertised native paths, not legacy copies. [Bundled skills](bundled-harness-skills.md) owns precedence, plugin and adoption rules. [Unified run contract](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract) owns saved setup, foreground checks/merge and stops; [delivery before completion](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#delivery-before-agent-completion) owns closure and unfinished-delivery acceptance. [Saved CI setup](cli/source.md#saved-repository-ci-setup) owns trusted check definitions.

Read product contracts when changing or diagnosing them: [source worktrees](cli/source.md#source-setup-and-worktree-contracts), [PR publication](cli/source.md#task-pr-selection-and-remote-ci-outcomes), [checked merge](cli/source.md#foreground-pr-merge-and-primary-sync), [foreground CI and retired handoffs](monitoring-workflows.md#exact-revocable-unattended-merge), [chains](task-successors.md), [completion](terminal-evidence.md#attributed-completion) and [retention](task-scratch.md#automatic-terminal-task-retention). Product paths do not grant run authority.

## Behavior routes and code evidence

**Docs only:** read the core and mandatory delivery routes above, plus the owner of each changed passage. Use a code route only if a touched link, anchor or source pointer needs it. Frontend test changes use [Frontend testing](frontend-testing.md) for placement, fixtures and retirement.

For code, begin with [Source map](agent-codebase-guide.md#source-map), [Frontend ownership](agent-codebase-guide.md#frontend-feature-ownership) and [Ownership rules](agent-codebase-guide.md#ownership-rules); omit unrelated frontend reads for pure docs/CI/release. Changes under `tools/pivan-harness/` also read [Harness architecture](harness-architecture.md), and test changes there also read [Harness testing](harness-testing.md).

- **Presentation:** [UI design and copy](ui-design-and-copy.md#ui-design-and-copy), matching [feature boundary](frontend-feature-boundaries.md) and any affected specialist lifetime/behavior contract. Exact ownership and named permissions: `frontend-tooling/frontend-ownership.json`; tests: `src/__tests__/`.
- **State/selectors/thunks/views:** [Quick rules](state-architecture.md#quick-rules-for-state-touching-agents), [A10–A15](state-architecture.md#architecture-rules-a10-a15), affected feature and, as needed, [selectors](state-architecture.md#selectors), [actions](state-architecture.md#action-naming-and-cross-slice-reactions), [tests](state-architecture.md#testing-strategy) and [checklist](state-architecture.md#adding-or-changing-state-checklist). Start at `src/store/store.ts`, feature state and reducer/selector/thunk tests.
- **Persistence/editor:** [localStorage](state-architecture.md#localstorage-persistence), [Editor rule](state-architecture.md#editor-content-rule) and [Editor boundary](state-architecture.md#editor-document-boundary). `src/store/slices/uiPrefsSlice.ts`, `src/features/editor/`, `src/__tests__/tabsSlice.rules.test.ts`.
- **Watcher/native sync:** state [backpressure](state-architecture.md#side-effects-and-event-backpressure), [watcher facts](state-architecture.md#file-watcher-facts), [Git](state-architecture.md#git-workflow-boundary)/[Workspace](state-architecture.md#workspace-browsing-boundary); event intro and unsupported paths; [watcher refresh](watcher-native-sync.md#file-watcher-artifact-and-git-metadata-refresh), [native sync](watcher-native-sync.md#native-git-sync), [Sources](watcher-native-sync.md#on-demand-sources-browser). `src/app/events/fileWatcher.ts`, `src/features/workspace/domain/fileWatcherRoutes.ts`, `src-tauri/src/file_watcher.rs`, `src-tauri/src/git_ops.rs`, `src/__tests__/fileWatcherListener.flow.test.ts`.
- **Pi/Cockpit:** state [Pi facts](state-architecture.md#pi-rpc-event-facts), [Pi event read map](integration-event-sources.md#pi-rpc-cockpit-events) (core, errors, conformance, fidelity, bounded wake/network and affected measurement/wait/bundle), [assignment](guided-publication-events.md#task-assignment-and-activation) and unsupported paths. `src/features/session-events/application/`, `src/services/piRpcEvents.ts`, `src-tauri/src/pi_rpc_ops.rs`, `src/__tests__/sessionEvents.flow.test.ts`, `src/__tests__/usePiRpcEvents.ui.test.tsx`, `src/__tests__/harnessThunks.flow.test.ts`.
- **Guided Create/prompts/receipts/handoff/successor:** [Guided routing](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing), [publication read map](guided-publication-events.md#explicit-guided-task-publication-receipts) (wire, assignment, affected recovery/handoff/successor), [task chains](task-successors.md). `src/features/session-launch/model/guidedCreateTaskIntake.ts`, `src/features/session-launch/prompts/`, `src/features/kanban/prompts/`, `src/__tests__/guidedCreateTaskPrompt.repo.test.ts`, `src/__tests__/kanbanScheduler.test.ts`.
- **Task CLI/lifecycle:** [CLI index](pivan-harness-cli.md#commands) and the affected managed product contract above, plus [Kanban](kanban-workflows.md) where applicable. Enroll new dispatched commands in the index and [runtime manifest](cli/runtime.md#operational-file-manifest). `tools/pivan-harness/cli.py`, `tools/pivan-harness/runtime/agent/`, `tools/pivan-harness/tests/agent/test_rh_task_pr_merge.py`, `src/features/kanban/`.
- **Remote CI monitoring:** [Monitoring ownership](monitoring-workflows.md#contracts-and-single-owners), [protected health read map](monitoring-workflows.md#protected-branch-health), [disposable fixture](dev-bridge/git-ci-fixtures.md#protected-branch-monitoring), [state boundary](state-architecture.md#monitoring-boundary). `tools/pivan-harness/runtime/agent/branch_health_latest.py`, `tools/pivan-harness/tests/agent/test_branch_health_latest.py`, `src/features/monitoring/`.
- **CI:** [technical reference](ci-infrastructure.md), [diagnostics](ci-infrastructure.md#local-runtime-diagnostics), focused recovery and hosted jobs; [local history](local-ci-history.md) only for history changes. `scripts/local-full-ci.sh`, `scripts/ci_path_classifier.py`, `scripts/local_full_ci_applicability.py`, `scripts/tests/`, `.github/workflows/ci.yaml`.
- **Backend/transport:** [Dependency direction and workspace/Git capabilities](backend-architecture.md#dependency-direction), [native runtime capability contracts](backend-runtime-capabilities.md), [WebView origin identity](webview-origin.md) and relevant state/event routes. `src-tauri/src/transport.rs`, `src-tauri/crates/` and owner-local tests; Rust testing changes use [Backend testing](backend-testing.md).
- **Release/build/sign/package/publish:** full route above; [SETUP](../SETUP.md) for tools. `scripts/release_full.py`, `scripts/collect_release_note_fragments.py`, fragment `--check` and runbook artifact assertions; no general dedicated release-helper test.

Diagnostics as needed: [memory export](dev-bridge/diagnostics.md#production-memory-diagnostic-export), [session lifecycle](session-lifecycle-diagnostics.md), [action/perf trace](state-architecture.md#action-log-and-perf-trace), relevant [Dev bridge](dev-bridge.md)/[Gotchas](gotchas.md). Install → [SETUP](../SETUP.md); readiness/repair → [Installer](installer.md). Retired HTTP events are under [unsupported runtime paths](integration-event-sources.md#unsupported-runtime-paths), not runtime prereading.
