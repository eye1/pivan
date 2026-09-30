# Kanban JSON schemas v1, v2 and v3

The packaged [`kanban.schema.json`](kanban.schema.json) is the authoritative structural contract; resolve it with `pivan-harness docs path kanban.schema.json`. Each task stores active Kanban run state in its root `kanban.json` with `schemaVersion: 1` (legacy), `2` (separate local evidence) or `3` (explicit phase independent of worker state), rejects unknown fields, uses JSON-native null/boolean/number values, and nests branch/deploy/PR state under `repositories[]`. Existing records may omit the optional top-level `successor`, `planningSessionCostUsd` and `remoteCi` domains; `successor` is a single canonical workspace-relative `epics/E000N-slug/TNNNN-slug` path, omitted at chain end (never null), and is declaration rather than launch consent; planning cost is added only after validated guided Create task association, while remote CI is added only for eligible Kanban tasks that register asynchronous task-linked remote-CI hygiene.

Validate a workspace, task subtree, or individual file with the stable read-only command:

```bash
pivan-harness kanban-json-validate .
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task/kanban.json
```

Replace the placeholder epic and task path with an existing task in the workspace you are validating.

Validation never writes task state. It prints bounded file, valid, warning, and failure counts and exits nonzero when JSON is malformed, `schemaVersion` is not `1`, `2` or `3`, an object shape drifts, a value has the wrong type, or lifecycle state violates the active validation profile. Pre-v1 input is unsupported and fails closed. The optional `--local-check-noise-policy` profile is only for the Editor toolbar local Check path; it can emit warning-only active-task diagnostics but never rewrites or finalizes task state.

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
| `transitions[]`                                        | transition helper                            | history/detail                             | exact `{at,fromLane,toLane,reason}` records with optional `phase`, `evidence`, `nextAction`                                               |
| `pushback`                                             | failed scheduler/transition                  | prompts/detail                             | null or an exact diagnostic object                                                                                                        |
| `scheduler`                                            | GUI scheduler/transition                     | resume, board, terminal verifier           | null or an exact object; timestamps include timezone and request flags are booleans/null                                                  |
| `planningSessionCostUsd`                               | guided Create cost writer                    | detail UI                                  | optional nullable non-negative USD number from Pi RPC `get_session_stats.cost`, decoupled from scheduler implementation-session cost      |
| `warnings[]`                                           | validators/parsers                           | detail/diagnostics                         | array of strings                                                                                                                          |
| `historicalExecutionEvidence[]`                        | retained schema-v1 history                   | reviewers/audit only                       | exact `{field,value,reason}` records; active lifecycle tooling must not infer current state from them                                     |
| `remoteCi.activeRequests[]`                            | PR handoff/finalizer/remote-CI worker        | terminal verifier, remote-CI worker/UI     | optional exact records for registered pending/failed/unavailable feature/base CI requests with task/epic/repo/workflow/ref/SHA provenance |
| `remoteCi.runHistory[]`                                | remote-CI worker                             | remote-CI UI/repair prompts/audit          | optional bounded exact run evidence; success clears active requests but retains task-linked history                                       |

## Versioned local evidence

Schemas v2/v3 require `localValidation` version 1; v1 forbids that field. Native ordinary
check/reconciliation admission owns the opt-in upgrade; no mass migration or
installed-channel backfill occurs. The journal contains immutable check definitions
(`id`, `kind`, `repository`, `argv`), append-only incomplete/completed observations
and an optional archived generic-failure digest. Observations bind request/check,
task/run/RPC/session, repository worktree/revision, log/time, failure generation,
outcome, native-execution versus worker-report provenance and exact legacy
supersession. Native memory owns write authority; serialized data alone is not a
new worker grant. See source `docs/task-recovery.md` for the complete trust contract.

New Rust/Python/frontend writers preserve v2/v3 and all observations. Strict old writers
reject unsupported versions instead of silently erasing safety facts. Execution stays
running during authorized local repair; delivery assessment independently rejects
missing/failing/incomplete/stale/foreign local evidence and requires current final
validation and smoke. Generic checkpoints cannot write a pass or clear other gates.
Read-only schema validation does not authenticate reports or authorize delivery.

## Schema v3 — independent declaration

V3 requires `phaseDeclaredAt` (timezone timestamp or explicit null); older versions
forbid it. `currentLane` remains the single declared phase; `substate` is work
condition, not process liveness or proof a PR exists. A declaration/reaffirmation
never changes scheduler outcome, ownership, local evidence or gates. First Start
initializes phase once; Resume/settlement/CI observations preserve it. Existing
local-evidence and delivery restrictions still apply to v3. No migration or
production-default switch occurs in T1108. See the source
[task-state API and compatibility/removal contract](../../../docs/task-state.md).

The field-use table above describes the retained v1 contract; v3 phase declarations
use `Working`, `Blocked` or `Needs operator` independently of scheduler state, plus
Intake/Ready and canonical terminal projections. Legacy tuple constraints do not
apply to v3. Unsupported writers must reject, never silently downgrade or drop
freshness/journal fields. Source support alone does not upgrade installed sessions.

## Explicit checkpoint authority

`checklist update` couples an agent-authored candidate with a validated active phase; see [checkpoint inputs and recovery](checklist-schema.md#explicit-execution-checkpoints). Same-state reaffirmation leaves transition history unchanged. Generic running bookkeeping preserves supported intermediate lane/substate for the same run; new launch and actual settlement remain lifecycle facts. Canonical terminal checklist status overrides stale board metadata. Missing/contradictory phase metadata is diagnosed with conservative nonterminal placement, never percentage-based advancement. Historical schema-v1 substates remain readable; new checkpoint tuples are constrained without a mass migration.

## Completion record capacity

Completion/start/successor consumers accept task metadata up to 1 MiB (UTF-8
bytes), independently of the 16 KiB small context/binding budget and 256 KiB
request/snapshot/outcome budget. Actual reads are bounded and reject overflow,
including growth after stat. These limits do not authorize history pruning.
Closure can be Done/Complete while acknowledgment publication is pending; the
finalizer reports that separately without new Kanban fields. See the packaged
[closed-task acknowledgment contract](checklist-schema.md#closed-task-with-pending-completion-acknowledgment).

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

## Repository and PR identity rules

- Repository names are stable checkout/repository labels, not paths or descriptions.
- A repository owns its base branch, feature branch, deploy target, and zero or more PR records.
- Each PR record has an integer/null number, canonical GitHub PR URL/null, and nullable state, CI, and task-link evidence.
- Multiple repositories and PRs are represented as separate typed records; delimiter-packed singular values are invalid.
- Unknown fields, sentinel strings used in place of null, malformed URLs, and ambiguous prose fail validation rather than being interpreted.
- `historicalExecutionEvidence` is retained read-only evidence and never substitutes for active repository, PR, scheduler, guardrail, handoff, or remote-CI state.
- `planningSessionCostUsd` is optional and backward-compatible. When present, it records the latest cumulative guided Create planning-session cost from Pi RPC `get_session_stats.cost`; implementation-session cost remains in `scheduler.sessionCostUsd`.
- `remoteCi` is optional and backward-compatible. When present, every active request carries machine-readable epic/task identity, repository owner/name, workflow identity, required check names, feature/base kind, target ref, required SHA, registration timestamp, state, and bounded last-observation details. Run history records retain explicit request/task/epic linkage and are pruned deterministically by the worker.
