# Pivan

**Kanban + Cockpit for agentic coding.** Pivan is a local-first macOS app for directing coding agents: create tasks, choose how much autonomy each one gets, watch the agents work and review what they changed. It is the operator layer above the agents, not an IDE, a terminal or a ticket tracker.

![Pivan Kanban board with task cards in the Intake, Implementation, Validation, Delivery and Done lanes, and the AI Sessions sidebar listing running and idle agent sessions](docs/images/kanban-board.webp)

_The Kanban board: every card is a task, and the sidebar lists the agent sessions working on them._

## What Pivan is

**Create Task → Set Gates → Agent Session → Cockpit → Review/Done.**

- **Cards decide what runs.** Each card carries the task's context, run policy and evidence. Starting a card lets you delegate it end to end or add human gates such as QA smoke, PR review or deploy/release approval.
- **The Cockpit shows what the agent is doing.** Reasoning, tool calls, edits, checks, files and diffs sit beside the task's plan, checklist and trace. Task worktrees keep parallel branches apart.
- **State lives in versioned files.** Task state is Markdown and JSON synced with Git: no database, cloud storage or telemetry. Model providers and Git hosts are external; see the [data-trust overview](docs/product-overview.md).

Built with Tauri 2, React 19, TypeScript, Redux Toolkit, Vite and Rust. Agent sessions use Pi RPC, not an embedded terminal. The [component diagram](docs/components-overview.md) shows system responsibilities and boundaries.

## A look around

### Follow a task from brief to merge

![Task details dialog for a finished task showing its brief, status, checklist progress, planning and implementation cost, execution time, task files, merged pull request and the models used](docs/images/kanban-task-details.webp)

_Task details: the brief, progress, cost, execution time, pull request and CI state for one card._

### Watch the agent session

![Cockpit Session tab showing an agent's tool calls, thinking steps and a final handoff that asks the operator for approval, with model, context use, cost and elapsed time in the footer](docs/images/cockpit-session.webp)

_The Cockpit Session tab: tool calls, thinking and the agent's handoff, here stopping to ask the operator for approval._

### See where the time and tokens went

![Cockpit Indicators tab showing session cost, cache hit rate, call counts, a time breakdown chart, the longest tool calls, largest tool results, failed tool calls and the largest files read](docs/images/cockpit-indicators.webp)

_The Indicators tab: cost, time breakdown, slowest and largest tool calls, failures and the files the agent read._

### Review what changed

![Cockpit Diff tab listing the files an agent session edited, with a line-by-line diff of one Python test file showing added and removed lines](docs/images/cockpit-diff.webp)

_The Diff tab: every file the session edited, with each edit shown as a diff._

### Track throughput

![Kanban analytics chart of completed tasks per week stacked by epic, with a line for median execution time over the last twelve weeks](docs/images/kanban-analytics.webp)

_Kanban analytics: completed tasks per week by epic, with median execution time._

## Install and connect a workspace

Most operators **do not need this source repo**.

1. Make sure [Homebrew](https://brew.sh) is installed; it is the only prerequisite.
2. Download and install from Terminal with the four commands in [SETUP.md](SETUP.md#install).
3. Open Pivan, choose a workspace and sign in to a model provider; credentials stay yours.

[SETUP.md](SETUP.md) has the commands. The [installer reference](docs/installer.md) owns the signing caveat, install locations and repair.

## Contribute safely

An ordinary clone, the development tools and a feature branch are enough; you do not need to install Pivan or use a Pivan workspace. Start with [GUI contributor setup](docs/development-testing.md#gui-contributor-setup), then follow the [PR path](docs/development-testing.md#propose-a-change) in [Development/testing](docs/development-testing.md). Changes go through a pull request, never a direct push to a protected branch.

## Releases

[Published release notes](RELEASE_NOTES.md) describe shipped changes. Maintainers follow the [release runbook](docs/release-notes.md#releaseversion-cut-runbook).

## Read on demand

Checklist and Kanban contracts ship with the bundled `rh-task` skill: [checklist schema](src-tauri/harness-skills/.agents/skills/rh-task/checklist-schema.md), [Kanban JSON schema](src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md).

| Need                                                          | Guide                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| Install and first launch                                      | [SETUP](SETUP.md)                                              |
| Installer internals, signing, readiness and repair            | [Installer reference](docs/installer.md)                       |
| Product loop, operator UI, data-trust boundary                | [Product overview](docs/product-overview.md)                   |
| Whole-system diagram and responsibilities                     | [Components overview](docs/components-overview.md)             |
| Source and behavior entry point                               | [Source guide](docs/pivan-overview.md)                         |
| Code ownership and runtime map                                | [Codebase guide](docs/agent-codebase-guide.md)                 |
| Preparation, validation, CI, diagnostics and contribution PRs | [Development/testing](docs/development-testing.md)             |
| Redux/state boundaries, backpressure, opt-in perf tracing     | [State architecture](docs/state-architecture.md)               |
| Pi RPC, watcher, and native-git event contracts               | [Integration event sources](docs/integration-event-sources.md) |
| Bridge, screenshots, performance/memory diagnostics           | [Dev bridge](docs/dev-bridge.md)                               |
| Blank windows, HMR storms, cursor jumps, stale ports          | [Gotchas](docs/gotchas.md)                                     |
| Release-note fragments and release cuts                       | [Release-note workflow](docs/release-notes.md)                 |
