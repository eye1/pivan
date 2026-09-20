# Pivan — System Components

Pivan combines a local desktop operator interface, an agent runtime, operational helpers, and versioned files. This map shows the main responsibilities and interactions—not every module or a prescribed execution sequence. For the operator experience, start with the [product overview](product-overview.md).

## Component map

```mermaid
flowchart TB
    subgraph local["Operator machine"]
        subgraph desktop["Pivan desktop app"]
            ui["Desktop UI<br/>Kanban, Cockpit, editor, diffs"]
            state["Orchestration and state<br/>Redux, thunks, listeners"]
            native["Rust backend<br/>Tauri commands and events"]
            ui <-->|"user actions / derived views"| state
            state <-->|"typed invoke / Tauri events"| native
        end
        pi["Pi agent runtime<br/>local RPC subprocess"]
        cli["Installed pivan-harness CLI<br/>operational helpers"]
        workspace[("Workspace files<br/>policy, epics, task state")]
        source[("Source Git repositories<br/>primary clones and task worktrees")]

        native <-->|"JSONL stdin / stdout"| pi
        native -->|"checks and observer helpers"| cli
        pi -->|"Bash helper calls"| cli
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
    cli <-->|"remote CI observation"| host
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
