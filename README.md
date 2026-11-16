# Pivan

The first week with a coding agent is fast. A few months in, the agent has forgotten what the project is, you have lost track of what it changed, and your day goes to reading logs and reviewing diffs.

None of that is new. It is why software has always slowed down as it grows; agents just get you there sooner.

**Pivan is a desktop app for running coding agents on a project you intend to keep.** Every task leaves a plan, a checklist and a trace in your Git repository, so the next session, and you, can pick up where the last one stopped.

![Pivan Kanban board with task cards in the Intake, Implementation, Validation, Delivery and Done lanes, and the AI Sessions sidebar listing running and idle agent sessions](docs/images/kanban-board.webp)

_The Kanban board: every card is a task, and the sidebar lists the agent sessions working on them._

## How it works

**The model thinks. The harness keeps the books. You decide.**

- **The model** does the open-ended work: reading the code, choosing an approach, writing the change and diagnosing failures.
- **The harness** does the repeatable work the same way every time: task state, worktrees, pull requests, CI waits, merges and cleanup.
- **You** set the goal, answer the questions that need a human, and accept the result.

Every task follows one flow: **Create → Implement → Validate → Deliver → Done.** The flow is prescribed on purpose. The [product overview](docs/product-overview.md) explains each step and why.

## What you get

### A project that stays workable as it grows

Agents lose context and you lose the thread. In Pivan, each task keeps its plan, checklist, trace and technical spec as Markdown files in Git. A new session resumes from those files, not from a chat history, and any tool that can read a file can search the whole record.

![Task details dialog for a finished task showing its brief, status, checklist progress, planning and implementation cost, execution time, task files, merged pull request and the models used](docs/images/kanban-task-details.webp)

_Task details: the brief, progress, cost, execution time, pull request and CI state for one card._

### A harness that respects your time

You should not have to watch an agent work. Sessions run in the background, each in its own Git worktree, and end with a short handoff: what passed, what is still open, and the one question that needs you. The session below ran for 2 h 11 min and needed one reply.

![Cockpit Session tab showing an agent's tool calls, thinking steps and a final handoff that asks the operator for approval, with model, context use, cost and elapsed time in the footer](docs/images/cockpit-session.webp)

_The Cockpit Session tab: tool calls, thinking and the agent's handoff, here stopping to ask the operator for approval._

### As much detail as you want, and no more

Most agent tools give you a wall of scrolling logs or nothing. Pivan lets you choose the depth: a card on the board, the task details, the Cockpit tabs for plan, checklist, diff and smoke screenshots, or every single tool call.

![Cockpit Diff tab listing the files an agent session edited, with a line-by-line diff of one Python test file showing added and removed lines](docs/images/cockpit-diff.webp)

_The Diff tab: every file the session edited, with each edit shown as a diff._

### An engineering flow, not a chat

Pivan does not make a model write better code. It puts every change through the same steps: a written plan, implementation guided by bundled engineering skills, tests and smoke checks, then a pull request that merges only after CI passes on that exact commit.

### Cost you can see and tune

Choose one model to plan a task and another to implement it. Afterwards, the Indicators tab shows where the time, context and money went: the slowest tool calls, the largest files read and the calls that failed.

![Cockpit Indicators tab showing session cost, cache hit rate, call counts, a time breakdown chart, the longest tool calls, largest tool results, failed tool calls and the largest files read](docs/images/cockpit-indicators.webp)

_The Indicators tab: cost, time breakdown, slowest and largest tool calls, failures and the files the agent read._

## Built with itself

Pivan is built with Pivan, by its first user. In the 12 weeks to 15 November 2026 that one workspace completed 1,191 tasks across seven projects, 892 of them on Pivan itself, with a median execution time of 37 minutes per task.

![Kanban analytics chart of completed tasks per week stacked by epic, with a line for median execution time over the last twelve weeks](docs/images/kanban-analytics.webp)

_Kanban analytics: completed tasks per week by epic, with median execution time._

These numbers are one person's usage. They show how the tool is used, not what you will get.

## What Pivan is not

- **Not a cloud service.** Pivan runs on your Mac and keeps its state in your own Git repository. There is no Pivan account, server or telemetry. Your model provider and GitHub are still online services.
- **Not a better model.** It will not stop a model from writing plausible but wrong code. It makes sure that code is planned, tested and checked by CI before it merges.
- **Not flexible about process.** The flow is fixed today. If you want to work another way, Pivan will get in your way.
- **Not for every setup.** Apple Silicon Macs only. Agent sessions run on the bundled Pi runtime. Source changes are delivered through GitHub pull requests.
- **Not for enterprises.** There are no team roles, permissions or admin features.

## Who it is for

Solo engineers and very small teams who build with coding agents every day and plan to keep the project for years. It also suits people who understand good engineering process without writing the code themselves, though installing it currently needs some comfort with Terminal and GitHub.

## Install

Most users **do not need this source repository**.

1. Make sure [Homebrew](https://brew.sh) is installed; it is the only prerequisite.
2. Download and install from Terminal with the four commands in [SETUP.md](SETUP.md#install).
3. Open Pivan, choose a workspace and sign in to a model provider; credentials stay yours.

[SETUP.md](SETUP.md) has the commands. The [installer reference](docs/installer.md) covers the signing caveat, install locations and repair.

## Contribute

An ordinary clone, the development tools and a feature branch are enough; you do not need to install Pivan or use a Pivan workspace. Start with [GUI contributor setup](docs/development-testing.md#gui-contributor-setup), then follow the [PR path](docs/development-testing.md#propose-a-change) in [Development/testing](docs/development-testing.md). Changes go through a pull request, never a direct push to a protected branch.

Pivan is built with Tauri 2, React 19, TypeScript, Redux Toolkit, Vite and Rust. The [component diagram](docs/components-overview.md) shows how the parts fit together.

## Releases

[Published release notes](RELEASE_NOTES.md) describe shipped changes. Maintainers follow the [release runbook](docs/release-notes.md#releaseversion-cut-runbook).

## More documentation

| Need                                                          | Guide                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| What Pivan is, what it solves and where its limits are        | [Product overview](docs/product-overview.md)                   |
| Install and first launch                                      | [SETUP](SETUP.md)                                              |
| Installer internals, signing, readiness and repair            | [Installer reference](docs/installer.md)                       |
| Whole-system diagram and responsibilities                     | [Components overview](docs/components-overview.md)             |
| Source and behavior entry point                               | [Source guide](docs/pivan-overview.md)                         |
| Code ownership and runtime map                                | [Codebase guide](docs/agent-codebase-guide.md)                 |
| Preparation, validation, CI, diagnostics and contribution PRs | [Development/testing](docs/development-testing.md)             |
| Redux/state boundaries, backpressure, opt-in perf tracing     | [State architecture](docs/state-architecture.md)               |
| Pi RPC, watcher, and native-git event contracts               | [Integration event sources](docs/integration-event-sources.md) |
| Bridge, screenshots, performance/memory diagnostics           | [Dev bridge](docs/dev-bridge.md)                               |
| Blank windows, HMR storms, cursor jumps, stale ports          | [Gotchas](docs/gotchas.md)                                     |
| Release-note fragments and release cuts                       | [Release-note workflow](docs/release-notes.md)                 |

Checklist and Kanban file formats ship with the bundled `rh-task` skill: [checklist schema](src-tauri/harness-skills/.agents/skills/rh-task/checklist-schema.md), [Kanban JSON schema](src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md).
