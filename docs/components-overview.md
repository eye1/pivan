# Pivan — System Components

Pivan combines **application automation**, **Pi agent execution**, and **shared operational capabilities** over versioned files. The app and the agent can call the same Python/Bash helpers and Git tools; they differ in what initiates the operation and which workflow owns its effects. Pi is the local agent runtime, not the LLM: the configured model provider is a separate endpoint. For the operator experience, start with the [product overview](product-overview.md).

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
    cli <-->|"CI / delegated merge"| host
```

Arrows label principal interactions, not every possible call. The dotted link highlights source refresh without recursive source-file watching. The source-repository node includes local Git working copies and the Git/gh operations performed against them, not a separate always-running service. Pi's file tools can also read/edit workspace files directly; the CLI path highlights structured operational updates.

## Responsibilities

| Component                                      | Responsibility and boundary                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desktop UI**                                 | React surfaces let the operator select tasks, set gates, steer Pi sessions, edit files, and inspect activity/diffs. User gestures own UI intent; incoming runtime events do not open or retarget views.                                                                                                                      |
| **Orchestration and state**                    | Redux slices hold frontend facts and preferences; selectors derive views; thunks/listeners coordinate task launches, file refresh, session activity, and checks through typed services. This is not the agent/model execution loop or the durable task store.                                                                |
| **Rust backend**                               | Tauri command domains perform native filesystem, repository, process, and metadata operations. Rust starts and communicates with Pi, translates its activity into Tauri events, watches eligible filesystem paths, and runs native workspace sync and check/observer helpers.                                                |
| **Pi agent runtime**                           | A local subprocess runs `pi --mode rpc`, using Pivan's bundled Pi package by default with an external Node runtime. Pi handles model interaction and tool execution (including Bash), returns streamed activity over RPC, and retains session history locally. It is neither an embedded terminal nor the operational CLI.   |
| **Installed `pivan-harness` CLI**              | Pivan's packaged command/runtime implementation owns deterministic task-state, validation, worktree, PR, bootstrap, and hygiene helpers. Agents invoke it from Bash; native app checks/remote-CI observation also call helpers. It does not replace Pi or own GUI selection.                                                 |
| **Workspace files**                            | The control checkout owns policy, skills, repo catalogs, epics, and canonical task `plan.md`, `checklist.md`, and `trace.md`, plus optional Kanban metadata. These files retain task truth across sessions; Kanban metadata records operational state rather than replacing the task contract. No task database is required. |
| **Source Git repositories and task worktrees** | Primary clones live outside the control workspace; task-scoped worktrees isolate reviewed deliverables on feature branches. Git records changes; Git/gh and harness helpers support push, PR, and check workflows. Native diff/status inspection does not grant source auto-commit authority.                                |
| **Model providers**                            | The configured model endpoint receives requests/context and returns model output to Pi. Provider location, authentication, and data handling depend on configuration; local-first does not mean model work is necessarily offline.                                                                                           |
| **Git hosting, PRs, and hosted CI**            | Configured remotes retain pushed content; GitHub/gh workflows supply PR review, merge, and hosted-check evidence. Task-linked remote CI observation is distinct from local validation and never implies pending checks have passed.                                                                                          |

## Interfaces and operation ownership

The separation is **caller → supported command → explicit effects**, not two copies of the scripts. These are the current paths; sharing an executable does not make its callers interchangeable.

| Initiator / operation        | Current interface                                                                                                                       | Effects and ownership                                                                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App → Pi session             | Rust subprocess management and JSONL RPC commands/events; frontend access through typed Tauri services                                  | App owns session transport and UI projections; Pi owns model/tool execution. A tool call is agent activity, not an app scheduler action.                                                                                                       |
| App → local harness Check    | `pivan-harness validate-harness`; exit status and bounded diagnostics                                                                   | App schedules the check and projects results. Its invocation permits generated-progress repair, so this check is not strictly read-only.                                                                                                       |
| App → hosted-CI observer     | `pivan-harness kanban-remote-ci observe`; structured JSON result                                                                        | Ordinary observation queries registered remote runs and updates local task-linked evidence without dispatching CI. The same command also handles explicitly registered merge-pending requests; that separate mutation path is described below. |
| App → native workspace sync  | Native Rust Git commands, not the Pi agent loop                                                                                         | Syncs eligible control-workspace paths when enabled and safe; excludes external source worktrees.                                                                                                                                              |
| Agent → task/source delivery | Bash calls to named `pivan-harness` commands such as `task-source-setup`, `task-pr`, and `task-finalize`, plus Git/gh and project tools | The active task/run contract governs mutations, checks, PR delivery and allowed merge. CLI helpers implement deterministic procedures; the model does not become the policy authority.                                                         |

Both paths can ultimately execute Python, Git, or gh. Named CLI commands are the normal stable entry points; Python/Bash files are implementation details, not separate app-versus-agent APIs. Current result contracts vary: a successful process exit, a structured result, and a completed remote check are different evidence. There is **no claim of one universal JSON API or a new capability sandbox**.

**Handoff matters more than tool exclusivity.** A task can record `runner-merge-pending` when an otherwise permitted merge is refused for pending required checks. For an active request marked `merge-pending`, the observer enters a mutation path: it reads PR/check state, retains pending checks or records failures, otherwise attempts an ordinary `gh pr merge --squash`. It confirms merged metadata before enrolling base-branch CI. Thus app-scheduled helper execution can mutate GitHub too; calling the command an observer does not make every mode read-only. The handoff marker itself is not merge evidence, and shared executables do not enforce exclusive ownership between app and agent. The active run contract must authorize delegation; preserve the PR/head identity, gate, and next owner rather than independently retrying the same mutation. See the [task workflow](agent-task-workflow.md#pr-and-close-readiness).

For future interface changes, prefer structured app-consumable results, bounded execution, explicit errors/side effects, and idempotent retries where appropriate. This is design guidance, not functionality implemented by this documentation change.

## Runtime dependencies and delivery

The chart groups operational capabilities to avoid a node for every executable. **Bundled in the app**, **provisioned by the installer**, and **required on the machine** are different delivery contracts:

| Delivery                            | Components                                                                                                              | Consumer / boundary                                                                                                                                                                                    |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Bundled app payload                 | Pinned Pi package alongside the native app and frontend assets                                                          | The backend launches this Pi by default; a separately installed system Pi is optional for explicit development/testing. Bundling Pi does not bundle its Node interpreter.                              |
| Installer-owned operational runtime | `pivan-harness` launcher/runtime and Pivan-managed Python environment, including pinned helper/test dependencies        | Native helper calls and agent CLI calls share the installed runtime. Pivan-owned helpers select managed Python explicitly; a project's Python environment does not replace it.                         |
| Managed external tools              | Git and gh, selected through managed Homebrew-backed entrypoints with compatible installed fallback                     | Shared selection/minimum policy applies to native operations, packaged helpers, and Pi Bash. These are not binaries embedded in the app. gh is needed for GitHub-specific workflows.                   |
| External JavaScript runtime         | Node; npm for dependency/setup and contributor workflows                                                                | Bundled Pi requires external Node. Installer prerequisite setup can assist provision; Node/npm are not bundled app payload.                                                                            |
| Project/operator prerequisites      | Repository-specific compilers, SDKs, package tools and project environments; Git/provider credentials and configuration | Depend on the selected project and services. Rust/Cargo is needed to build Pivan, not merely to use the installed desktop app. Credentials remain operator-owned and are not installed with the tools. |

**Readiness checks verify; installation or explicit repair provisions.** Normal startup checks do not silently install/update these tools. Installing the app bundle alone is not equivalent to provisioning its operational runtime. For exact versions, paths, repair, and authentication steps, use [Setup](../SETUP.md#normal-operator-setup) and the [harness runtime guide](pivan-harness-cli.md#canonical-package-layout), rather than version pins in this map.

## Boundaries to keep visible

- **Native I/O is not agent orchestration.** Frontend services wrap Tauri `invoke()` and event subscriptions. Rust owns the subprocess/OS boundary; Pi owns the agent loop. The installed CLI owns operational procedures, while workspace policy and the active task/run contract determine what work is authorized.
- **Files persist; views project.** Task artifacts are versioned workspace files. File-watcher events refresh relevant task artifacts, clean editor tabs, and summaries. Incoming events write domain/session facts; user actions still own selection, active tabs, and Cockpit visibility. Pi transcripts are separate local session history, not substitutes for task files.
- **Watching is scoped.** The selected workspace is watched recursively. Repository/worktree roots are listing roots with narrow Git-metadata watches, not recursive source-file watches. Source Git/Diff views use opening, focus, and explicit refresh as well as metadata events; the on-demand Sources browser has its own explicit refresh lifecycle.
- **There are two Git flows.** Native workspace sync persists eligible control/operational paths when enabled and safe. It excludes external source clones/worktrees and is enabled by default in production, disabled by default in dev. Source deliverables instead use task branches, validation, and reviewed PR delivery under task/repo gates; a workspace sync does not commit, approve, or merge those changes.
- **Local-first is not network-free.** Files and processes have local owners, but model requests may send context to configured providers, and Git/gh operations send content or query metadata at configured hosts. The diagram's external boundary is intentional; it is not a claim that all context stays on the machine.

## Deeper references

- [Agent quickstart](pivan-overview.md) — execution entry point and read-on-demand routing.
- [Codebase guide](agent-codebase-guide.md) — source directories, surfaces, and ownership rules.
- [State architecture](state-architecture.md) — Redux ownership and UI-intent/event-fact separation.
- [Integration event sources](integration-event-sources.md) — exact RPC, watcher, and native-sync contracts; removed PTY/HTTP ingestion paths.
- [Harness CLI](pivan-harness-cli.md) — installed runtime, commands, and implementation ownership.
- [Task workflow](agent-task-workflow.md) — worktrees, validation, smoke, PR delivery, and close gates.
- [Sources browser](sources-browser.md) — on-demand source-file browsing and refresh boundaries.
