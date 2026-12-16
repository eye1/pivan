# Pivan — Source guide

Read this compact core, then the relevant sections below. Start with ordinary
[contributor setup](development-testing.md#gui-contributor-setup) and the [validation read map](development-testing.md#validation).
Pivan installation, managed tasks and native sessions are optional contribution tools.

## Orientation and authority

Pivan is a local-first macOS operator layer: Tauri 2/Rust, React/TypeScript/Redux.
Kanban holds task state/gates; Sidebar AI Sessions and Cockpit Session host Pi RPC,
not a terminal. See [product](product-overview.md), [components](components-overview.md)
and [responsibility balance](components-overview.md#llmharness-responsibility-balance).

Repository docs own technical intent/invariants; source/tests are implementation
evidence, not authority to waive controls. Investigate disagreements. Contributors
use ordinary tools/feature branches/PRs; optional managed work additionally follows
its workspace AGENTS, advertised skills/plugins, task/epic policy and run contract.
Those policies are not universal contributor prerequisites. No router grants action authority.

## Guardrails before action

Read the owners for the affected action; this router does not restate their contracts:

- **State and external events:** [Quick rules](state-architecture.md#quick-rules-for-state-touching-agents),
  then the state/event routes below. [Native sync](integration-event-sources.md#native-git-sync)
  owns operational Git effects; [unsupported paths](integration-event-sources.md#unsupported-runtime-paths)
  owns the retired runtime boundaries.
- **Validation and delivery:** [Validation](development-testing.md#validation),
  [sequencing](development-testing.md#early-behavior-feedback-and-stable-head-validation),
  [focused recovery](development-testing.md#isolated-focused-checks-and-failure-recovery)
  and [proposing a change](development-testing.md#propose-a-change).
- **Smoke and images:** [Evidence contract](dev-bridge.md#smoke-evidence-contract),
  including its nonvisual route, and the narrow [curated product-image exception](dev-bridge.md#curated-product-images).
- **Release, production or operator-app effects:** the complete release route below
  and the active scope/authority policy. [Launch modes](dev-bridge.md#launch-modes)
  owns dev/production opt-ins; the release runbook owns artifact-only release smoke.
- **Authentication:** [Provider authentication](backend-architecture.md#provider-authentication-t0986).
- **Documentation:** [Documentation skill](../src-tauri/harness-skills/.agents/skills/documentation/SKILL.md)
  owns authoring, document placement and size; the docs-only route below selects delivery reads.

## How to select and read sections

Union matching routes and adjacent affected boundaries, then turn named sections
into bounded tool reads. A guide link without a fragment selects its introduction
and read map, then the affected contracts—not every command/capability in the file.
When no read map exists, select the affected named H2 contracts and their shared
ownership context. Explicit complete-guide/runbook and existing packet obligations
still bind; uncertainty expands the read, never silently drops a constraint:

1. Discover current heading lines, for example with `rg -n '^#{1,6} ' -- "<file>"`.
   Use current content, not stale packet line numbers. Locate and disambiguate
   missing, renamed or repeated headings; never silently omit required material.
2. For each selected heading, start at its heading line and end **before** the next
   same-or-higher-level heading, including children unless explicitly intro-only.
   The last section ends at EOF. Pass both a 1-based `offset` (start line) and a
   positive `limit` (`end - start + 1`) to the read tool. Read disjoint ranges
   separately rather than loading the unrelated sections between them.
3. A fragment is a navigation hint, not a read-tool bound. A `limit` alone starts
   at the file's beginning and can return unrelated content. For example, locate
   release-notes' **Close-time checklist for agents**, then read from that heading
   to the line before its next peer, not the file's first 100 lines. If a bounded
   response truncates, continue from the next unread line within the selected range.
4. Expand uncertain or cross-cutting scope conservatively, preferring additional
   relevant ranges. Whole-file reads remain appropriate for explicit full-file
   prerequisites, this intentionally compact core, or uncertainty that actually
   requires the whole file. Bounded reads never waive binding prereads.

Inspect current implementations/tests, not filenames alone. Existing explicit task
prereads remain binding until their owner deliberately updates them; no historical rewrite.

## Required delivery sections

Before finalizing UI-affecting plans, read [UI design and copy](ui-design-and-copy.md#ui-design-and-copy)
and carry proportionate presentation intent into the existing plan/technical packet.
Use the same guidance and packet intent during UI implementation and review.

For repository changes read [preparation](development-testing.md#prepare-a-checkout),
the [validation core](development-testing.md#validation),
[sequencing](development-testing.md#early-behavior-feedback-and-stable-head-validation),
[adaptive evidence selection](development-testing.md#adaptive-validation-and-parallel-worktrees)
and [proposing a change](development-testing.md#propose-a-change). Compiler admission,
CI internals and focused recovery follow the validation map's action triggers.
Before app smoke read the [Dev bridge common read map](dev-bridge.md), including
the selected launch mode, capture, evidence recipe and summary. App fixtures are runtime
inputs, not a requirement to manage the contribution through Pivan.

Public-docs/operator/repo-operation impact reads [fragment checklist](release-notes.md#close-time-checklist-for-agents)
and [format](../release-notes/README.md). Scaffold/runtime/workspace alignment reads
[scaffold ownership](bundled-harness-skills.md#scaffold-ownership-and-drift).
Failure diagnosis uses [focused checks](development-testing.md#isolated-focused-checks-and-failure-recovery).
CI runner/classifier/isolation/toolchain changes additionally read the complete
[CI infrastructure](ci-infrastructure.md) page, including its
[runtime diagnostics](ci-infrastructure.md#local-runtime-diagnostics), and current hosted jobs.

Release/version/sign/package/publish work reads [version ownership](release-notes.md#app-version-source-of-truth),
fragments and the **complete nested release runbook**:
[Release/version cut](release-notes.md#releaseversion-cut-runbook). Its routine
release-only profile is not an implementation validation exception. Exact source,
production build, pinned Codexa Pivan app signature, unsigned/non-notarized PKG and
artifact verification remain mandatory; approval ownership stays with the active policy.

Retained large outputs, privacy protections and backup retirement: [Workspace artifacts](workspace-artifacts.md).

## Optional managed workflows

For contributions managed by Pivan, task procedure stays in workspace AGENTS and
advertised task/task-state/gh-git; read checklist + applicable tech-spec and
relevant trace delta, then plan for referenced rationale. Built-ins/helpers resolve
at advertised native Pi paths, not legacy workspace copies.
[Bundled skills](bundled-harness-skills.md) owns precedence/plugins/compatibility.

Product contracts are separate, selected when changing or diagnosing their behavior
rather than as universal managed-execution prerequisites: [source worktrees](pivan-harness-cli.md#source-setup-and-worktree-contracts),
[PR publication](pivan-harness-cli.md#task-pr-selection-and-remote-ci-outcomes),
[checked foreground merge](pivan-harness-cli.md#foreground-pr-merge-and-primary-sync),
[foreground CI and retired-handoff compatibility](monitoring-workflows.md#exact-revocable-unattended-merge-t1230),
[starts/chains](task-successors.md), [attributed completion](terminal-evidence.md#attributed-completion-t1229),
and [scheduler retention](task-scratch.md#automatic-terminal-task-retention).
Managed execution reads these policy owners rather than deriving permission from
product contracts:

- [Task's unified run contract](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract):
  publication, foreground CI waiting, checked merge and action-specific gates.
- [Delivery before agent completion](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#delivery-before-agent-completion):
  completion judgment, unfinished-delivery acceptance and legitimate no-PR work.
- [Saved CI setup](pivan-harness-cli.md#saved-repository-ci-setup): catalog interpretation and trusted checks.
- [Adaptive validation](development-testing.md#adaptive-validation-and-parallel-worktrees):
  retained evidence, stronger saved obligations and scoped updates.
- [Adoption boundary](bundled-harness-skills.md): source, packaged and installed guidance,
  including compatibility refusals.

## Behavior routes and code evidence

**Docs-only changes** read the compact core above, the [validation core and action-triggered read map](development-testing.md#validation),
[proposing a change](development-testing.md#propose-a-change) and the
fragment checklist, plus the owning guide for each touched passage. They omit the code
routes below unless a link, anchor or source pointer they touch names code.

Frontend test changes read [Frontend testing](frontend-testing.md) for test-level selection, fixtures and retirement.

Code changes first read codebase [Source map](agent-codebase-guide.md#source-map), [Frontend ownership](agent-codebase-guide.md#frontend-feature-ownership), [Ownership rules](agent-codebase-guide.md#ownership-rules). Pure docs/CI/release omit unrelated frontend reads. Then select below; inspect actual implementations and matching tests, not filenames alone. On every route, a change under `tools/pivan-harness/` also reads [Harness architecture](harness-architecture.md), and one that adds or changes its tests also reads [Harness testing](harness-testing.md).

- **Presentation:** [UI design and copy](ui-design-and-copy.md#ui-design-and-copy) for planning, implementation and rendered review; matching [feature boundary](frontend-feature-boundaries.md) and linked specialist contract if behavior/lifetime changes. Ownership declarations, explicit outside-feature assignments and named permissions:
  `frontend-tooling/frontend-ownership.json` (feature files derive from declared folders, not
  per-file lists); complete inventory/component tests: `src/__tests__/`.
- **State/selectors/thunks/controlled views:** [Quick rules](state-architecture.md#quick-rules-for-state-touching-agents), [A10–A15](state-architecture.md#architecture-rules-a10-a15), matching feature; as applicable [Selectors](state-architecture.md#selectors), [Action naming](state-architecture.md#action-naming-and-cross-slice-reactions), [Testing](state-architecture.md#testing-strategy), [checklist](state-architecture.md#adding-or-changing-state-checklist). Start `src/store/store.ts`, feature state and reducer/selector/thunk tests.
- **Persistence/editor:** [localStorage](state-architecture.md#localstorage-persistence), [Editor rule](state-architecture.md#editor-content-rule), [Editor boundary](state-architecture.md#editor-document-boundary) as applicable. `src/store/slices/uiPrefsSlice.ts`, `src/features/editor/`, `src/__tests__/tabsSlice.rules.test.ts`.
- **Watcher/native sync:** state routes plus [Backpressure](state-architecture.md#side-effects-and-event-backpressure), [Watcher facts](state-architecture.md#file-watcher-facts), [Git](state-architecture.md#git-workflow-boundary)/[Workspace](state-architecture.md#workspace-browsing-boundary); event intro, unsupported paths, [Watcher refresh](integration-event-sources.md#file-watcher-artifact-and-git-metadata-refresh), [Native sync](integration-event-sources.md#native-git-sync), [Sources](integration-event-sources.md#on-demand-sources-browser). `src/app/events/fileWatcher.ts`, `src/features/workspace/domain/fileWatcherRoutes.ts`, `src-tauri/src/file_watcher.rs`, `src-tauri/src/git_ops.rs`, `src/__tests__/fileWatcherListener.flow.test.ts`.
- **Pi/cockpit:** state routes + [Pi facts](state-architecture.md#pi-rpc-event-facts); the [Pi event read map](integration-event-sources.md#pi-rpc-cockpit-events) (core, errors, conformance, fidelity and bounded wake/network continuation, plus affected measurement/wait/bundle contracts), [Assignment](integration-event-sources.md#task-assignment-and-activation), unsupported paths. `src/features/session-events/application/`, `src/services/piRpcEvents.ts`, `src-tauri/src/pi_rpc_ops.rs`, `src/__tests__/sessionEvents.flow.test.ts`, `src/__tests__/usePiRpcEvents.ui.test.tsx`, `src/__tests__/harnessThunks.flow.test.ts`.
- **Guided Create/prompts/receipts/handoff/successor:** [Guided routing](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing), the [publication read map](integration-event-sources.md#explicit-guided-task-publication-receipts) (wire and assignment, plus affected recovery/handoff/successor contracts); [Task chains](task-successors.md) for start/continuation. `src/features/session-launch/model/guidedCreateTaskIntake.ts`, `src/features/session-launch/prompts/`, `src/features/kanban/prompts/`, `src/__tests__/guidedCreateTaskPrompt.repo.test.ts`, `src/__tests__/kanbanScheduler.test.ts`.
- **Task/CLI/lifecycle helpers:** [CLI command map](pivan-harness-cli.md#commands), then the touched command's named contract/read map, plus [source worktrees](pivan-harness-cli.md#source-setup-and-worktree-contracts), [PR publication](pivan-harness-cli.md#task-pr-selection-and-remote-ci-outcomes), [checked merge](pivan-harness-cli.md#foreground-pr-merge-and-primary-sync), [Kanban workflows](kanban-workflows.md), [task chains](task-successors.md), [completion](terminal-evidence.md) and [scratch retention](task-scratch.md) as applicable. `tools/pivan-harness/cli.py`, `tools/pivan-harness/runtime/agent/`, `tools/pivan-harness/tests/agent/test_rh_task_pr_merge.py`, `src/features/kanban/`.
- **Remote CI monitoring:** [Monitoring ownership](monitoring-workflows.md#contracts-and-single-owners) and the [protected-health read map](monitoring-workflows.md#protected-branch-health-t1625), its [disposable fixture](dev-bridge/git-ci-fixtures.md#protected-branch-monitoring-t1625) and state [Monitoring boundary](state-architecture.md#monitoring-boundary). `tools/pivan-harness/runtime/agent/branch_health_latest.py`, `tools/pivan-harness/tests/agent/test_branch_health_latest.py`, `src/features/monitoring/`.
- **CI:** [technical reference](ci-infrastructure.md), [diagnostics](ci-infrastructure.md#local-runtime-diagnostics), focused recovery and current hosted jobs; [Local CI history](local-ci-history.md) only for history changes. `scripts/local-full-ci.sh`, `scripts/ci_path_classifier.py`, `scripts/local_full_ci_applicability.py`, their tests in `scripts/tests/`, `.github/workflows/ci.yaml`.
- **Backend/transport:** [dependency direction](backend-architecture.md#dependency-direction) and the affected capability's named contract in [backend architecture](backend-architecture.md), plus state/event routes when publishing frontend facts. `src-tauri/src/transport.rs`, `src-tauri/crates/`, capability-local tests.
  Rust test changes read [Backend testing](backend-testing.md).
- **Release/build/sign/package/publish:** complete release route above; SETUP if tools unavailable. `scripts/release_full.py`, `scripts/collect_release_note_fragments.py`; fragment `--check` and runbook artifact assertions, no promised dedicated release-helper test.

For memory growth, use the [bounded memory diagnostic export](dev-bridge/diagnostics.md#production-memory-diagnostic-export). For native lifecycle observations and recovery limits, see [Session lifecycle diagnostics](session-lifecycle-diagnostics.md).

Diagnostics are conditional: [Action/perf trace](state-architecture.md#action-log-and-perf-trace), matching [Dev bridge](dev-bridge.md) recipe/[Gotchas](gotchas.md). Install → [SETUP](../SETUP.md); readiness/repair → [installer reference](installer.md). [Removed HTTP names](integration-event-sources.md#removed-http-event-names) are historical migration reference, not runtime prereading.
