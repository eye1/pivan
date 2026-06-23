# RepoHub — Product Overview

RepoHub is **Kanban + Cockpit for Agentic Coding** — a local-first macOS app that turns AI coding work into an observable, governable loop. This doc is the public/operator-facing product overview. For the agent quickstart and implementation map, see [`repohub-gui-overview.md`](repohub-gui-overview.md).

## What RepoHub is

RepoHub is the **operator layer** for agentic coding. Agents operate in the code; the operator works above them — creating tasks, setting gates, steering execution, and approving outcomes — in one local-first window instead of stitching together terminals, tickets, diffs, and chat logs.

RepoHub is not an IDE (it does not help humans type code faster), not a terminal wrapper (it replaces terminal-watching with a structured cockpit), and not a generic Kanban board (cards know about live sessions, gates, handoffs, checks, traces, and code movement). It is the layer between tickets and code: where AI coding work is created, governed, parallelized, observed, reviewed, and synced.

Built with Tauri 2 + React 19 + Rust. The supported agent runtime is `pi --mode rpc` over JSONL; there is no embedded terminal GUI/backend.

## The product loop

**Create Task → Set Gates → Agent Session → Cockpit → Review/Done.**

1. **Create Task** — AI-guided questionnaires extract the right context at the right level; the resulting card becomes durable execution state.
2. **Set Gates** — choose end-to-end autonomy or add human-in-the-loop gates: QA smoke, review, PR approval, or final operator confirmation.
3. **Agent Session** — launch or resume work with task context, constraints, gate policy, and handoff history attached from the start.
4. **Cockpit** — watch reasoning, tool calls, edits, checks, and file activity in real time so review and steering can start early.
5. **Review / Done** — inspect diffs beside checklist, trace, friction, plan, smoke evidence, and PR state; approve, steer, or close with history preserved in versioned files.

## Features

- **Kanban board** — cards carry workflow state, run policy, gates, and handoff context for agent-operated work. Cards decide what runs.
- **Guided task creation** — structured prompts/questionnaires extract missing context before work starts, reducing prompt ambiguity and assumption-driven coding.
- **Autonomy & HITL gates** — operators choose the right level of freedom per task: end-to-end autonomy or explicit QA, review, PR approval, and final confirmation gates.
- **Live cockpit** — agent events, file activity, diffs, and checklist/trace/friction/plan context surfaced in real time.
- **Git + worktrees** — multi-repo state, task-scoped branches, and worktree isolation support parallel execution and review without branch collisions.
- **Guardrails** — TypeScript, lint, formatting, frontend tests, Rust checks, coverage, and dead-code detection run as release guardrails.
- **Traceable releases** — structured release notes and task-linked changes connect what shipped to why it changed and how it was validated.

## Operator UI flow — select a task and choose autonomy/HITL

1. **Pick a task** — browse the task tree or open the **Kanban board** and select a card. The card detail shows the task's checklist, plan, trace, branch, PR, and gate/safety summary.
2. **Start work** — from the card, start a task run. The start dialog collects the run contract: autonomy level, selected HITL gates, forbidden actions, evidence requirements, and terminalization rules.
3. **Choose autonomy** — select end-to-end autonomous execution, or require one or more human gates:
   - **QA manual smoke** — pause for operator-run smoke before close.
   - **Review/PR approval** — pause for PR review/approval before merge.
   - Final operator confirmation before the task is marked Done.
4. **Launch the agent** — the dispatcher opens a Pi RPC session with task context, constraints, gate policy, and handoff history attached. Watch it fill in the live cockpit.
5. **Steer and close** — monitor the cockpit, intervene at gates, review diffs beside checklist/trace/friction/plan, and close the task with evidence preserved in versioned files.

## Data-trust boundary

RepoHub is local-first:

- **No database** — task state lives in human-readable, versioned files under your workspace, not a black-box database.
- **Local-first** — agent logs, workspace context, and repo state stay on the operator's machine.
- **No cloud, no telemetry** — RepoHub does not phone home. State syncs only through git when the team chooses to push.
- **Inspectable by default** — if the app is closed, the work remains readable in plain files. Operators can inspect, diff, repair, and audit state directly.

## Where to go next

- Install and contribute: [`README.md`](../README.md).
- Agent quickstart and read-on-demand map: [`repohub-gui-overview.md`](repohub-gui-overview.md).
- Release-note workflow: [`release-notes.md`](release-notes.md).
