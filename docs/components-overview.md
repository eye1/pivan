# Pivan — System components

For the operator experience, start with the [product overview](product-overview.md). This page owns the system map, responsibility boundaries and where effects run. For changes to those boundaries, read the [contributor reference](#reference-for-agents-and-contributors).

## Component map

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
    cli -->|"allocates"| code
    app -->|"schedules expiry"| code
    cli -->|"updates structured state"| files
    app -->|"shows and watches"| files
    pi <-->|"prompts and replies"| model
    cli <-->|"push, pull requests, CI"| host
```

The agent edits and tests files directly in the task's worktree, an isolated checkout of a primary clone. The diagram omits the app's separate sync of [eligible selected-workspace state](watcher-native-sync.md#native-git-sync).

## What leaves your Mac

- **To model providers:** the context each session sends, which can include code, task files and tool results.
- **To configured Git remotes:** the content you push or allow to sync. GitHub also receives queries and delivery actions for PRs and CI.

Pivan does not require a Pivan account, operate a service or send usage telemetry. Local execution does not imply offline inference. See [runtime dependencies](#runtime-dependencies-and-delivery) for installed and operator-supplied pieces.

## Reference for agents and contributors

App and agent share tools, not initiation or authority: follow **caller → supported contract → explicit effects**. Pi executes the local model/tool loop; a remote provider supplies model responses. A Git checkout is a working copy, not a daemon.

## Responsibilities

- **UI and Redux:** React 19, TypeScript, Redux Toolkit and Vite. Operator actions own selection, tabs, Cockpit and gate choices; Redux coordinates facts/preferences, selectors, thunks/listeners and typed services, not the agent loop or durable task truth. [State architecture](state-architecture.md) owns intent versus observations.
- **Native app:** Tauri 2 and Rust own filesystem, process, Pi transport, watcher/sync and typed app-operation effects. [Backend architecture](backend-architecture.md) owns dependency direction, composition and protected seams.
- **Pi:** `pi --mode rpc` owns local tool/Bash execution and retained history, not an embedded terminal, policy authority or the CLI.
- **Operational CLI:** `pivan-harness` owns structured task-state, checks, worktrees, PR and lifecycle routines, called separately by agent and app. It has no GUI selection intent.
- **Workspace and source:** canonical task/policy files are the durable state; external clones/worktrees hold the source deliverables. Read-only inspection grants no source write or delivery authority. Providers and Git hosts own their observable results and constraints.

## LLM–harness responsibility balance

The operator directs, the model exercises engineering judgment, and Pivan manages execution and state. External tools report facts and enforce their own constraints. **Harness** means the cooperating app and CLI, not a second decision-maker. A session interprets current task/workspace/run guidance; saved controls bind their named effects until explicitly changed. Generated prompts, reports and observations are not consent.

Read the [matrix](#responsibility-matrix) and [examples](#worked-responsibility-examples) when an ownership seam is unclear. For new automation, distinguish observed effects from diagnosis and proposed remedy. A repeatable procedure can justify a helper without making it mandatory; use the [automation heuristics](#design-heuristics-enough-structure-not-overreach).

## Responsibility matrix

| Responsibility          | Owner and boundary                                                                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intent, scope and gates | Operator authorizes [named effects](session-event-workflows.md#act-as-operator); model judgment cannot expand them.                                                  |
| Design and evidence     | Session chooses a plan, tests and smoke, diagnoses failure, and judges adequacy/freshness; tools and providers own results.                                          |
| Durable state           | Session records meaning; workspace files persist it; CLI validates/updates structure; app parses and projects it. Transcript is secondary.                           |
| Stable procedure        | CLI implements task-state/worktree/PR/lifecycle mechanics; caller supplies exact reviewed inputs under its authority.                                                |
| Safety                  | Pivan checks representation, target and action-specific ownership/Stop/Pause/resource constraints; there is no general prose or engineering tribunal.                |
| Completion              | Authorized operator/session judges delivery; [finalizer](terminal-evidence.md#attributed-completion) writes lifecycle and app preserves independent worker/CI facts. |

## Collaboration loop

Read durable state and operator intent, do the work, use the supported mechanics, then interpret diagnostics and record conclusions at their owner. Correct within scope; send a real gate or unclear decision back to the operator. Persist outcomes and next work so another session can resume. Separate process exit, domain result and remote outcome; stable inputs and contracts do not guarantee network, filesystem or provider success. Reconcile uncertain effects before retrying or claiming completion.

## Worked responsibility examples

- **Valid checklist, incomplete work.** `checklist verify` can pass and the UI can show all checkboxes while the implementation is wrong or acceptance evidence is missing. The finalizer checks canonical identity, representation and writer ownership, not adequacy. Review the work before an attributed Done; failed/open observations stay visible and grant nothing.
- **Creative implementation, routine delivery.** The session chooses a design and sufficient validation; worktree/PR helpers perform isolation and publication against supplied inputs; Git/hosting reports the actual outcome. Opening a PR is neither approval nor correctness evidence.
- **Authorized repair while delivery is blocked.** A failed check, open PR or interrupted worker does not universally veto investigation or explicit continuation. Validation/smoke and human/provider gates still bind delivery; native exclusion and current Stop/Pause still bind execution. A lane change does not waive either.
- **Ready target, incomplete packet.** Readiness proves the canonical directory and consumed file representation. An optional missing packet file can be the authorized repair. Native provenance, creator/worker exclusions and successor consent remain separate; readiness never grants Start.

## Design heuristics: enough structure, not overreach

Use minimum structure to express mechanical invariants and return actionable failures. Keep judgment and uncertain diagnosis with the session. Put recurring fixed procedures behind helpers rather than a longer prompt; do not make a helper mandatory merely because it exists. [Pragmatic engineering](../src-tauri/harness-skills/.agents/skills/pragmatic-engineering/SKILL.md#when-to-automate-and-when-to-keep-ai-judgment) covers when automation would trade away useful judgment. Use the actual policy owners for authority, not a component label.

## Interfaces and operation ownership

[App operations](app-operations.md#wire-contract-v1) owns the versioned allowlist and exact effects; it is not a capability sandbox. Native callers do not select private scripts or agent commands. Read boundaries before modifying an adapter:

- **App → Pi:** typed Tauri services around subprocess JSONL RPC. App owns transport and projection; tool activity is not a scheduler result. See [Pi event facts](integration-event-sources.md#pi-rpc-cockpit-events).
- **App → workspace/CI:** [Check and Repair](app-operations.md) may mutate generated progress; [native Git sync](watcher-native-sync.md#native-git-sync) admits only safe workspace control paths. [Hosted observation](monitoring-workflows.md#contracts-and-single-owners) reports/records external facts but has no executor or merge port.
- **Session → delivery:** [CLI/worktree and PR contracts](cli/source.md) and [task run policy](../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract) own explicit foreground CI and checked merge. [Legacy unattended merge history](monitoring-workflows.md#exact-revocable-unattended-merge) is inert, not approval; a confirmed merge may register separate verification of base CI. Interrupted effects require provider reconciliation, not replay.

## Runtime dependencies and delivery

| Delivery                                      | Consumer boundary                                                                                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App, pinned Pi and pinned Node                | Bundled Pi always uses [bundled Node](installer.md#bundled-node), never PATH. System Pi is explicit dev/test only.                                                             |
| Installed launcher/harness and managed Python | Agent and app share packaged Python/Bash procedures and pinned helper/test dependencies, not project interpreter substitutions.                                                |
| Managed Git/gh                                | Homebrew-backed external tools with compatible fallback and shared selection; not embedded. gh serves GitHub workflows.                                                        |
| Project and operator inputs                   | Project SDKs/compilers/environments and Git/provider credentials are separate; the installer does not install credentials. Rust/Cargo builds Pivan, not routine installed use. |

Readiness verifies; installation and authorized repair provision. Startup never silently installs or upgrades; an app bundle alone does not provision the operational runtime. [Installer](installer.md) and [package layout](cli/runtime.md#canonical-package-layout) own versions, paths and repair.

Source delivery does not prove installation or end-to-end behavior. Use matching app/runtime/guidance; old or mixed consumers may refuse. Release, install, operator-app restart, rollout and cleanup need their own authority. Report incompatible refusals rather than modifying installed bytes or bypassing controls. [Bundled guidance](bundled-harness-skills.md) owns prompt/skill generations and adoption.

## Boundaries to keep visible

[Watcher and sync routing](watcher-native-sync.md#file-watcher-artifact-and-git-metadata-refresh) owns recursive workspace versus shallow repo/worktree and narrow Git metadata observation. Source Git/Diff refresh on open/focus, explicit refresh or relevant metadata; [Sources](sources-browser.md) owns its on-demand lifecycle. Workspace sync is off on fresh installs, preserves the earlier On choice on upgrade and needs separate dev opt-in. It never writes external feature branches or approves their delivery. File events update observed facts, not operator navigation.

## Deeper references

[Source routing](pivan-overview.md) selects the codebase/state/event, backend, validation, dev bridge and CLI guides for the change. [Development/testing](development-testing.md#validation) owns the evidence recipe.
