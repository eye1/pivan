# Kanban JSON schema v1

The packaged [`kanban.schema.json`](kanban.schema.json) is the authoritative current writer structural contract; resolve it with `pivan-harness docs path kanban.schema.json`. Each task stores active Kanban run state in its root `kanban.json` with `schemaVersion: 1`, rejects unknown fields, uses JSON-native null/boolean/number values, and nests branch/deploy/PR state under `repositories[]`. Existing records may omit the optional top-level `successor`, `planningSessionCostUsd` and `remoteCi` domains; `successor` is a single canonical workspace-relative `epics/E000N-slug/TNNNN-slug` path, omitted at chain end (never null), and is declaration rather than launch consent; planning cost is added only after validated guided Create task association, while remote CI is added only for eligible Kanban tasks that register asynchronous task-linked remote-CI hygiene.

Validate a workspace, task subtree, or individual file with the stable read-only command:

```bash
pivan-harness kanban-json-validate .
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task/kanban.json
```

Replace the placeholder epic and task path with an existing task in the workspace you are validating.

Validation never writes task state. It prints bounded file, valid, warning, and failure counts and exits nonzero when JSON is malformed, a version is unsupported, an object shape drifts, a value has the wrong type, or lifecycle state violates the active validation profile. Executable validation remains v1-only; the filesystem sweep also recognizes the completed historical forms below. Pre-v1 input is unsupported and fails closed. The optional `--local-check-noise-policy` profile is only for the Editor toolbar local Check path; it can emit warning-only active-task diagnostics but never rewrites or finalizes task state.

## Field-use and cardinality matrix

| Field                                                  | Producers                                    | Consumers                                  | Schema-v1 rule                                                                                                                            |
| ------------------------------------------------------ | -------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                                        | GUI serializer, transition helper, finalizer | validators/readers                         | required integer constant `1`                                                                                                             |
| `modeType`, `autonomyLevel`                            | scheduler/start                              | autonomy policy, detail UI                 | nullable strings; historical mode labels are not a closed enum                                                                            |
| `ownerSession`                                         | scheduler/manual state                       | detail UI                                  | nullable string                                                                                                                           |
| `lastUpdated`                                          | all writers                                  | detail/scheduler                           | nullable ISO-8601 timestamp with timezone                                                                                                 |
| `allowedActions`, `forbiddenActions`, `stopConditions` | task policy/start                            | dispatcher prompt/policy                   | arrays of strings                                                                                                                         |
| `timeBudget`, `lanePersona`                            | task policy                                  | dispatcher/detail                          | nullable strings                                                                                                                          |
| `hitlGates`                                            | start dialog/scheduler                       | dispatcher/terminal policy                 | nullable object with required boolean `qaManualSmoke` and `reviewPr` gates; `deployRelease` is optional                                   |
| `currentLane`, `substate`                              | transition/scheduler/finalizer               | board, Rust summary, terminal verifier     | lane enum plus non-empty substate string                                                                                                  |
| `returnCount`                                          | transition workflow                          | board/detail                               | nullable non-negative integer                                                                                                             |
| `targetReturnLane`                                     | transition workflow                          | board/detail                               | nullable string                                                                                                                           |
| `repositories[]`                                       | worktree/transition/PR workflow              | branch matching, detail, terminal verifier | exact records with repository-owned base/feature/deploy state and `pullRequests[]`                                                        |
| `guardrails[]`                                         | policy/check writers                         | detail/terminal policy                     | exact records with boolean `checked` and a closed status enum                                                                             |
| handoff fields                                         | scheduler/transition/finalizer               | prompts, terminal verifier, detail         | nullable strings                                                                                                                          |
| `transitions[]`                                        | transition helper                            | history/detail                             | exact `{at,fromLane,toLane,reason}` records                                                                                               |
| `pushback`                                             | failed scheduler/transition                  | prompts/detail                             | null or an exact diagnostic object                                                                                                        |
| `scheduler`                                            | GUI scheduler/transition                     | resume, board, terminal verifier           | null or an exact object; timestamps include timezone and request flags are booleans/null                                                  |
| `planningSessionCostUsd`                               | guided Create cost writer                    | detail UI                                  | optional nullable non-negative USD number from Pi RPC `get_session_stats.cost`, decoupled from scheduler implementation-session cost      |
| `warnings[]`                                           | validators/parsers                           | detail/diagnostics                         | array of strings                                                                                                                          |
| `historicalExecutionEvidence[]`                        | retained schema-v1 history                   | reviewers/audit only                       | exact `{field,value,reason}` records; active lifecycle tooling must not infer current state from them                                     |
| `remoteCi.activeRequests[]`                            | PR handoff/finalizer/remote-CI worker        | terminal verifier, remote-CI worker/UI     | optional exact records for registered pending/failed/unavailable feature/base CI requests with task/epic/repo/workflow/ref/SHA provenance |
| `remoteCi.runHistory[]`                                | remote-CI worker                             | remote-CI UI/repair prompts/audit          | optional bounded exact run evidence; success clears active requests but retains task-linked history                                       |

## Successor declarations

The optional `successor` string is preserved by all schema-v1 writers. Absolute paths, traversal, null, malformed IDs/slugs and whitespace are invalid. Native chain resolution additionally rejects missing/replaced directories, cycles and foreign-workspace targets. Approval is separately bound to the exact links and directory identities; writing metadata or a blocker does not authorize a start. Task readiness and saved HITL gates are evaluated again at execution.

## Lifecycle-aware validation

The validator derives a profile from the sibling `checklist.md` and fails safe to strict validation when status cannot be resolved:

- `🟡 In progress` uses the active profile. Unknown boolean HITL gates are accepted with bounded diagnostics so a running task is not stranded during gate evolution.
- `🟡 Not started` and `🔵 Proposed` use the not-started profile.
- `✅ Done` and `❌ Cancelled` use the terminal profile.
- blocked, malformed, missing, or unrecognized checklist state uses strict validation.

Unknown HITL gates fail outside the active profile. Required gate keys and all gate value types remain strict in every profile.

### Local Check active-state warning policy

The canonical schema remains the exact writer contract. Active local Check leniency is intentionally narrower than schema migration: with `--local-check-noise-policy`, only `🟡 In progress` records may carry bounded, typed, warning-only operational metadata while a dispatcher run is still active.

| Shape                                                                                                                                            | Active local Check profile | Terminal/not-started/strict profile |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ----------------------------------- |
| Canonical `repositories[]` / `pullRequests[]` records                                                                                            | required                   | required                            |
| Missing canonical repository or PR fields                                                                                                        | failure                    | failure                             |
| Unknown/unbounded extra repository or PR fields                                                                                                  | failure                    | failure                             |
| Known scalar in-flight facts such as `worktreePath`, `worktree`, `path`, `repoPath`, `baseRef`, `baseSha`, `headRef`, or `headSha`               | warning when string/null   | failure                             |
| Known structured PR check facts such as `ci` object/array, `checks`, or `statusCheckRollup`                                                      | warning when object/array  | failure                             |
| Malformed locks, unsafe Done evidence pending, terminal/cancelled state, malformed JSON, bad PR URLs, sentinel strings, or wrong canonical types | failure                    | failure                             |

Writers and prompts should still produce the canonical shape: store branch/deploy/PR identity under `repositories[]`, summarize PR CI as a short string in `ci`, and route worktree paths, SHAs, rich check objects, and helper logs into trace/checklist/PR evidence rather than `kanban.json`. Warning-only tolerance exists to keep active runs from making the toolbar local Check red while terminal verification and finalization remain strict.

## Supported-only validation after T1182

Strict and local Check sweeps require schema1. Schema2/3 archives no longer have a separate validator, in-memory projection or manual-removal admission path. The selected workspace's 41 completed legacy records were converted through a reviewed data PR before runtime retirement, preserving failed CI, scheduler claims, starts, transitions, policies and PRs. Full preimages and hash-bound rollback mapping remain outside task discovery under `archives/kanban/T1182/`; they are not current execution or delivery evidence.

Unsupported versions, unknown fields and malformed records fail closed regardless of terminal status, scope or local-check noise policy. A discriminator-only change cannot admit legacy journals or overrides as v1 authority. No automatic migration or evidence rewriting occurs. `historicalExecutionEvidence[].value` remains opaque retained v1 evidence.

The v1 reader also accepts the retired producer's optional `remoteCi.runHistory[].coverage`: exact `{version: 1, requiredSha, createdAt, requiredChecks}` with optional exact `merge: {featureRequestId, featureSha, featureBranch, mergeSha, prUrl}`. SHA/identity fields must be nonempty strings, checks an array of strings, the timestamp a valid zoned calendar instant, and the PR URL canonical. Unknown versions/extras/types are errors; all original remote-CI fields and validation remain required. Coverage is retained attribution, not replacement evidence for active requests. Current writers and `kanban.schema.json` are unchanged.

### Explicit manual worktree settlement

Sources confirmed worktree-only removal uses strict supported metadata and committed provenance to assess manual settlement. Unsupported versions refuse. Preserved running/blocked v1 scheduler claims remain conservative protection, not permission to erase them. Independent current locks/owner/Stop/Pause/Remote CI, file/cwd use, unique ownership/association, reference/alias and clean delivered Git proofs remain mandatory through final pre-effect revalidation. This assessment grants no automatic-retention clock, writer, Resume, launch, delivery-assessment or finalizer authority.

For schema1, the exact T0969 and T0994 checklist-created historical start-recovery suffixes can supply manual nonownership only with committed prior terminal history and a verified source-checklist digest, creation line and time at their introduction commit. T0969 retains its implementation/null/Coding suffix and typed relative source fact; T0994 requires its no-phase/null/null suffix, exact absolute same-task checklist path and original opaque evidence string. No on-disk sorting, generic unordered-history exception or automatic clock relaxation is performed. Genuine reopens, uncertain provenance and task-specific admission after retained settlement refuse. Workspace-only admission is a freshness input, not task-specific reopen proof; both scopes' original bytes/identity are bound through confirmation and final revalidation.

Receipt-less manual targets require an independently unique concrete task association and current physical Git repository/registration/branch proof before any explicit-null claimant can be excluded through committed terminal nonownership and current absence of use. Unknown/missing/malformed identities, invalid existing receipts and competing aliases/claims still refuse. No receipt is adopted and automatic callers retain their existing strict ownership and aggregate admission semantics.

### Supported adoption

A merged source PR does not update `/Library/Pivan/harness`. The unified installer packages the `tools/pivan-harness` source directory. Runtime adoption requires a separately approved supported release/installation; never patch installed tools to obtain a green Check. Any further data migration needs its own reviewed manifest, compatible installed readers, coordinated writers and byte-exact rollback. After authorized adoption, verify `pivan-harness doctor --json` and payload provenance, then rerun the live toolbar Check (or `pivan-harness validate-harness --local-check-noise-policy`). Source or copied-payload smoke is not proof of installed adoption. Rollback uses supported delivery, never evidence deletion.

## Repository and PR identity rules

- Repository names are stable checkout/repository labels, not paths or descriptions.
- A repository owns its base branch, feature branch, deploy target, and zero or more PR records.
- Each PR record has an integer/null number, canonical GitHub PR URL/null, and nullable state, CI, and task-link evidence.
- Multiple repositories and PRs are represented as separate typed records; delimiter-packed singular values are invalid.
- Unknown fields, sentinel strings used in place of null, malformed URLs, and ambiguous prose fail validation rather than being interpreted.
- `historicalExecutionEvidence` is retained read-only evidence and never substitutes for active repository, PR, scheduler, guardrail, handoff, or remote-CI state.
- `planningSessionCostUsd` is optional and backward-compatible. When present, it records the latest cumulative guided Create planning-session cost from Pi RPC `get_session_stats.cost`; implementation-session cost remains in `scheduler.sessionCostUsd`.
- `remoteCi` is optional and backward-compatible. When present, every active request carries machine-readable epic/task identity, repository owner/name, workflow identity, required check names, feature/base kind, target ref, required SHA, registration timestamp, state, and bounded last-observation details. Run history records retain explicit request/task/epic linkage and are pruned deterministically by the worker.
