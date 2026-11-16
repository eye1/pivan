# Pivan — Product Overview

Pivan is a desktop app for building software with coding agents: a development environment designed around agents, not around typing. This page explains what it is, which problems it is built for and where its limits are. The [README](../README.md) is the short version. For the source and implementation map, see [`pivan-overview.md`](pivan-overview.md).

## The problem

Coding agents are fast at the start of a project. The trouble comes later, and it comes in a familiar order:

- **The agent loses context.** Each session starts cold, so it re-reads the code, guesses at decisions made weeks ago and repeats mistakes that were already fixed.
- **You lose the thread.** Changes land faster than you can follow them. After a while you no longer know why the code looks the way it does.
- **Review becomes the whole job.** You stop building and start reading logs and diffs, often without enough context to judge them.
- **You manage agents instead of developing.** Several sessions, branches and terminals run at once, and keeping track of them is work in itself.
- **Cost is hard to explain.** A task uses far more tokens or time than expected and nothing tells you why.

None of this is specific to AI. These are the reasons software has always become slower to change as it grows: missing context, undocumented decisions, weak verification and unclear ownership. An agent writes code faster than a person, so a project reaches those problems sooner.

Pivan's aim is to keep a project about as workable at its thousandth task as at its tenth. It accepts some overhead on every task to get there. That is a long-term trade, and it is deliberate.

## How Pivan approaches it

**The model thinks. The harness keeps the books. You decide.**

| Who             | Does what                                                                                           | Why                                                                                   |
| --------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| **The model**   | Reads the code, chooses an approach, writes the change, picks the validation and diagnoses failures | This work is open-ended and needs judgment; scripting it would waste the model        |
| **The harness** | Keeps task state, creates worktrees, opens pull requests, waits for CI, merges and cleans up        | This work is the same every time; a model that improvises it wastes tokens and varies |
| **You**         | Set the goal and scope, answer the questions that need a human, and accept or reject the result     | Your time and experience are the scarce resource; they should go to decisions         |

"Harness" here means the Pivan app together with its command-line tool, `pivan-harness`, which agents call for the repeatable steps and to communicate with the app. The harness checks structure and carries out procedures. It does not judge whether the work is correct; that stays with the model, the tests and you. The [responsibility balance](components-overview.md#llmharness-responsibility-balance) describes the split in detail.

This is how the parts fit together:

```mermaid
flowchart TB
    you(["You"])

    subgraph mac["Your Mac"]
        app["Pivan app"]
        pi["Pi agent runtime"]
        cli["pivan-harness CLI"]
        code[("Source worktrees")]
        files[("Workspace files")]
    end

    subgraph ext["External integrations"]
        model["Model provider"]
        host["GitHub"]
    end

    you -->|"directs"| app
    app -->|"runs sessions"| pi
    app <-->|"requests"| cli
    pi -->|"calls"| cli
    cli -->|"creates and removes"| code
    cli -->|"keeps task state"| files
    app -->|"shows and watches"| files
    pi <-->|"prompts and replies"| model
    cli <-->|"push, pull requests, CI"| host
```

The picture is simplified. Two things it leaves out: the agent edits and tests the code in the source worktrees directly, and the app itself commits and pushes the workspace when automatic sync is switched on.
The [components overview](components-overview.md) explains each part.

### Where the line is drawn

The hard part is deciding how much to fix. There are two ways to get it wrong:

- **Too little structure.** The process does not go the way you want. Each session improvises the routine steps, so results vary and nothing is where you expect it.
- **Too much structure.** Rigid rules take away the judgment that makes a model useful, and a less capable model keeps stumbling over rules it cannot satisfy. Enforcing something that is not mechanical, such as whether a written explanation is good enough, ends in text parsing that never quite fits, or in a second model checking the first, which slows everything down.

Pivan's rule is to fix only what is mechanical and repeatable, and to tell the model what outcome is wanted, not how to reach it. Where the line sits was learned by use: several stricter checks were built in earlier versions and later removed.

The harness also refreshes task state promptly, so the board and the Cockpit show progress as it happens.

## The flow

Every task moves through the same five stages, which are also the columns of the Kanban board.

1. **Create.** You describe what you want in a sentence or a screenshot. A planning session asks about anything unclear and writes the task: a plan with scope and acceptance criteria, a checklist of phases, and a technical spec when the task changes code. The task waits in Intake until you start it. Alternatively, talk the idea and its design through with the epic assistant; the task is created at the end of that conversation.
2. **Implement.** Starting a task opens an agent session in a separate Git worktree, so parallel tasks do not collide. The session reads the task files and the bundled engineering skills, then does the work and ticks off the checklist as it goes.
3. **Validate.** The session checks the result against the acceptance criteria with tests and, where the risk justifies it, a smoke run of the real product with screenshots.
4. **Deliver.** The change goes out as a pull request. It merges only after the required CI checks pass on that exact commit.
5. **Done.** The task closes with its plan, checklist and trace kept in Git. Worktrees, scratch files and merged branches are removed later by the harness's background scheduler jobs, not by the agent.

This flow is prescribed on purpose. It encodes practices that keep a codebase changeable: write down the intent, isolate the work, verify before delivering, and deliver through CI. It is a default, not a cage. Each project can state its own rules and exceptions in its epic file, and the agents follow them; these rules are written text the model reads, not a settings screen, and the board's five columns stay the same. What stays constant is the record: a plan before work starts, a checklist while it runs, a trace of what happened. The same structure carries work that isn't code, such as research or documents.

The design is deliberately simple: state in files, history in Git, a plan before moving, a checklist to hold the state, a trace written as the work happens.

## What it solves

### A project that stays workable as it grows

- **The problem:** the agent lacks context, state is scattered across chat histories, and your own picture of the project fades.
- **What Pivan does:** each task is a folder of plain files: `plan.md`, `checklist.md`, `trace.md` and, for code changes, `tech-spec.md`. They live in a Git repository you own, called the workspace. A session resumes from these files, so work survives a closed session, a new model or a compacted context. Because the record is plain text, an agent can search years of decisions with ordinary tools such as `grep`.
- **Where you see it:** the task details dialog, and the Plan, Tech Spec, Checklist and Trace tabs in the Cockpit.
- **The limit:** Pivan records every decision but does not draw you a map of the codebase. The record is only as good as the plans and traces written into it.

### A harness that respects your time

- **The problem:** running agents turns into supervising them.
- **What Pivan does:** sessions run in the background while you do something else. A session that needs you stops with a short handoff that states what passed, what is open and what it is asking. Tasks can be chained so the next one starts when the previous one finishes. While you work, Pivan watches CI on the branches your tasks deliver to; a failed run shows up in the toolbar with a Repair action that creates a task for it.
- **Where you see it:** the AI Sessions sidebar shows every session with its state and progress; the Session tab shows the handoff.
- **The limit:** running several agents in parallel is common to many tools. What Pivan adds is the bookkeeping around them, not more parallelism.

### As much detail as you want, and no more

- **The problem:** agent tools tend to offer either a stream of logs or a finished result with nothing in between.
- **What Pivan does:** it lets you pick the depth for each task.

  | Depth          | What you see                                                                         |
  | -------------- | ------------------------------------------------------------------------------------ |
  | Board          | A card with progress, session state, and pull request and CI status                  |
  | Task details   | Brief, cost, execution time, models used, pull request and outcome                   |
  | Cockpit        | Plan, checklist, trace, the session's edits as diffs, Git changes, smoke screenshots |
  | Session, Debug | Every message, thinking step and tool call, with its input and result                |

- **Where you see it:** the Kanban board and the Cockpit.
- **The limit:** Pivan organises review; it does not do the review for you. Reading a diff still takes the time it takes, and the Cockpit is dense at first.

### An engineering flow, not a chat

- **The problem:** agents produce code that looks right and is not, announce success too early, and change more than they were asked to.
- **What Pivan does:** it does not make the model more correct. It puts every change through the same steps regardless of which model wrote it: a written plan with scope and non-goals, bundled skills for clean code, delivery, pragmatic scope and smoke testing, validation against stated acceptance criteria, and a merge that waits for CI on the exact commit. A tool boundary guard blocks tool calls that reach into broad or private areas of your Mac, such as your whole home folder.
- **Where you see it:** the Checklist and Smoke tabs, and the PR/CI line in the task details.
- **The limit:** most of this is guidance the model is told to follow, not enforcement. The boundary guard checks the paths a tool call names; it is not an operating-system sandbox and does not confine a session to its task. Keeping a change inside its intended scope still depends on the plan and the model; a stricter planning step for scope is planned but not built. A task marked Done means someone judged it finished, not that it is proven correct.

### Cost you can see and tune

- **The problem:** token and time usage is unpredictable and hard to trace back to a cause.
- **What Pivan does:** you choose the model and thinking level separately for planning and for implementation, per task. Each task records its planning cost, implementation cost and execution time. For any session, the Indicators tab breaks the time into model wait, model output and tool execution, shows what fills the context window, and ranks the slowest tool calls, the largest results, the largest files read and the calls that failed.
- **Where you see it:** the task details dialog and the Cockpit Indicators tab.
- **The limit:** this is visibility, not control. There is no budget or spending cap. The process has a cost of its own, since every task reads guidance and keeps its books.

## A tour of the app

This is a summary. The [user guide](user-guide.md) walks through a first task step by step, and [Features](features.md) describes each screen.

- **Sidebar.** Four tabs: Epics (your projects and their tasks), Files, Diff and AI Sessions. Files browses the workspace, the source repositories and task worktrees, and the bundled skills.
- **Kanban board.** Five columns: Intake, Implementation, Validation, Delivery and Done. Cards show progress and session state. Filters narrow the board by project, column, age and owner, and an analytics view charts completed tasks and median execution time by day or week.
- **Create task.** Type or paste a rough idea, optionally pick a task type (friction scan, test coverage, refactoring, documentation, CI optimisation, or a template of your own), choose the planning model, and answer the questions that follow.
- **Cockpit.** One task and its session, in twelve tabs: Session, Indicators, Plan, Tech Spec, Checklist, Trace, Friction, Smoke, Diff, Git, Debug and Details.
- **Friction.** When a session hits avoidable process trouble it notes it in the task's friction file. You can turn a note into a proposed improvement task with one click; nothing is created without your approval.
- **Editor.** Any file opens in a tab, and you can change it by hand when you want to.
- **Background jobs.** A scheduler in the app watches CI, and cleans up worktrees and scratch files after tasks close.
- **Settings.** Default model and thinking level, automatic Git sync of the workspace, cleanup periods and an optional Claude Code subscription provider. The tool boundary guard is switched per session in the Cockpit.

## Where your data lives

- **On your Mac.** Pivan is a desktop app. Task state is Markdown and JSON in a Git repository you own. There is no database and no Pivan account or server.
- **No telemetry.** Pivan does not report usage to anyone.
- **Readable without Pivan.** If the app is closed or uninstalled, the work is still there as plain files that you can read, diff and repair by hand.
- **Two things are still online.** The model provider you sign in to receives the context each session sends. Git operations talk to the remotes you configure, and pull requests and CI use GitHub.

The [components overview](components-overview.md) has the full diagram and the network boundaries.

## What Pivan is not

- **Not a traditional IDE.** Pivan is a development environment built around agents, not around typing. It has an editor, so you can open and change any file by hand when you want to, but it has no embedded terminal and no debugger.
- **Not a cloud service.** Nothing is hosted by Pivan.
- **Not a better model.** It cannot stop a model from being wrong; it can make sure the result is checked.
- **Not a blank canvas.** Every task gets a plan before work starts, a checklist while it runs and a trace of what happened. That part is deliberate and stays. The steps around it are a default: each project can write its own rules, and the same structure carries work that isn't code, such as research or documents. The default flow is the recommended one.
- **Not for every setup.** Apple Silicon Macs only. Agent sessions run on the bundled Pi runtime. GitHub pull requests are the default and preferred way to deliver, but they are not enforced: a project can stay in local Git.
- **Not for enterprises.** There are no team roles, permissions or admin features.

## Who it is for

- **Solo engineers and small teams** who build with coding agents every day.
- **Vibe coders who want more than vibe coding**: the same speed, with a plan, tests and a pull request behind every change.
- **Anyone starting something new.** An MVP built this way is one you can keep building on.
- **People who understand good engineering process** without writing the code themselves.

The longer a project lives, the more Pivan pays back, but it does not need to be a long project to be worth it.

## Evidence so far

Pivan is built with Pivan, by its first user. In the 12 weeks to 15 November 2026 that one workspace completed 1,191 tasks across seven projects, 892 of them on Pivan itself, with a median execution time of 37 minutes per task. Execution time runs from start to finish of a task and includes pauses and waits for review.

That is one person's usage on their own projects. It shows that the flow holds up under sustained daily use on a repository of more than 2,300 commits. It does not show what another person or team would get.

## Where to go next

- Install: [`SETUP.md`](../SETUP.md).
- Short introduction and contributing: [`README.md`](../README.md).
- Guidance for changing the interface and its wording: [`ui-design-and-copy.md`](ui-design-and-copy.md).
- Whole-system diagram, component responsibilities and network boundaries: [`components-overview.md`](components-overview.md).
- Source and implementation map: [`pivan-overview.md`](pivan-overview.md).
- Release-note workflow: [`release-notes.md`](release-notes.md).
