# Pivan

**Kanban + Cockpit for Agentic Coding** — the local-first macOS **operator layer**, not an IDE, terminal or Jira. Guide task intake, select autonomy/human gates, watch agents and review code movement.

## What Pivan is

**Create Task → Set Gates → Agent Session → Cockpit → Review/Done.**

- Cards carry task context, workflow/run policy and evidence; delegate end-to-end or select HITL boundaries.
- Cockpit shows reasoning, tools, edits, checks, files and diffs; task worktrees isolate parallel branches.
- Versioned files hold git-synced state: no database, cloud storage or telemetry. Providers/Git hosts are external; see the [data-trust overview](docs/product-overview.md).

Built with Tauri 2, React 19, TypeScript, Redux Toolkit, Vite, and Rust. Agent sessions use Pi RPC, not an embedded terminal. See the [component diagram](docs/components-overview.md) for system responsibilities and boundaries.

## Install and connect a workspace

Most operators **do not need this source repo**. Follow [normal operator setup](SETUP.md#normal-operator-setup): download the unified PKG from [GitHub Releases](https://github.com/codexa-bh/pivan/releases/latest), verify its published SHA-256 before opening it, then select or clone a compatible workspace in startup setup. Follow the release's signing/notarization caveat; credentials, provider authentication, and model selection remain operator-owned.

The installer places the app at `/Applications/Pivan.app`, the versioned harness runtime under `/Library/Pivan/harness`, and its launcher at `/usr/local/bin/pivan-harness`. GUI RPC uses bundled Pi; optional system Pi is not installed by the installer. [SETUP.md](SETUP.md) owns prerequisites, repair, and interactive setup instructions.

Source and control workspace are separate repos; the workspace owns epics/tasks/skills/operational sync. [Contributor setup](SETUP.md#gui-contributor-setup) starts with an ordinary clone; app-managed paths are optional. Production uses remembered workspace selection, not the dev/test `PIVAN_WORKSPACE_ROOT` fallback. Nested clones are never auto-migrated.

## Contribute safely

Start with [GUI contributor setup](SETUP.md#gui-contributor-setup): ordinary clone,
development tools, feature branch. No Pivan installation, task packet, control
workspace or managed agent session is required to contribute.

[Development/testing](docs/development-testing.md) owns preparation, build/test
profiles, diagnostics and the [PR path](docs/development-testing.md#propose-a-change):
sync current main → review impact → sufficient validation/current smoke → commit,
push and PR. Never directly push protected/base branches or bypass failed checks.
Public-docs/operator impact needs a [release-note fragment](docs/release-notes.md#close-time-checklist-for-agents).

The [source guide](docs/pivan-overview.md) routes architecture and product contracts.
For app launch, compatible runtime fixtures, bridge and inspected local screenshots,
use [Dev bridge](docs/dev-bridge.md). Runtime fixture data is not a contributor task
system. Never commit/upload new smoke images; docs/nonvisual use justified N/A and
stronger text. Production install/restart and release are separate authorized actions.

If you choose Pivan-managed work, your workspace AGENTS, advertised skills and
current task/epic/run gates still apply; the [optional product routes](docs/pivan-overview.md#optional-managed-workflows)
document helpers without imposing them on standalone contributors.

## Releases

[Published release notes](RELEASE_NOTES.md) describe shipped changes. Maintainers use the [four-step release runbook](docs/release-notes.md#releaseversion-cut-runbook), which owns exact-source provenance, signing, packaging, publication, and lifecycle gates. The standard release requires the pinned **Codexa Pivan** app signature inside an **unsigned, non-notarized PKG**; no unsigned/ad-hoc app fallback. Release smoke is artifact-only: **never launch, quit, restart, or install the operator app, or open the installer, as part of a release**. A release request does not authorize protected-branch or failed-guardrail bypasses.

## Read on demand

Checklist and Kanban contracts ship with the bundled `rh-task` skill: [checklist schema](src-tauri/harness-skills/.agents/skills/rh-task/checklist-schema.md), [Kanban JSON schema](src-tauri/harness-skills/.agents/skills/rh-task/kanban-json-schema.md).

| Need                                                          | Guide                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------- |
| Install, prerequisites, contributor setup, migration cautions | [SETUP](SETUP.md)                                              |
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
