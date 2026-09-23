# Pivan — System Components

Pivan combines app automation, Pi agent execution and shared operational helpers over versioned files. App and agent share tools, not initiation/authority: **caller → supported contract → explicit effects**. Pi is the local runtime; the model provider is a separate endpoint. Start with the [product overview](product-overview.md) for the operator experience.

## Component map

```mermaid
flowchart TB
    subgraph local["Operator machine"]
        subgraph desktop["Application automation - Pivan desktop"]
            ui["Desktop UI<br/>Kanban, Cockpit, editor, diffs"]
            state["Orchestration and state<br/>Redux, thunks, listeners"]
            native["Rust backend<br/>Tauri commands and events"]
            ui <-->|"user actions / derived views"| state
            state <-->|"typed invoke / Tauri events"| native
        end
        subgraph agent["Agent execution"]
            pi["Pi agent runtime<br/>model loop and tools"]
        end
        subgraph shared["Shared operational capabilities"]
            cli["Installed pivan-harness CLI<br/>Python / Bash helpers"]
        end
        workspace[("Workspace files<br/>policy, epics, task state")]
        source[("Source Git repositories<br/>primary clones and task worktrees")]

        native <-->|"JSONL stdin / stdout"| pi
        native -->|"app-initiated helper calls"| cli
        pi -->|"agent-initiated CLI calls"| cli
        pi -->|"tools, tests, Git / gh"| source
        cli -->|"validate / update task state"| workspace
        cli -->|"worktree and PR helpers"| source
        native <-->|"file I/O / watcher refresh"| workspace
        native <-.->|"Git metadata / explicit refresh"| source
    end

    subgraph external["External integrations - when configured"]
        model["Model providers"]
        host["Git hosting, PRs and hosted CI"]
    end
    pi <-->|"model requests / responses"| model
    native <-->|"native workspace Git sync"| host
    source <-->|"source Git / gh delivery"| host
    cli -->|"CI / delegated merge"| host
```

Arrows show principal calls, not an exhaustive graph. Dotted source refresh does not mean recursive source watching. Source repositories are working copies/Git operations, not a daemon. Pi may edit workspace files directly; CLI arrows emphasize structured updates.

## Responsibilities

| Component                 | Owns / does not own                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Desktop UI                | Operator task/gate/session selection, files and activity/diffs; runtime events never open/retarget views                                   |
| Redux orchestration       | Facts/preferences, selectors, thunks/listeners and typed-service coordination; neither agent loop nor durable task store                   |
| Rust                      | Native filesystem/repo/process/metadata, Pi transport/events, scoped watchers, workspace sync and check/observer calls                     |
| Pi                        | Local `pi --mode rpc` model/tool/Bash loop and retained session history; neither embedded terminal nor operational CLI                     |
| Installed `pivan-harness` | Deterministic task-state, validation, worktree, PR, bootstrap/hygiene helpers used by agent and app; no GUI-selection authority            |
| Workspace files           | Policy, skills, catalogs, epics, canonical plan/checklist/trace and optional operational Kanban metadata; no task database                 |
| Source clones/worktrees   | External primaries and isolated feature deliverables; Git/gh push/PR/check flow, never source auto-commit authority from native inspection |
| Providers                 | Configured model endpoints/auth/data handling; local-first does not imply offline inference                                                |
| Git hosts/CI              | Pushed content, PR/review/merge/check evidence; pending hosted checks are not passed local validation                                      |

Rust dependencies point inward: native adapters/Tauri transport → capability application → domain. `lib.rs` composes state/plugins/registration; `transport.rs` maps wire contracts without framework types inward. Shared values import their domain owner. [Backend architecture](backend-architecture.md) owns exact inventory, outer-only justification and connected native/core evidence.

## Interfaces and operation ownership

The [app operation contract](app-operations.md) owns the full effect/lifecycle/compatibility matrix. App callers use versioned JSON; agents retain task CLI commands.

| Initiator             | Contract and effects                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App → Pi              | Rust subprocess + JSONL RPC via typed Tauri services; app owns transport/projection, Pi owns tools/model. Tool activity is not scheduler activity                                         |
| App → local Check     | `pivan-harness app`: `workspace.check-and-repair`; app schedules/projects it. Generated-progress repair is permitted: **not read-only**                                                   |
| App → hosted observer | `remote-ci.observe` queries registered runs and persists evidence, never merges/dispatches CI. Orchestration separately chooses `remote-ci.execute-delegation` for exact saved identities |
| App → workspace sync  | Native Rust Git, not the agent loop; only eligible safe control paths, never external source worktrees                                                                                    |
| Agent → delivery      | Bash `task-source-setup`, `task-pr`, `task-finalize`, Git/gh/project tools under task/run authority; helpers implement procedure, model does not define policy                            |

Both adapters share packaged Python/Bash and managed Git/gh. Native callers never select private scripts/agent commands. The app allowlist is **not a capability sandbox**. Process success, structured result and completed remote check are distinct evidence.

Persisted `merge-pending` delegates only an ordinary checked merge under current authority. Execution validates task/request/repo/PR/head identity, rechecks gates, serializes with legacy execution and uses `--match-head-commit`. Confirmed merge enrolls base CI; interrupted mutation requires reconciliation, not blind retry. Legacy agent `kanban-remote-ci observe` retains combined behavior through the same safety checks. See [close readiness](agent-task-workflow.md#pr-and-close-readiness).

## Runtime dependencies and delivery

| Delivery                                                                          | Consumer boundary                                                                                                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bundled app/native/frontend + pinned Pi                                           | Backend defaults to bundled Pi; system Pi is explicit dev/test only. Pi bundling does **not** bundle Node                                                          |
| Installer-owned launcher/harness + managed Python/pinned helper/test dependencies | Shared agent/app runtime; owned helpers explicitly select managed Python, never a project environment replacement                                                  |
| Managed external Git/gh                                                           | Homebrew-backed entrypoints with compatible fallback, common minimum/selection across native/helpers/Pi Bash; not embedded binaries. gh serves GitHub workflows    |
| External Node/npm                                                                 | Node runs Pi; npm serves dependency/setup/contributor work. Installer may assist provisioning, but neither is bundled app payload                                  |
| Project/operator prerequisites                                                    | SDKs/compilers/tools/environments and provider/Git credentials depend on project. Rust/Cargo builds Pivan, not normal installed use; credentials are not installed |

Readiness verifies; installation/explicit repair provisions. Startup never silently installs/updates tools. App-bundle installation alone does not provision the operational runtime. [Setup](../SETUP.md#normal-operator-setup) and [runtime layout](pivan-harness-cli.md#canonical-package-layout) own versions, paths, repair and authentication.

## Boundaries to keep visible

- **Native I/O ≠ agent orchestration:** typed frontend invokes/subscriptions → Rust OS/process boundary; Pi owns agent loop, CLI procedures, workspace/task/run policy authority.
- **Files persist; views project:** watchers refresh artifacts/tabs/summaries; incoming events write domain/session facts, user actions own selection/tabs/Cockpit. Pi transcripts never replace task files.
- **Scoped watching:** workspace recursive; repo/worktree roots are listings plus narrow Git metadata, not recursive source watching. Source Git/Diff refresh on open/focus/explicit refresh/metadata; Sources browser has its own explicit lifecycle.
- **Two Git flows:** native sync persists eligible safe control state (production default on, dev off), excluding external clones/worktrees. Source branches require validation/reviewed PRs; sync never commits/approves/merges them.
- **Local-first ≠ network-free:** model context may reach configured providers; Git/gh sends content/queries hosts. External nodes are intentional, not an all-local-context claim.

## Deeper references

- [Quickstart](pivan-overview.md): execution entry/routing.
- [Codebase](agent-codebase-guide.md): directories, surfaces, ownership.
- [State](state-architecture.md): Redux and intent/fact separation.
- [Events](integration-event-sources.md): RPC/watch/native sync; removed PTY/HTTP paths.
- [Harness CLI](pivan-harness-cli.md): installed implementation/commands.
- [Task workflow](agent-task-workflow.md): worktrees, validation, smoke, PR/close.
- [Sources browser](sources-browser.md): on-demand browsing/refresh.
