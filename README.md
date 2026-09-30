# Pivan

**Kanban + Cockpit for Agentic Coding** — the local-first macOS **operator layer**, not an IDE, terminal or Jira. Guide task intake, select autonomy/human gates, watch agents and review code movement.

## What Pivan is

**Create Task → Set Gates → Agent Session → Cockpit → Review/Done.**

- Cards carry task context, workflow/run policy and evidence; delegate end-to-end or select HITL boundaries.
- Cockpit shows reasoning, tools, edits, checks, files and diffs; task worktrees isolate parallel branches.
- Versioned files hold git-synced state: no database, cloud storage or telemetry. Providers/Git hosts are external; see the [data-trust overview](docs/product-overview.md).

Built with Tauri 2, React 19, TypeScript, Redux Toolkit, Vite, and Rust. Agent sessions use Pi RPC, not an embedded terminal. See the [component diagram](docs/components-overview.md) for system responsibilities and boundaries.

## Install and connect a workspace

Most operators **do not need this source repo**. Follow [normal operator setup](SETUP.md#normal-operator-setup): download the unified PKG from [GitHub Releases](https://github.com/eye1/pivan/releases/latest), verify its published SHA-256 before opening it, then select or clone a compatible workspace in startup setup. Follow the release's signing/notarization caveat; credentials, provider authentication, and model selection remain operator-owned.

The installer places the app at `/Applications/Pivan.app`, the versioned harness runtime under `/Library/Pivan/harness`, and its launcher at `/usr/local/bin/pivan-harness`. GUI RPC uses bundled Pi; optional system Pi is not installed by the installer. [SETUP.md](SETUP.md) owns prerequisites, repair, and interactive setup instructions.

Source and control workspace are separate repos; the workspace owns epics/tasks/skills/operational sync. [Contributor topology](SETUP.md#gui-contributor-setup) owns app-managed clone/worktree paths and overrides. Production uses remembered workspace selection, not the dev/test `PIVAN_WORKSPACE_ROOT` fallback. Nested clones are never auto-migrated.

## Contribute safely

Start with [GUI contributor setup](SETUP.md#gui-contributor-setup). Agents use the compact [agent quickstart](docs/pivan-overview.md), then the task's applicable execution packet and only relevant specialized guides.

Repo changes require a task feature worktree and PR, never protected/base direct pushes. **Follow the [repository task runbook](docs/agent-task-workflow.md)** for setup → `origin/main` sync → synchronized validation routing (eligible targeted local checks plus task-linked [remote CI](.github/workflows/ci.yaml), otherwise local-full) → smoke → publication/cleanup. Visual smoke needs inspected screenshots/PR assets; non-visual/docs need justified N/A and stronger text evidence. Before close, decide [release-note impact](docs/release-notes.md#close-time-checklist-for-agents): public docs/operator changes need a [fragment](release-notes/README.md).

Workspace agents read their selected `epics/<epic>/epic.md` development-policy route; shared process stays in that workspace's `AGENTS.md` and skills. The [ownership boundary](docs/agent-task-workflow.md#policy-ownership) keeps epic-specific approvals separate from repository commands and shipped harness contracts. Standalone contributors need no particular workspace checkout to use the setup and technical runbooks.

Task/HITL, failure, review/conflict/protection and deploy/release gates remain. Registered hosted CI is normally asynchronous, never permission to bypass refusal or complete an open PR.

For dev launch, bridge control, screenshots, and targeted cleanup, use the [workflow](docs/agent-task-workflow.md#dev-app-and-smoke-evidence) and [smoke bridge guide](docs/dev-bridge.md). Local production install/restart is a separate explicitly authorized action, not a normal task-validation step.

## Releases

[Published release notes](RELEASE_NOTES.md) describe shipped changes. Maintainers use the [four-step release runbook](docs/release-notes.md#releaseversion-cut-runbook), which owns exact-source provenance, signing, packaging, publication, and lifecycle gates. The standard release requires the pinned **Codexa Pivan** app signature inside an **unsigned, non-notarized PKG**; no unsigned/ad-hoc app fallback. Release smoke is artifact-only: **never launch, quit, restart, or install the operator app, or open the installer, as part of a release**. A release request does not authorize protected-branch or failed-guardrail bypasses.

## Read on demand

Checklist, Kanban and hygiene contracts are [packaged offline references](docs/pivan-harness-cli.md#offline-reference-documents), discoverable with `pivan-harness docs list`.

| Need                                                          | Guide                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| Install, prerequisites, contributor setup, migration cautions | [SETUP](SETUP.md)                                              |
| Product loop, operator UI, data-trust boundary                | [Product overview](docs/product-overview.md)                   |
| Whole-system diagram and responsibilities                     | [Components overview](docs/components-overview.md)             |
| Agent execution entry point                                   | [Agent quickstart](docs/pivan-overview.md)                     |
| Code ownership and runtime map                                | [Codebase guide](docs/agent-codebase-guide.md)                 |
| Worktrees, validation, smoke, PRs, cleanup                    | [Repository task runbook](docs/agent-task-workflow.md)         |
| Redux/state boundaries, backpressure, opt-in perf tracing     | [State architecture](docs/state-architecture.md)               |
| Pi RPC, watcher, and native-git event contracts               | [Integration event sources](docs/integration-event-sources.md) |
| Bridge, screenshots, performance/memory diagnostics           | [Dev bridge](docs/dev-bridge.md)                               |
| Blank windows, HMR storms, cursor jumps, stale ports          | [Gotchas](docs/gotchas.md)                                     |
| Release-note fragments and release cuts                       | [Release-note workflow](docs/release-notes.md)                 |
