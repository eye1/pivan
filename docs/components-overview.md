# Pivan — System Components

Pivan is a desktop app, an agent runtime and a command-line tool working over plain files on your Mac. This page shows how they fit together. The first part is for anyone; the [second part](#reference-for-agents-and-contributors) is the detailed contract for agents and contributors. Start with the [product overview](product-overview.md) for what Pivan is for.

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
    cli -->|"creates and removes"| code
    cli -->|"keeps task state"| files
    app -->|"shows and watches"| files
    pi <-->|"prompts and replies"| model
    cli <-->|"push, pull requests, CI"| host
```

The picture is simplified. Two things it leaves out: the agent edits and tests the code in the source worktrees directly, and the app automatically syncs eligible workspace changes.

| Part              | What it is                                                                                                           |
| ----------------- | -------------------------------------------------------------------------------------------------------------------- |
| You               | Set the goal, answer the questions that need a human, and accept the result                                          |
| Pivan app         | The desktop window: Kanban board, Cockpit, editor and diffs. It also runs background jobs that watch CI and clean up |
| Pi agent runtime  | Runs each agent session: sends the conversation to the model and carries out the tool calls the model asks for       |
| pivan-harness CLI | The repeatable procedures: task state, worktrees, pull requests, waiting for CI and merging                          |
| Source worktrees  | A separate working copy of your code for each task, cut from a primary clone of the repository                       |
| Workspace files   | Plans, checklists and traces as Markdown and JSON, in a Git repository you own                                       |
| Model provider    | The service that runs the model you signed in to                                                                     |
| GitHub            | Hosts the repositories, pull requests and CI                                                                         |

## What leaves your Mac

- **To the model provider:** the context each session sends, which includes the code and task files the agent reads.
- **To GitHub:** what you push, and the pull requests and CI that follow. Pivan also [syncs eligible changes](watcher-native-sync.md#native-git-sync) in the selected workspace repository.
- **Nothing else.** Pivan has no account, no server and no telemetry.

Local does not mean offline: a session needs its model provider. Delivering through GitHub pull requests is the default and preferred flow, but it is not enforced: a project can stay in local Git.

## Reference for agents and contributors

_The rest of this page is the working contract for agent sessions and contributors. It is written to be exact, not easy._

App and agent share tools, not initiation/authority: **caller → supported contract → explicit effects**. Pi is the local runtime; the model provider is a separate endpoint. Inside the app, the desktop UI, Redux orchestration and the Rust backend are separate owners; the map above draws them as one box. Pi may edit workspace files directly; the CLI owns structured updates. Source repositories are working copies/Git operations, not a daemon.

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

## LLM–harness responsibility balance

Read this core and the [responsibility matrix](#responsibility-matrix) for ownership
changes. [Collaboration](#collaboration-loop) describes the feedback procedure;
[worked examples](#worked-responsibility-examples) resolve common boundary mistakes;
[design heuristics](#design-heuristics-enough-structure-not-overreach) guide new mechanics.
Select those supporting sections when the affected design or uncertainty calls for them.

**The operator directs; the LLM exercises engineering judgment; Pivan manages execution and state; tools/providers report observed facts and enforce their own external constraints.** Stable operational contracts make work inspectable without turning the harness into a second engineering decision-maker.

Here, **LLM session** means the model working through Pi's local model/tool loop: the provider returns model responses, while Pi executes local tools. **Harness** is shorthand for cooperating owners, not one all-powerful process: the CLI implements supported helper procedures; the app owns orchestration and UI projection. The session interprets current operator intent and task/workspace/run guidance. Saved controls govern their named effects until explicitly changed through supported paths; generated prompts and observations are not consent.

When proposing automation, distinguish observed effects from the session’s diagnosis and proposed remedy. A repeatable procedure can justify a helper without making it mandatory. Use [pragmatic-engineering](../src-tauri/harness-skills/.agents/skills/pragmatic-engineering/SKILL.md#when-to-automate-and-when-to-keep-ai-judgment) to weigh alternatives and identify which guarantees require enforcement.

This is the current **source contract**. [Completion compatibility](terminal-evidence.md#attributed-completion) and [operation controls](app-operations.md#wire-contract-v1) own their detailed boundaries; [runtime delivery](#runtime-dependencies-and-delivery) distinguishes source changes from installed capability.

## Responsibility matrix

| Responsibility                                                  | Primary owner and handoff                                                                                                                              | Boundary                                                                                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| Goals, scope, authority and human gates                         | Operator sets intent and selects autonomy/HITL gates; the session interprets current guidance and records supported control changes                    | Only the operator can grant [scoped session authority](session-event-workflows.md#act-as-operator); model judgment, generated prompts and artifacts cannot expand it                    |
| Interpretation, creative problem-solving and goal decomposition | LLM session reads context, proposes a plan and produces work                                                                                           | Guidance constrains outcomes and safety, not every reasoning step or implementation choice                                     |
| Evidence interpretation and adaptive execution                  | LLM session selects validation, judges coverage, freshness, adequacy and limitations, diagnoses failures and corrects its approach                     | Tools/providers own actual results; optional reports validate their own input, never certify ordinary work                     |
| Canonical task-state mechanics                                  | Workspace files persist plan/checklist/trace and operational Kanban state; session maintains meaning, CLI helpers validate/update supported structures | Session history aids investigation but never substitutes for durable task truth                                                |
| Structural validity for UI consumption                          | CLI checklist verifier checks the format; the app parser projects sections, phases and checkbox state                                                  | Parseable, schema-valid state does not prove that work is correct or meaningfully complete                                     |
| Repeatable operational procedures                               | Installed CLI owns supported task-state, worktree, PR and lifecycle helpers; agent or app initiates under its own authority                            | Model supplies task-specific inputs and interprets results rather than repeatedly improvising stable mechanics                 |
| Execution safety and narrowly delegated effects                 | Pivan checks target identity, representation, writer/worker exclusion, Stop/Pause, resource safety and exact controls for its own unattended effects   | No general prose-policy or engineering-evidence tribunal; provider restrictions and session delivery duties remain independent |
| Attributed lifecycle and independent observations               | Operator/authorized session judges completion; finalizer persists it; app projects lifecycle, worker state and provider facts separately               | Done, structural validity and percentage certify neither tests nor PR merge and grant no follow-on effect                      |
| Operator-facing projection                                      | App orchestration/parser/selectors expose file, session and operation facts in the UI                                                                  | Runtime facts do not acquire operator selection/tab/Cockpit intent                                                             |

## Collaboration loop

1. **Interpret and produce:** the session reads operator intent, policy and canonical task files, then chooses an approach, executes authorized work and records current state/evidence.
2. **Check and perform:** supported harness procedures validate structures or carry out stable operations with explicit inputs/effects; app callers retain their separate operation contract.
3. **Return actionable feedback:** diagnostics, structured results and external check facts identify what passed, failed or remains unknown. Process exit, domain result and remote completion are separate facts.
4. **Correct or adapt:** the session interprets that feedback, repairs state/work or changes its hypothesis within scope; ambiguous intent or a preserved human/safety gate goes back to the operator.
5. **Persist and project:** canonical artifacts retain the outcome and next action; app refresh/parsing projects those facts for inspection. Continue from durable state, not only the transcript.

Repeatable procedures make inputs, effects and failures consistent; they do not guarantee GitHub/network/filesystem outcomes, remove I/O or concurrency failures, or make model results deterministic. Reconcile uncertain effects before deciding what to do next.

## Worked responsibility examples

- **Valid checklist versus meaningful completion:** the session records phases and truthful evidence; `checklist verify` checks the canonical format, and the app parser displays the structured items. A valid checklist with every box checked can still describe an incorrect implementation or missing acceptance evidence. The operator or authorized session compares work/results with the goal and owns the attributed completion judgment. The finalizer checks identity, representation and writer ownership, not evidence adequacy; Done preserves failed/open observations and grants no follow-on action. Handoff: authored state → structural diagnostics/projection → semantic/evidence review and correction, not “valid means finished.”
- **Creative implementation versus repeatable delivery:** the session chooses a design, writes the change and selects sufficient validation. Supported worktree/PR helpers implement isolation, repository metadata and publication mechanics; Git/hosting supply actual branch/PR/check facts. The session supplies reviewed inputs and interprets those outcomes under task authority. Handoff: solution and evidence → supported delivery procedure → verified result. A created PR is neither approval nor proof of correctness.
- **Authorized repair versus delivery restrictions:** the session forms hypotheses, gathers diagnostics and repairs within scope while preserving original failed results. Failed validation, an open PR or a past interruption does not globally veto explicitly authorized analysis/repair/Resume. Local validation/smoke and applicable human/provider gates still constrain delivery; native target/worker exclusion and current Stop/Pause still constrain execution. Handoff: diagnostic evidence → truthful state → continued authorized work or the exact action-specific gate. Neither a lane move nor Done manufactures consent.
- **Launch target versus packet quality:** readiness binds the canonical directory and safely consumed files, not evidence adequacy, editorial completeness or generated progress. Missing optional packet material may be the authorized repair work. Native request provenance, active creation/worker exclusion and exact successor consent remain independent; readiness is not Start permission.

## Design heuristics: enough structure, not overreach

- Keep **open-ended reasoning with the session**: interpretation, design trade-offs and uncertain diagnosis need context and adaptation. Do not encode them as exhaustive scripts or prescribe a single solution strategy merely to make execution look orderly.
- Put **stable mechanics behind supported helpers** when inputs, effects and failure contracts are repeatable. Do not make the model rediscover worktree setup, canonical formatting or PR plumbing on every task.
- Use **minimum useful structure** for persistence, UI interoperability, actionable feedback and approved safety boundaries. A parser checks representation; tests, smoke, acceptance evidence and applicable review establish confidence in the result. Neither kind replaces the other.
- Preserve **authority and owner boundaries**: guidance supports capable execution, but does not grant new tool/launch/merge/close powers. Exact commands and gate semantics remain in the [CLI](pivan-harness-cli.md), [app operation contract](app-operations.md) and [development/testing](development-testing.md), with task/workspace/run policy authoritative.

## Interfaces and operation ownership

The [app operation contract](app-operations.md) owns the full effect/lifecycle/compatibility matrix. App callers use versioned JSON; agents retain task CLI commands.

| Initiator             | Contract and effects                                                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App → Pi              | Rust subprocess + JSONL RPC via typed Tauri services; app owns transport/projection, Pi owns tools/model. Tool activity is not scheduler activity                                                                           |
| App → local Check     | `pivan-harness app`: `workspace.check-and-repair`; app schedules/projects it. Generated-progress repair is permitted: **not read-only**                                                                                     |
| App → hosted observer | `remote-ci.observe` queries registered runs and persists observations, never merges/dispatches CI. Unattended merge execution is retired; old requests refuse with no effects                                               |
| App → workspace sync  | Native Rust Git, not the agent loop; only eligible safe control paths, never external source worktrees                                                                                                                      |
| Agent → delivery      | Bash `task-source-setup`, `task-pr`, `task-ci-wait`, `task-pr-merge`, `task-finalize`, Git/gh/project tools under operator/task/run authority; helpers implement mechanics, session interprets guidance and judges delivery |

Both adapters share packaged Python/Bash and managed Git/gh. Native callers never select private scripts/agent commands. The app allowlist is **not a capability sandbox**. Process success, structured result and completed remote check are distinct evidence.

Delivery merges in the **foreground**: the session waits for CI with `task-ci-wait` and merges with `task-pr-merge`, which checks the exact head commit against fresh provider evidence. Persisted `merge-pending` and legacy delegation records are **not a grant**; they stay readable as inert history, without controls. CI observation, reports, worker outcomes and Done grant nothing.

Both app and legacy CLI observation are fact-only. Confirmed merge enrolls base CI; interrupted mutation requires provider reconciliation, not blind retry. Ordinary authorized **foreground LLM delivery** still follows task/run instructions and checked-merge gates without a new consent ceremony. See [merge compatibility](monitoring-workflows.md#exact-revocable-unattended-merge) and [PR/CI outcomes](cli/source.md#task-pr-selection-and-remote-ci-outcomes).

## Runtime dependencies and delivery

| Delivery                                                                          | Consumer boundary                                                                                                                                                                               |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundled app/native/frontend + pinned Pi + pinned Node                             | Backend defaults to bundled Pi and always runs it on the app's bundled Node (never PATH or known locations); system Pi is explicit dev/test only. See [bundled Node](installer.md#bundled-node) |
| Installer-owned launcher/harness + managed Python/pinned helper/test dependencies | Shared agent/app runtime; owned helpers explicitly select managed Python, never a project environment replacement                                                                               |
| Managed external Git/gh                                                           | Homebrew-backed entrypoints with compatible fallback, common minimum/selection across native/helpers/Pi Bash; not embedded binaries. gh serves GitHub workflows                                 |
| Project/operator prerequisites                                                    | SDKs/compilers/tools/environments and provider/Git credentials depend on project. Rust/Cargo builds Pivan, not normal installed use; credentials are not installed                              |

Readiness verifies; installation/explicit repair provisions. Startup never silently installs/updates tools. App-bundle installation alone does not provision the operational runtime. The [installer reference](installer.md) and [runtime layout](cli/runtime.md#canonical-package-layout) own versions, paths, repair and authentication.

Source delivery does not establish installed capability or end-to-end behavioral
verification. Use matching app/runtime/guidance; old or mixed participants may still
refuse affected operations. Release, install, operator-app restart, rollout and
cleanup need their own authority; source delivery grants none of them or a
historical-task rewrite. Report incompatible refusals rather than patching installed
bytes or bypassing controls. [Bundled guidance adoption](bundled-harness-skills.md) covers skill and
prompt generations specifically.

## Boundaries to keep visible

- **Native I/O ≠ agent orchestration:** typed frontend invokes/subscriptions → Rust OS/process boundary; Pi owns agent loop, CLI procedures, workspace/task/run policy authority.
- **Files persist; views project:** watchers refresh artifacts/tabs/summaries; incoming events write domain/session facts, user actions own selection/tabs/Cockpit. Pi transcripts never replace task files.
- **Scoped watching:** workspace recursive; repo/worktree roots are listings plus narrow Git metadata, not recursive source watching. Source Git/Diff refresh on open/focus/explicit refresh/metadata; Sources browser has its own explicit lifecycle.
- **Two Git flows:** native sync persists eligible safe control state (off by default on a fresh installation, an upgrade keeps an earlier On; dev builds need a separate opt-in), excluding external clones/worktrees. Source branches require validation/reviewed PRs; sync never commits/approves/merges them.
- **Local-first ≠ network-free:** model context may reach configured providers; Git/gh sends content/queries hosts. Remote hosts and providers are intentional, not an all-local-context claim.

## Deeper references

- [Source guide](pivan-overview.md): execution entry/routing.
- [Codebase](agent-codebase-guide.md): directories, surfaces, ownership.
- [State](state-architecture.md): Redux and intent/fact separation.
- [Events](integration-event-sources.md): entry and Pi RPC, with [guided publication](guided-publication-events.md) and [watcher/native sync](watcher-native-sync.md); removed PTY/HTTP paths.
- [Harness CLI](pivan-harness-cli.md): installed implementation/commands.
- [Development/testing](development-testing.md): preparation, validation and contributor PRs; [CI infrastructure](ci-infrastructure.md) for CI internals.
- [Dev bridge](dev-bridge.md): launch, fixture isolation, captures and smoke.
- [Sources browser](sources-browser.md): on-demand browsing/refresh.
