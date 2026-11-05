# Pivan — Product Overview

Pivan is **Kanban + Cockpit for Agentic Coding** — a local-first macOS app that turns AI coding work into an observable, governable loop. This doc is the public/operator-facing product overview. For the agent quickstart and implementation map, see [`pivan-overview.md`](pivan-overview.md).

## What Pivan is

Pivan is the **operator layer** for agentic coding. Agents operate in the code; the operator works above them — creating tasks, setting gates, steering execution, and approving outcomes — in one local-first window instead of stitching together terminals, tickets, diffs, and chat logs.

Pivan is not an IDE (it does not help humans type code faster), not a terminal wrapper (it replaces terminal-watching with a structured cockpit), and not a generic Kanban board (cards know about live sessions, gates, handoffs, checks, traces, and code movement). It is the layer between tickets and code: where AI coding work is created, governed, parallelized, observed, reviewed, and synced.

Built with Tauri 2 + React 19 + Rust. The supported agent runtime is `pi --mode rpc` over JSONL; there is no embedded terminal GUI/backend.

## The product loop

**Create Task → Set Gates → Agent Session → Cockpit → Review/Done.**

1. **Create Task** — AI-guided questionnaires extract the right context at the right level; the resulting card becomes durable execution state.
2. **Set Gates** — choose end-to-end autonomy or add human-in-the-loop gates: QA smoke, review, PR approval, or final operator confirmation.
3. **Agent Session** — launch or resume work with task context, constraints, gate policy, and handoff history attached from the start.
4. **Cockpit** — watch reasoning, tool calls, edits, checks, and file activity in real time so review and steering can start early.
5. **Review / Done** — inspect diffs beside checklist, trace, friction, plan, smoke evidence, and PR state; approve, steer, or close with history preserved in versioned files.

The agent session supplies creative, adaptive problem-solving; the harness supplies stable state and operational procedures under operator authority. See the [LLM–harness responsibility balance](components-overview.md#llmharness-responsibility-balance) for ownership, handoffs and why structural validity is not proof of correctness.

## Features

- **Kanban board** — cards carry workflow state, run policy, gates, and handoff context for agent-operated work. Cards decide what runs.
- **Guided task creation** — structured prompts/questionnaires extract missing context before work starts, reducing prompt ambiguity and assumption-driven coding.
- **Autonomy & HITL gates** — operators choose the right level of freedom per task: end-to-end autonomy or explicit QA, review, PR approval, and final confirmation gates.
- **Live cockpit** — agent events, file activity, diffs, and checklist/trace/friction/plan context surfaced in real time.
- **Git + worktrees** — multi-repo state, task-scoped branches, and worktree isolation support parallel execution and review without branch collisions.
- **Guardrails** — TypeScript, lint, formatting, frontend tests, Rust checks, coverage, and dead-code detection run as release guardrails.
- **Traceable releases** — structured release notes and task-linked changes connect what shipped to why it changed and how it was validated.

## UI design and copy

Make the UI self-explanatory through naming, hierarchy, grouping, sensible defaults
and understandable interactions. Fix confusing representation or interaction before
adding explanation. Use operator language, not internal contract vocabulary.

- **Labels** concisely name a thing, action or state; they are not paragraphs,
  implementation notes or miniature runbooks.
- **Tooltips** briefly clarify, usually in one short sentence. A longer explanation
  is an exceptional, evidence-based choice, not forbidden by a character limit.
  Essential instructions and actions must remain accessible without hover, with
  keyboard/focus and assistive-technology equivalents where applicable.
- **Progressive disclosure** keeps essential meaning and status visible, useful
  existing specifics/actions in expanded details, and deep diagnostics in deliberately
  accessed existing diagnostic surfaces or documentation. Do not build diagnostics
  merely to move prose out of a label.
- **No repeated introductions:** a label, tooltip and expanded body should not repeat
  the same explanation. Details should add useful information, not another prose wall.
- **Honest compact status:** convey consequential uncertainty, freshness, errors,
  scope and units without dumping every implementation caveat into the surface.
  Brevity must not conceal safety or data-quality limitations.

For example, an illustrative storage summary might show **Worktrees** and
**29.3 GiB · Estimated**, with the optional tooltip “Estimated disk usage across
configured worktrees.” Keep app-wide versus workspace scope visible wherever that
changes interpretation. Expanded details should add useful existing specifics, not
repeat allocated-block, reclaimability and sample-age explanations verbatim; deeper
measurement caveats belong in existing diagnostics/docs. This is a placement example,
not mandated strings or a request for new measurement/breakdown capabilities. Likewise,
a destructive action's consequence or an unknown/error state must not disappear into
a hover-only hint just to shorten the screen.

Before finalizing UI-affecting work, planners identify what the operator needs to
understand/do and choose the smallest clear presentation: visible labels/status,
optional brief clarification, useful details and deep diagnostics. Carry proportionate
presentation decisions, relevant empty/error/loading states, accessibility and
consequential limitations into the existing plan/technical packet; a tiny label edit
needs no new form or mandatory section. Coders and review use this same intent.
Inspect actual rendered changed and adjacent surfaces for clarity, clutter, text
length, duplication and usability—not just string presence or successful rendering.
[Smoke evidence](dev-bridge.md#smoke-evidence-contract) owns proof and its limits.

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

Pivan is local-first:

- **No database** — task state lives in human-readable, versioned files under your workspace, not a black-box database.
- **Local-first** — agent logs, workspace context, and repo working copies have local storage owners. Configured model requests may send context to providers; Git/gh workflows communicate with configured remotes.
- **No Pivan-hosted task cloud or telemetry** — durable task state does not require a Pivan cloud service. Workspace Git sync can push eligible operational state when enabled; source changes follow the task/repo PR policy.
- **Inspectable by default** — if the app is closed, the work remains readable in plain files. Operators can inspect, diff, repair, and audit state directly.

## Where to go next

- Install and contribute: [`README.md`](../README.md).
- Whole-system diagram, component responsibilities, and network boundaries: [`components-overview.md`](components-overview.md).
- Agent quickstart and read-on-demand map: [`pivan-overview.md`](pivan-overview.md).
- Release-note workflow: [`release-notes.md`](release-notes.md).
