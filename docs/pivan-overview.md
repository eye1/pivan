# Pivan — Agent Quickstart

The compact required pre-read for Pivan coding/refactor tasks. Follow the active workspace's `AGENTS.md`, task/epic policy, and run contract; open deeper guides only when relevant.

## What the app is

Pivan is a local-first macOS operator layer for agentic coding, built with Tauri 2, React 19, TypeScript, Vite, Redux Toolkit, and Rust. Kanban carries task state and gates; Sidebar AI Sessions and Cockpit Session host Pi RPC work; the live cockpit exposes task artifacts, activity, and diffs. There is no embedded terminal.

See the [product overview](product-overview.md) for the operator loop and data-trust boundary, or the [component diagram](components-overview.md) for system responsibilities.

## Five-minute task path

1. **Read the execution packet:** active `checklist.md` plus applicable `tech-spec.md`; on resume, include the latest relevant `trace.md` delta. Open `plan.md` and deeper docs on demand for referenced rationale/constraints. Exempt or legacy tasks without a technical specification use `checklist.md`, `plan.md`, and `trace.md`.
2. **For repo changes, follow [the task workflow](agent-task-workflow.md).** Use `pivan-harness task-source-setup <task-path>` before edits, confirm clean branch/base/worktree facts, and keep the primary checkout on `main`. Task-scoped worktrees and PRs are required; never directly push to protected/base branches. Quote injected `PIVAN_TASK_PATH` and `PIVAN_SOURCE_WORKTREE` variables; for multi-repo tasks select explicit indexed `PIVAN_SOURCE_REPO_<N>_*` variables rather than guessing unset defaults.
3. **Preserve ownership.** Scaffold/runtime tasks follow the [source-first/workspace-second flow](agent-task-workflow.md#scaffold-owned-workspace-files). Code ownership and runtime boundaries live in the [codebase guide](agent-codebase-guide.md); state/event work also uses the specialized routes below.
4. **Validate and smoke before publication.** Finish edits, fetch/merge current `origin/main`, then run final affected-domain validation; avoid repeating successful unchanged runs, and use [bounded diagnosed-failure recovery](agent-task-workflow.md#isolated-focused-checks-and-failure-recovery) after failure/interruption. [CI](../.github/workflows/ci.yaml) is the remote guardrail source of truth; the [validation guide](agent-task-workflow.md#validation) owns `ci:local-fast`, `ci:local-full`, docs-only checks, and exact applicability. Final smoke is mandatory: visual changes need an inspected screenshot plus durable PR assets; docs-only/non-visual changes need `Screenshot: not applicable` with a reason and stronger textual evidence. See the [smoke contract](dev-bridge.md#smoke-evidence-contract).
5. **Deliver and record evidence.** Decide [release-note impact](release-notes.md#close-time-checklist-for-agents); public docs and operator-facing changes require a task-prefixed fragment. Follow [single-publish handoff](agent-task-workflow.md#single-publish-pr-handoff): post-sync validation → final smoke/assets → final commit → push → task-linked PR. Use `pivan-harness task-pr --repo <source-worktree> --task <task-path>` and record actual checks, merge state, and cleanup in task state.

## Gates that remain visible

Local validation and required smoke are the default task-flow gate. Task-linked hosted CI is asynchronous unless structured task/epic policy opts into hosted gating; register feature/base evidence through the normal helpers and do not poll solely to wait. An ordinary checked merge may proceed only under the active run contract and safe-auto-merge policy. A refusal solely for pending required checks routes to runner-owned merge pending, not a bypass or a Done claim.

Known failed checks/guardrails, open/unmerged PRs, review/conflict/protection refusals, unsafe source state, missing execution credentials, ambiguous scope, and selected human gates remain stops. Close only with evidence and lifecycle authorization; [PR/close readiness](agent-task-workflow.md#pr-and-close-readiness) owns details. Manual deployment, release, production mutation, or operator-app install/restart requires explicit scope/authority.

For **routine version/notes-only releases**, follow the [release runbook](release-notes.md#releaseversion-cut-runbook), not implementation CI/app-smoke steps: exact-source provenance, pinned **Codexa Pivan** app signing, unsigned/non-notarized PKG, production build and artifact-only verification remain mandatory. No local CI-suite prerequisite and **no app launch/quit/restart/install or installer opening**. Normal protection, failure, publication, and human gates still apply.

## Code and runtime orientation

- `src/App.tsx` composes the shell; `surfaces/` owns top-level UI; `components/` owns focused pieces; `hooks/` owns React lifecycle glue.
- `lib/`, `harness/`, and `parsers/` own pure logic; `services/` owns typed Tauri calls; `store/` owns Redux state, selectors, thunks, and listeners. Rust `*_ops.rs` owns command domains; `lib.rs` stays thin.
- Pi RPC, file watcher, and native git events write **domain/session facts**, never UI intent. User gestures own selection, tabs, and live cockpit visibility; see [state rules](state-architecture.md) and [event contracts](integration-event-sources.md).
- Readiness must distinguish model availability from provider authentication: use non-refreshing auth checks for an unambiguous target, never credential output or catalog size as auth proof. GUI `/login` and `/logout` are Pi-owned; keep API keys masked and do not treat logout as permission to delete environment/provider configuration.
- Do not reintroduce PTY/xterm, HTTP harness event ingestion, or other [removed runtime paths](integration-event-sources.md#unsupported-runtime-paths). The [codebase guide](agent-codebase-guide.md) owns detailed boundaries; [SETUP](../SETUP.md) owns tool requirements and repair.

## Read-on-demand map

| Touching or verifying                                               | Read                                                                                                   |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Code location, ownership, workspace model, Pi session shell         | [Codebase guide](agent-codebase-guide.md)                                                              |
| Guided Create, questionnaires, prompt templates, task association   | [Guided Create source routing](agent-codebase-guide.md#guided-create-and-questionnaire-source-routing) |
| Worktrees, validation, dev launch, PRs, release notes, cleanup      | [Task workflow](agent-task-workflow.md)                                                                |
| Redux, selectors, A13/A14/A15, watcher backpressure, perf trace     | [State architecture](state-architecture.md)                                                            |
| Pi RPC events, watcher routes, native git sync, unsupported paths   | [Integration event sources](integration-event-sources.md)                                              |
| Retained local Check errors, JSONL schema, recovery                 | [Local CI history](local-ci-history.md)                                                                |
| Bridge control, screenshot evidence, performance/memory diagnostics | [Dev bridge](dev-bridge.md)                                                                            |
| Blank windows, HMR storms, cursor jumps, stale ports/processes      | [Gotchas](gotchas.md)                                                                                  |
| Release-note fragments and release cuts                             | [Release-note workflow](release-notes.md)                                                              |
| Tool readiness, install/repair, operator authentication setup       | [SETUP](../SETUP.md)                                                                                   |
