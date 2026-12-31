# Pivan — Product overview

Pivan is a development environment built around coding agents, not around typing. It gives you a task board, an editor and a way to review work without watching the entire session. Start with the [README](../README.md) to install, or the [user guide](user-guide.md) to take a first task through the app.

## The problem

Agents move quickly, but each new session can start cold. Decisions disappear into transcripts, changes arrive faster than you can review them, and running several branches turns into keeping track of agents instead of building. When a task takes longer or costs more than expected, raw logs rarely tell you why.

Missing context, weak verification and accumulating tech debt are not new problems; agents get a project to them sooner. Pivan spends a little effort on a plan, tests and a record now so the thousandth task can be as workable as the tenth. Agents make that discipline cheaper, not unnecessary.

![Sketch of project workability over time: work with engineering discipline stays nearly level, manual work declines slowly and unmanaged agent work drops early](images/workability-sketch.webp)

_A sketch of the argument, not measured data._

## How Pivan approaches it

**The model creates. The harness keeps order. You direct.** Fix what must be repeatable and describe the outcome, without scripting the model's way to it. Too little structure lets routine vary from run to run; too much turns open-ended judgment into brittle text checks or expensive second opinions. The [responsibility matrix and examples](components-overview.md#llmharness-responsibility-balance) put the boundary in concrete terms; [checked merge](cli/source.md#foreground-pr-merge-and-primary-sync) is one example of a procedure a model calls rather than improvises.

![A curve showing low value at free run and rigid rules and the most value at just enough structure](images/structure-curve.webp)

## The flow

1. **Create (Intake).** Describe the idea in a sentence or a screenshot. A planning session asks what it needs and drafts scope, acceptance and a checklist. You can also shape the idea with the epic assistant before creating the task. The task waits for Start.
2. **Implement (Implementation).** Start opens an agent session for the task; source work runs in its own Git worktree to isolate parallel changes. The session reads task files and engineering guidance and records progress as it works.
3. **Validate (Validation).** Check against acceptance criteria with tests and, when warranted, smoke of the real product. Review the evidence, not just what the agent says passed.
4. **Deliver (Delivery).** In the standard GitHub flow, merge the PR only after the required CI checks succeed on its exact head.
5. **Done.** Close after the agreed outcome is delivered. The record stays in Git; the [scheduler](task-scratch.md#automatic-terminal-task-retention) manages resource expiry separately.

The five columns are fixed; project rules and exceptions live in the epic guidance, not a workflow designer. The same task record can carry research or documentation, and [local-only delivery](#what-pivan-is-not) is possible. Done is a judgment, not a certificate that the model was right.

## What it solves

- **Memory outside the chat.** A workspace task is plain `plan.md`, `checklist.md`, `trace.md` and an optional `tech-spec.md`. Read them in the Cockpit or search them with ordinary file tools. A new session or model can resume the same task after compaction or shutdown without depending on the previous conversation. The record is only as good as what gets written; it is not a map of the codebase.
- **Less supervision.** See session state in AI Sessions and progress on the board. A stop that needs you explains what passed, what is open and what decision matters; links take you to the PR or file. [Authorized chains](task-successors.md) can hand off to a successor; [Duty](monitoring-workflows.md#duty-and-failed-runs) turns a failed protected-branch run into its own task, or says why none is needed. Agents log avoidable drag for one-click improvement intake when you choose it. Parallelism is not unique; the task bookkeeping is the point.
- **Evidence at the depth you choose.** Start on the board for status, open Details for the brief, costs, models and outcome, or inspect task artifacts, smoke, Git changes and actual messages/tool calls in the Cockpit. Diffs are there when useful; you still decide whether the result meets the goal.
- **Cost you can explain.** Choose models and thinking separately for planning and implementation; Details splits task costs and shows execution time. Indicators breaks down wait, model output and tool work, context, largest results/files, slow calls and failures. This is visibility, not a budget cap; task guidance and record keeping also cost time and tokens.

## A tour of the app

[Features](features.md) owns the screen-by-screen details. Use the Sidebar to navigate Epics, Files, Diff and AI Sessions. Create can take a rough idea with a planning model and task template (for example docs, CI optimisation or a dependency audit). Ask an [epic assistant](features.md#epic-assistant) to review recent friction. The board lets you filter and [inspect completion trends](features.md#kanban-board); the Cockpit gathers the current work, and the editor lets you edit files directly. App defaults and cleanup periods live in Settings.

![Four levels of inspection: the board, Task Details, the Cockpit and the session](images/detail-levels.webp)

![Smoke evidence in the Cockpit: a phone map in airplane mode, showing a route, waypoints and a downloaded badge](images/smoke-evidence.webp)

![A Cockpit session handoff with what passed, remaining risks and a question for the operator](images/session-handoff.webp)

![Indicators showing session cost, context, timing, the longest tool calls and the largest file reads](images/indicators-summary.webp)

## Bring your own model

Pivan runs sessions on bundled Pi, with the providers Pi supports, such as Anthropic, OpenAI, Google, xAI, Mistral, GitHub Copilot and OpenRouter. Sign in with an API key or a subscription where the provider allows third-party use. Use **Open Pi login** on first launch, `/login` or `/model` in a session, or model selection in Create/Start. A Claude subscription uses the separately installed Claude Code CLI, off by default; see [Claude Code subscription](claude-code-subscription.md). The runtime is fixed; the provider is not.

## Where your data lives

Your workspace is a Git repository of plain Markdown and JSON files, not a task database. Read, diff and repair it without Pivan. The [network boundary](components-overview.md#what-leaves-your-mac) explains provider/Git traffic and what runs only on your Mac.

## What Pivan is not

- **Not a traditional IDE or terminal.** Edit files directly, but there is no embedded terminal or debugger. Pi owns agent execution, not Pivan.
- **Not a hosted service.** Sessions run on your Apple Silicon Mac, not on Windows, Linux or an agent fleet in the cloud. GitHub PRs are the preferred delivery path, not mandatory for all projects; local Git is possible.
- **Not a guarantee of correct or confined work.** The same model can still produce plausible wrong code. The [per-session tool guard](tool-boundary-guard.md) limits broad/private paths but is not an OS sandbox or a task confinement boundary. Scope still depends on the plan and the model following it.
- **Not a blank canvas or central administration product.** The task record in [the flow](#the-flow) is deliberate. Pivan does not provide enterprise roles, permissions or central management.

## Who it is for

Solo engineers and small teams running their own agents; people moving from vibe coding to work with a plan and checks; and anyone who knows what to build and how to judge the result even if the model fills gaps in implementation. It works for a first MVP you intend to keep, and for existing desktop, web or mobile projects. The task structure also works for research, documentation, video and presentations. Pivan is not built to replace your machine doing the work and basic checks.

## Evidence so far

See [Built with itself](../README.md#built-with-itself) for dated usage evidence, not a promise about your project.

## Where to go next

- [Setup and first launch](../SETUP.md) and [the first-task guide](user-guide.md).
- [System components and network boundaries](components-overview.md).
- [Source routing](pivan-overview.md), [UI design and copy](ui-design-and-copy.md) and [release-note workflow](release-notes.md).
