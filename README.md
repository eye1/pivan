# Pivan

**Kanban + Cockpit for Agentic Coding** — a local-first macOS app that turns AI coding work into an observable, governable loop. Create tasks through guided intake, choose autonomy or human-in-the-loop gates, watch execution live, and review code movement before closing the loop.

> Not an IDE, not a terminal, not Jira. Pivan is the **operator layer** for agentic coding.

## What Pivan is

**Create Task → Set Gates → Agent Session → Cockpit → Review/Done.**

- **Kanban and guided intake:** cards carry durable task context, workflow state, run policy, and handoff evidence.
- **Autonomy and HITL gates:** delegate end-to-end execution or require human checks at selected task boundaries.
- **Live cockpit:** inspect reasoning, tool calls, edits, checks, files, and diffs while agents work.
- **Worktree parallelism:** task-scoped source worktrees keep concurrent branches separate.
- **Local-first, git-synced state:** task state lives in versioned files, with no database, cloud storage, or telemetry. Agent providers and Git hosts remain external services; see the [product/data-trust overview](docs/product-overview.md).

Built with Tauri 2, React 19, TypeScript, Redux Toolkit, Vite, and Rust. Agent sessions use Pi RPC, not an embedded terminal. See the [component diagram](docs/components-overview.md) for system responsibilities and boundaries.

## Install and connect a workspace

Most operators **do not need this source repo**. Follow [normal operator setup](SETUP.md#normal-operator-setup): download the unified PKG from [GitHub Releases](https://github.com/eye1/pivan/releases/latest), verify its published SHA-256 before opening it, then select or clone a compatible workspace in startup setup. Follow the release's signing/notarization caveat; credentials, provider authentication, and model selection remain operator-owned.

The installer places the app at `/Applications/Pivan.app`, the versioned harness runtime under `/Library/Pivan/harness`, and its launcher at `/usr/local/bin/pivan-harness`. GUI RPC uses bundled Pi; optional system Pi is not installed by the installer. [SETUP.md](SETUP.md) owns prerequisites, repair, and interactive setup instructions.

Pivan source and the harness/control workspace are separate repositories. The workspace owns `epics/`, task artifacts, skills, and operational sync. Primary source clones and task worktrees live under the app-owned Application Support roots; see [contributor setup and topology](SETUP.md#gui-contributor-setup) for paths and explicit overrides. Production uses the remembered startup workspace selection; `PIVAN_WORKSPACE_ROOT` is a dev/test fallback, not production discovery. Existing nested clones are not migrated automatically.

## Contribute safely

Start with [GUI contributor setup](SETUP.md#gui-contributor-setup). Agents use the compact [agent quickstart](docs/pivan-overview.md), then the task's applicable execution packet and only relevant specialized guides.

Repo changes belong on a task-scoped feature worktree and PR, never a direct push to a protected/base branch. The [task workflow](docs/agent-task-workflow.md) owns source setup, dependency preparation, validation, smoke, publication, and cleanup:

- Synchronize with `origin/main` before final change-aware local validation; [CI](.github/workflows/ci.yaml) defines remote guardrails.
- Record final smoke: visual changes need inspected screenshot evidence and PR assets; docs-only/non-visual changes need a reason plus stronger textual evidence.
- Decide [release-note impact](docs/release-notes.md#close-time-checklist-for-agents) before close; public docs and operator-facing changes require a [task-prefixed fragment](release-notes/README.md).
- Respect task/HITL, failed-check, review, conflict, protection, and deploy/release gates. Registered hosted CI is asynchronous by default, not permission to bypass a refusal or claim an open PR complete.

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
| Worktrees, validation, smoke, PRs, cleanup                    | [Task workflow](docs/agent-task-workflow.md)                   |
| Redux/state boundaries, backpressure, opt-in perf tracing     | [State architecture](docs/state-architecture.md)               |
| Pi RPC, watcher, and native-git event contracts               | [Integration event sources](docs/integration-event-sources.md) |
| Bridge, screenshots, performance/memory diagnostics           | [Dev bridge](docs/dev-bridge.md)                               |
| Blank windows, HMR storms, cursor jumps, stale ports          | [Gotchas](docs/gotchas.md)                                     |
| Release-note fragments and release cuts                       | [Release-note workflow](docs/release-notes.md)                 |
