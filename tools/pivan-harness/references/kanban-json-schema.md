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

## Read-only historical integrity compatibility

Both strict and local Check sweeps recognize retained schema2/journal1 and schema3/journal1-or-journal2 records only with exactly one sibling `## Status: ✅ Done`, `currentLane: Done`, `substate: Complete`, null `ownerSession`, no task lock (including out-of-scope locks), null return lane/pushback, no stop conditions, and no true Stop/Pause requests. Schema3 requires a valid `phaseDeclaredAt`; schema2 cannot contain it. Unknown versions, unknown fields, nonterminal/ambiguous/contradictory records and malformed evidence fail closed. This exception does **not** apply to direct executable-v1 validation, writers, Resume, launch, adoption, delivery assessment or finalization.

The retired producer shapes are validated by the adjacent `historical_kanban.py` read-only contract: bounded exact journal envelopes, unique typed requirements, associated observations, journal2 sequences/digests/execution correlations and known environment keys, associated exception evidence, and known typed operator-override records. Common repository/PR/scheduler/guardrail structure still passes the strict v1 validator on an in-memory projection; original bytes are never changed. `historicalExecutionEvidence[].value` remains opaque retained evidence, as in v1.

Scheduler `succeeded`, or the observed retained `running`/`blocked` labels, may remain archival behind the completion/ownership predicate above. Session references, prior failures, selected historical HITL booleans and override effects are history, **not** current worker activity, passing checks or approval. Queued/starting/operator-wait states, a current owner, a lock or unresolved Stop/Pause are refused. Native historical display may use a stricter predicate; this integrity reader grants no display/action authority. Passing histories print explicit read-only provenance diagnostics.

The v1 reader also accepts the retired producer's optional `remoteCi.runHistory[].coverage`: exact `{version: 1, requiredSha, createdAt, requiredChecks}` with optional exact `merge: {featureRequestId, featureSha, featureBranch, mergeSha, prUrl}`. SHA/identity fields must be nonempty strings, checks an array of strings, the timestamp a valid zoned calendar instant, and the PR URL canonical. Unknown versions/extras/types are errors; all original remote-CI fields and validation remain required. Coverage is retained attribution, not replacement evidence for active requests. Current writers and `kanban.schema.json` are unchanged.

### Explicit manual worktree settlement

Sources confirmed worktree-only removal separately uses this bounded archive-integrity contract and strict common-field validation to assess current manual settlement. It preserves and confirmation-binds original schema2/3 bytes, typed journals/overrides and Git provenance; it never persists a v1 projection or treats past evidence as current execution, approval or passing validation. Independent current locks/owner/Stop/Pause/Remote CI, file/cwd use, unique ownership/association, reference/alias and clean delivered Git proofs remain mandatory through final pre-effect revalidation. This narrow manual assessment grants no automatic-retention clock, writer, Resume, launch, adoption, delivery-assessment or finalizer authority.

For schema1, the exact T0969 checklist-created historical start-recovery suffix can supply manual nonownership only with committed prior terminal history and a verified source-checklist digest, creation line and time at its introduction commit. No on-disk sorting, generic unordered-history exception or automatic clock relaxation is performed. Genuine reopens, uncertain provenance and current resource admission after retained settlement refuse.

### Supported adoption

A merged source PR does not update `/Library/Pivan/harness`. The unified installer packages the entire `tools/pivan-harness` source directory, including this reader and its adjacent historical contract. Normal operator recovery requires a separately approved supported Pivan release/unified installer and installation; never patch the installed runtime or rewrite historical records to obtain a green Check. After authorized adoption, verify `pivan-harness doctor --json` and version/payload provenance, then rerun the live toolbar Check (or `pivan-harness validate-harness --local-check-noise-policy`). Source or copied-payload smoke proves compatibility only, not installed health. Rollback uses supported package delivery, never evidence deletion.

## Repository and PR identity rules

- Repository names are stable checkout/repository labels, not paths or descriptions.
- A repository owns its base branch, feature branch, deploy target, and zero or more PR records.
- Each PR record has an integer/null number, canonical GitHub PR URL/null, and nullable state, CI, and task-link evidence.
- Multiple repositories and PRs are represented as separate typed records; delimiter-packed singular values are invalid.
- Unknown fields, sentinel strings used in place of null, malformed URLs, and ambiguous prose fail validation rather than being interpreted.
- `historicalExecutionEvidence` is retained read-only evidence and never substitutes for active repository, PR, scheduler, guardrail, handoff, or remote-CI state.
- `planningSessionCostUsd` is optional and backward-compatible. When present, it records the latest cumulative guided Create planning-session cost from Pi RPC `get_session_stats.cost`; implementation-session cost remains in `scheduler.sessionCostUsd`.
- `remoteCi` is optional and backward-compatible. When present, every active request carries machine-readable epic/task identity, repository owner/name, workflow identity, required check names, feature/base kind, target ref, required SHA, registration timestamp, state, and bounded last-observation details. Run history records retain explicit request/task/epic linkage and are pruned deterministically by the worker.
