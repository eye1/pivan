# Pivan

## Install

On an Apple Silicon Mac with [Homebrew](https://brew.sh), run this in Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/eye1/pivan/main/install.sh | bash
```

The command downloads the latest release, verifies its checksum and asks for your Mac password to install. To update, quit Pivan and run the same command again. Your workspace and settings are kept.

See [setup and first launch](SETUP.md) or the [manual installer instructions](docs/installer.md#manual-install).

## Is Pivan for you?

Pivan is a local desktop workbench for running several coding agents at once, across one or more projects, on work that has to stay manageable as it grows. Every task follows the same engineering process: a plan, a checklist, tests, CI and a pull request.

**A good fit if you:**

- work alone or in a small team, each person running their own agents, mostly on their own projects
- want a deterministic workflow instead of relying on agents to follow skills and prompt instructions. Routine steps such as worktrees, merges, CI and cleanup are tested commands that run the same way every time.
- want the harness to handle memory across sessions for you. Every task is a ticket kept in Git (plan, checklist and trace) that any session can pick up. You can copy tickets to other tools, but agents don't depend on reading them there.
- don't want to be locked into one AI vendor. Pivan works with Anthropic, OpenAI, Google and many other providers, and you choose the model per task or session. Since the project's memory lives in files, switching providers loses nothing.
- want a continuous improvement loop built in. Agents record where they got stuck, and one click turns any hurdle into an improvement task. Each fix goes where it works best: a tool, a check or a clearer instruction.
- want a harness that respects your time. The board shows which session needs you and why, agents ask their questions in short questionnaires, and you don't have to babysit a chat or repeat the same instructions.
- keep projects in Git, with GitHub pull requests and CI on GitHub Actions
- are fine with agents coding and running basic tests on your own machine
- want little or no dependence on cloud infrastructure
- build desktop, mobile or web apps, or use agents for other work such as video production, documentation or presentations

**Not a fit if you:**

- want agents running in the cloud, without your machine
- need an existing tracker such as Jira or Linear to be where agents read and track their work
- use Windows, Linux or an Intel Mac
- need roles, permissions and central administration
- want a blank canvas: the plan, checklist and trace are a deliberate part of the design

The [product overview](docs/product-overview.md#what-pivan-is-not) describes the limits in more detail.

## Overview

![Coding agents are creative. Engineering is disciplined. Pivan is where they meet.](docs/images/pitch-cover.webp)

Leave an agent to itself and it is fast at first. Then it forgets what the project is, changes more than you asked, and says it is done when it isn't. Tie it down with rigid rules and you lose the judgment and creativity you wanted a model for in the first place.

Pivan draws the line between the two. The model keeps everything that needs judgment: reading the code, choosing an approach, writing the change, working out why a test fails. Pivan fixes only what must happen the same way every time: the task's plan and progress, an isolated worktree, tests, CI, the pull request, the cleanup. You set the goal, shape the plan and accept the result.

![Left part of the Pivan window: the AI Sessions sidebar listing five running and idle agent sessions across four projects, beside the Intake, Implementation and Validation columns of the Kanban board with their task cards](docs/images/board-sessions.webp)

_Five agent sessions across four projects, next to the tasks they are working on._

**Build what you couldn't build alone, and enjoy it again.** Several tasks move forward at once while you do something else. The model fills the gaps in your know-how. You stop repeating the same instructions and babysitting a chat. You keep the best part: deciding what to build.

Pivan is built with Pivan: 1,191 tasks completed by one person in the 12 weeks to 15 November 2026.

## The old engineering problem, arriving sooner

This isn't an AI problem. Missing context, undocumented decisions, weak or expensive verification, bloated and overly complex code, cut corners and tech debt: software development has always slowed down this way. An agent just gets you there faster.

But an agent also makes discipline cheap. A plan, tests and a written record cost little when a model produces them, so there is no reason left to cut corners: **task 1,000 can be as workable as task 10.**

![Three lines showing how easy a project is to change over time: agents with engineering discipline stay almost level, work by hand declines slowly, and unmanaged agents drop early and stay low](docs/images/workability-sketch.webp)

_A sketch of the argument, not measured data._

## How it works

**The model creates. The harness keeps order. You direct.**

- **The model** does the open-ended work: understanding the code and the problem, choosing an approach, writing the change, testing it, looking at the running UI and finding out why something fails. It asks you when the decision is yours.
- **The harness** keeps every plan and decision on record, gives every session the same tested commands for the routine steps, holds the merge until checks pass, keeps you informed of progress and shows what each session cost.
- **You** set the goal, shape the plan, answer the questions, review and accept the result, and tune the flow, the cost and the process.

The model does not reinvent the routine each time: it calls one tested command. Short instructions, a lean context and a checklist keep it on track, and Pivan itself checks that the task's books are in order and that CI is green. The model still has to make those calls; in practice it does, far more reliably than when the routine is only described in a prompt.

Merging is an example. Written as a prompt, it is a page of instructions that the model reads and interprets again in every session. In Pivan it is one command:

```bash
pivan-harness task-pr-merge --repo "$PIVAN_SOURCE_WORKTREE" --pr 1055 --head <tested-commit> --squash
```

It merges only the commit that passed CI, the same way every time. The rest of the routine works the same way:

| Command              | What it does                                |
| -------------------- | ------------------------------------------- |
| `task-source-setup`  | Creates an isolated worktree for the task   |
| `checklist`, `trace` | Record progress and what happened           |
| `task-pr`            | Opens the pull request and registers its CI |
| `task-ci-wait`       | Watches CI on the exact commit              |
| `task-pr-merge`      | Merges only what passed                     |

The [harness CLI reference](docs/pivan-harness-cli.md) lists every command.

A harness does not make a horse weaker; it lets it pull. That is the idea: keep the model's ability and give it a direction.

![A curve of what you get out of the model, from nothing enforced on the left to everything enforced on the right. It is low at both ends, labelled Free run and Rigid rules, and highest in the middle, labelled Just enough structure](docs/images/structure-curve.webp)

_Too little structure fails. So does too much._

Pivan is a Mac desktop app. Every task follows one flow, **Create → Implement → Validate → Deliver → Done**, and each stage is a column on the board. The flow is prescribed on purpose; the [product overview](docs/product-overview.md) explains each step and why.

## What you get

### A project that stays workable as it grows

Agents lose context and you lose the thread. In Pivan, each task keeps its plan, checklist, trace and technical spec as Markdown files in your Git repository. A new session resumes from those files, not from a chat history, and any tool that can read a file can search the whole record.

### A harness that respects your time

You should not have to watch an agent work. Sessions run in the background, each in its own Git worktree, and end with a short handoff: what passed, what is still open, and the one question that needs you. A session may take five minutes or six hours; either way, you watch it at whatever level of detail you choose, or not at all. Links in the session are clickable, so the pull request or a file is one click away.

![End of an agent session in the Cockpit: a summary of what passed, the remaining risks, one explicit question asking the operator for approval, and a handoff listing validation, smoke, CI and the next step](docs/images/session-handoff.webp)

_The end of a session: what passed, what is still open, and one question._

### As much detail as you want, and no more

Most agent tools give you a wall of scrolling logs or nothing. Pivan lets you choose the depth: a card on the board, the task details, the Cockpit tabs for plan, checklist, diff and smoke screenshots, or every single tool call.

![Four levels of detail, each with a small screenshot: the board for a glance, the task details for a summary, the Cockpit for the work, and the session for everything](docs/images/detail-levels.webp)

_Not a wall of logs, and not a black box._

### An engineering flow, not a chat

**Coding agents write code. Pivan makes them do engineering.** It is the same model, but a more reliable engineer and a clearer communicator: it plans, it tests, and it tells you what passed and what is still open. Every change goes through the same steps: a written plan, implementation guided by bundled engineering skills, tests and smoke checks, then a pull request that merges only after CI passes on that exact commit.

![The Smoke tab of the Cockpit showing a screenshot the agent took of the running app, a phone map in airplane mode with a route, waypoints and a downloaded-2-days-ago badge](docs/images/smoke-evidence.webp)

_Evidence, not claims: the agent's own smoke screenshots, attached to the task._

The flow is a default, not a cage: a project can state its own exceptions in plain text, and the agents follow them.

### Cost you can see and tune

Choose one model to plan a task and another to implement it. Afterwards, the Indicators tab shows where the time, context and money went: the slowest tool calls, the largest files read and the calls that failed.

![Top of the Cockpit Indicators tab: session cost, cache hit rate and call count, a chart splitting 2 h 11 min into model wait, model output, tool execution and operator wait, a chart of what fills the context window, and the longest tool calls](docs/images/indicators-summary.webp)

_One session: what it cost, where the time went and what filled the context window._

### Bring your own model

There is no model lock-in. Pivan runs on the Pi agent runtime, so it works with the providers Pi supports: Anthropic, OpenAI, Google, xAI, Mistral, GitHub Copilot, OpenRouter and many more. Sign in with an API key, or with the subscription you already pay for, where the provider allows it in third-party tools. You choose the model for each session, and because the project's memory is in files, changing provider loses nothing.

## Built with itself

Pivan is built with Pivan, by its first user. In the 12 weeks to 15 November 2026 that one workspace completed 1,191 tasks across seven projects, 892 of them on Pivan itself, with a median execution time of 37 minutes per task.

![Kanban analytics chart of completed tasks per week stacked by epic, with a line for median execution time over the last twelve weeks](docs/images/kanban-analytics.webp)

The other 299 tasks ran across six more projects in the same workspace.

## Licence

Pivan is source-available under the [Functional Source License 1.1, Apache 2.0 Future License](LICENSE) (`FSL-1.1-ALv2`), a [Fair Source](https://fair.io/) licence. You can read, fork, modify and self-host Pivan under its terms. Competing commercial use, as defined in the licence, is not permitted. Each version becomes available under Apache 2.0 two years after its release. The same licence terms cover earlier versions published in this repository.

## Contribute

Interested in contributing? See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. To work on your own fork, start with [GUI contributor setup](docs/development-testing.md#gui-contributor-setup) and [Development/testing](docs/development-testing.md). You do not need to install Pivan or use a Pivan workspace.

Pivan is built with Tauri 2, React 19, TypeScript, Redux Toolkit, Vite and Rust. The [component diagram](docs/components-overview.md) shows how the parts fit together.

## Releases

[Published release notes](RELEASE_NOTES.md) describe shipped changes. Maintainers follow the [release runbook](docs/release-notes.md#releaseversion-cut-runbook).

## More documentation

### Using Pivan

| Need                                                               | Guide                                              |
| ------------------------------------------------------------------ | -------------------------------------------------- |
| What Pivan is, what it solves and where its limits are             | [Product overview](docs/product-overview.md)       |
| The pitch, as slides                                               | [Pitch deck](docs/pitch/pivan-pitch.pdf)           |
| From first launch to your first finished task, then day-to-day use | [User guide](docs/user-guide.md)                   |
| What each screen does                                              | [Features](docs/features.md)                       |
| How the parts fit together and what leaves your Mac                | [Components overview](docs/components-overview.md) |
| Install and first launch                                           | [SETUP](SETUP.md)                                  |
| Installer internals, signing, readiness and repair                 | [Installer reference](docs/installer.md)           |
| What changed in each release                                       | [Release notes](RELEASE_NOTES.md)                  |

### Working on Pivan

These are written for agent sessions and contributors: exact and dense, not introductory.

| Need                                                      | Guide                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------- |
| Source and behavior entry point                           | [Source guide](docs/pivan-overview.md)                         |
| Code ownership and runtime map                            | [Codebase guide](docs/agent-codebase-guide.md)                 |
| Preparation, validation and contribution PRs              | [Development/testing](docs/development-testing.md)             |
| CI internals and local-CI diagnostics                     | [CI infrastructure](docs/ci-infrastructure.md)                 |
| Guidance for changing the interface and its wording       | [UI design and copy](docs/ui-design-and-copy.md)               |
| Redux/state boundaries, backpressure, opt-in perf tracing | [State architecture](docs/state-architecture.md)               |
| Pi RPC, watcher, and native-git event contracts           | [Integration event sources](docs/integration-event-sources.md) |
| Bridge, screenshots, performance/memory diagnostics       | [Dev bridge](docs/dev-bridge.md)                               |
| Blank windows, HMR storms, cursor jumps, stale ports      | [Gotchas](docs/gotchas.md)                                     |
| Release-note fragments and release cuts                   | [Release-note workflow](docs/release-notes.md)                 |

Checklist and Kanban file formats ship with the bundled `task` skill: [checklist schema](src-tauri/harness-skills/.agents/skills/task/checklist-schema.md), [Kanban JSON schema](src-tauri/harness-skills/.agents/skills/task/kanban-json-schema.md).
