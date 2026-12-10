# Kanban JSON schema v1

Each task stores its operational Kanban state in root `kanban.json` with `schemaVersion: 1`. [`kanban.schema.json`](kanban.schema.json) (next to this file) is the machine-readable structural contract; runtime validators additionally check calendar dates and control consistency. Write through `pivan-harness kanban-transition` and the other supported writers, not by hand.

Rules in brief: required known fields are validated; unknown fields are kept as opaque JSON at the root and inside objects, and grant no authority; values use JSON-native null/boolean/number; branch/deploy/PR state lives under `repositories[]`. Optional root fields may be omitted on older records.

Validate a workspace, task subtree, or individual file with the stable read-only command:

```bash
pivan-harness kanban-json-validate .
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task/kanban.json
```

Replace the placeholder epic and task path with an existing task in the workspace you are validating.

Validation never writes task state. It prints bounded file, valid, warning, and failure counts and exits nonzero when JSON is malformed, a version is unsupported, a required known field is missing or an object has the wrong shape, a value has the wrong type, or lifecycle state violates the active validation profile. Only schema v1 is supported; other versions and malformed known records fail closed regardless of status, scope or noise policy, and nothing is migrated automatically. The optional `--local-check-noise-policy` profile is only for the Editor toolbar local Check path; it can emit warning-only active-task diagnostics but never rewrites or finalizes task state.

## Field-use and cardinality matrix

| Field                                                  | Producers                                    | Consumers                                  | Schema-v1 rule                                                                                                                                     |
| ------------------------------------------------------ | -------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                                        | GUI serializer, transition helper, finalizer | validators/readers                         | required integer constant `1`                                                                                                                      |
| `classification`                                       | task stub and Remote CI repair creation      | validators, Details                        | required object with `workType` and `area` strings                                                                                                 |
| `modeType`, `autonomyLevel`                            | scheduler/start                              | autonomy policy, detail UI                 | nullable strings; historical mode labels are not a closed enum                                                                                     |
| `ownerSession`                                         | scheduler/manual state                       | detail UI                                  | nullable string                                                                                                                                    |
| `lastUpdated`                                          | all writers                                  | detail/scheduler                           | nullable ISO-8601 timestamp with timezone                                                                                                          |
| `allowedActions`, `forbiddenActions`, `stopConditions` | task policy/start                            | dispatcher prompt/policy                   | arrays of strings                                                                                                                                  |
| `timeBudget`, `lanePersona`                            | task policy                                  | dispatcher/detail                          | nullable strings                                                                                                                                   |
| `hitlGates`                                            | start dialog/scheduler                       | dispatcher/terminal policy                 | nullable object with required boolean `qaManualSmoke` and `reviewPr` gates; `deployRelease` is optional                                            |
| `currentLane`, `substate`                              | transition/scheduler/finalizer               | board, Rust summary, terminal verifier     | lane enum plus non-empty substate string                                                                                                           |
| `returnCount`                                          | transition workflow                          | board/detail                               | nullable non-negative integer                                                                                                                      |
| `targetReturnLane`                                     | transition workflow                          | board/detail                               | nullable string                                                                                                                                    |
| `repositories[]`                                       | worktree/transition/PR workflow              | branch matching, detail, terminal verifier | required known records with repository-owned base/feature/deploy state and `pullRequests[]`                                                        |
| `repositories[].pullRequests[].changeSize`             | `task-pr-merge`, remote-CI monitor, `task-finalize` | Details (PR/CI), PR comment             | optional, additive: deterministic change-size breakdown of the merged PR with `baseCommit`, `mergeCommit`, `rulesSource`, `rulesVersion`, `fallback` and `measuredAt`; written once per base/merge pair, never required, gates nothing |
| `guardrails[]`                                         | policy/check writers                         | detail/terminal policy                     | required known records with boolean `checked` and a closed status enum                                                                             |
| handoff fields                                         | scheduler/transition/finalizer               | prompts, terminal verifier, detail         | nullable strings                                                                                                                                   |
| `transitions[]`                                        | transition helper                            | history/detail                             | known transition fields, with extra fields retained                                                                                                |
| `pushback`                                             | failed scheduler/transition                  | prompts/detail                             | null or a required-known diagnostic object                                                                                                         |
| `scheduler`                                            | GUI scheduler/transition                     | resume, board, terminal verifier           | null or a required-known object; timestamps include timezone and request flags are booleans/null                                                   |
| `planningSessionCostUsd`                               | guided Create cost writer                    | detail UI                                  | optional nullable non-negative USD number from Pi RPC `get_session_stats.cost`, decoupled from scheduler implementation-session cost               |
| `successor`                                            | creator / chain edits                        | native chain resolution, detail            | optional workspace-relative `epics/E000N-slug/TNNNN-slug`; omitted at chain end (never null); a declaration, not launch consent                    |
| `plannerModel`                                         | canonical task creation                      | Details (Planner model)                    | optional nullable `provider/model`; null means Unknown                                                                                             |
| `createdWithPivanVersion`                              | canonical task creation                      | Details (Created with Pivan)               | optional nullable version string; null means Unknown                                                                                               |
| `firstImplementationPivanVersion`                      | confirmed Start / exact-session Resume       | Details (Implemented with Pivan)           | optional nullable version string; set once, then preserved                                                                                         |
| `implementationStartedAt`                              | kanban-transition on first Implementation entry | Details, execution time                    | optional nullable zoned timestamp; first implementation start, then preserved                                                                      |
| `warnings[]`                                           | legacy storage (preserved by writers)        | stored notes only                          | Keep empty. Visible metadata warnings are produced at read time, not stored here. Put operator notes in `trace.md`; non-empty arrays receive a non-blocking validator advisory. |
| `historicalExecutionEvidence[]`                        | retained schema-v1 history                   | reviewers/audit only                       | required `{field,value,reason}` fields plus opaque extensions; active lifecycle tooling must not infer current state from them                     |
| `remoteCi.activeRequests[]`                            | PR handoff/finalizer/remote-CI worker        | terminal verifier, remote-CI worker/UI     | optional required-known records for registered pending/failed/unavailable feature/base CI requests with task/epic/repo/workflow/ref/SHA provenance |
| `remoteCi.runHistory[]`                                | remote-CI worker                             | remote-CI UI/repair prompts/audit          | optional bounded known run evidence with retained extensions; success clears active requests but retains task-linked history                       |

## Required classification

`classification` records the kind of change (`workType`) and the part of the project it affects (`area`). Both strings must contain a character outside Unicode whitespace. Values are free text, stored and compared verbatim. Additional keys in the object are retained as opaque JSON.

Every validation profile, including creation readiness and local Check, rejects missing or invalid classification. A task folder without a `kanban.json` does not get one as a side effect. For existing records, see [classifying existing tasks](https://github.com/eye1/pivan/blob/main/docs/kanban-workflows.md#classify-existing-tasks).

## Planner model provenance (T1509)

Optional nullable `plannerModel` is a canonical `provider/model` identity. Provider and model are nonempty printable ASCII without whitespace; provider excludes `/`, while the model may contain slashes and punctuation (including parentheses). Non-string or malformed known values are rejected consistently by TS/Python/native/schema readers. Missing/null means **Unknown**, never an App Settings guess or historical backfill.

The canonical helper snapshots the actual guided model once at the original publication-attempt boundary, before reservation/Git retry effects. It reads only the exact native context-bound session's bounded, complete current parent chain (32 MiB / 50,000 entries maximum), interpreting Pi model changes and actual assistant provider/model facts, not requests, settings, names or tool text. A native-owned `planner-history.json` matching the context and the held origin kernel lock prove a live binding; identity invalidation removes the marker through the existing command invalidation path. Missing, inactive, old-runtime, malformed, settings-only, foreign or symlink-escaped evidence stays unavailable. Failed marker creation does not veto creation; failed invalidation refuses the identity-changing command rather than publishing stale binding.

The original committed task metadata carries the snapshot through publication retries, exact pending recovery and receipt replay. A pending object contains preparation evidence only, not verified publication or Start consent. Receipt/cost callbacks never resample a later current model. Ordinary cost/scheduler/transition/finalization/Resume writes preserve known planner values and opaque data; reading does not write. Shared Details displays clean identities for both models, stripping only supported legacy execution selection suffixes; raw annotated execution values and warnings remain intact. Matching app/harness adoption is required separately; no migration, installation or lifecycle authority follows from this field.

## Pivan version provenance (T1502)

Optional nullable strings `createdWithPivanVersion` and `firstImplementationPivanVersion` describe producer versions, never permissions, historical inference, delivery success or the release containing the feature. Missing/null displays **Unknown** in shared Kanban/Cockpit General info; reading/rendering never backfills.

Canonical task creation snapshots the creating harness distribution's `PIVAN_HARNESS_VERSION` once before publication attempts. The CLI supplies its packaged VERSION (or source distribution package version); direct helper invocation without that runtime evidence records null. Complete new records use Dispatcher-managed/A3 Intake/Ready defaults without scheduler/owner identity. Publication retries retain the invocation snapshot; exact pending reconciliation publishes the original Git object, never restamps from a newer runtime. GUI planning-cost enrichment preserves it.

The shared Start workflow supplies native About.version only after positive correlated initial-prompt acceptance. Explicit exact-session Resume may populate an absent/null implementation slot prospectively, including when preserved assistant history suppresses continuation input. It describes that observed session, not an unavailable original historical start. Rejected/unconfirmed starts, creation, planning, passive transitions and scans cannot populate it. An unavailable version source leaves Unknown; no task checkout/latest-release guess is used. Once known, ordinary cost/scheduler/lane/finalization writes and later Start/Resume/reopen preserve both values. Existing expected-content writes and failure/claim semantics remain unchanged; this adds no transaction or recovery protocol.

The fields retain version strings verbatim across TypeScript/Python/native/schema readers, reject non-string/non-null recognized values and preserve unrelated extensions. Matching app/helper adoption is separate from source delivery; no bulk migration or installed runtime patch is authorized.

## Successor declarations

The optional `successor` string is preserved by all schema-v1 writers. Absolute paths, traversal, null, malformed IDs/slugs and whitespace are invalid. Native chain resolution additionally rejects missing/replaced directories, cycles and foreign-workspace targets. Approval is separately bound to the exact links and directory identities; writing metadata or a blocker does not authorize a start. Task readiness and saved HITL gates are evaluated again at execution.

## Lifecycle-aware validation

The validator derives a profile from the sibling `checklist.md` and fails safe to strict validation when status cannot be resolved:

- `🟡 In progress` uses the active profile.
- `🟡 Not started` and `🔵 Proposed` use the not-started profile.
- `✅ Done` and `❌ Cancelled` use the terminal profile.
- blocked, malformed, missing, or unrecognized checklist state uses strict validation.

Every profile accepts unknown fields as opaque JSON of any valid shape, including extra HITL gate names. Required gate keys and recognized boolean values remain strict. Extra approval-like data grants no action or gate override; native consent, Stop/Pause, ownership and writer admission remain independent.

### Local Check active-state warning policy

Unknown repository/PR additions no longer need warning-only exceptions: they are opaque in all profiles. Existing local Check leniency for a recognized structured `ci` value remains active-only; ordinary writers and strict/terminal validation still require string/null `ci`. This change does not relax known-value checks or lock/lifecycle/resource safety.

Pivan-owned producers still write recognized branch/deploy/PR fields under `repositories[]` and summarize CI in `ci`; worktree paths, SHAs and helper logs belong in trace/checklist/PR evidence. Extension acceptance is not a new interpreted protocol or permission to emit arbitrary operational controls.



## Repository and PR identity rules

- Repository names are stable checkout/repository labels, not paths or descriptions.
- A repository owns its base branch, feature branch, deploy target, and zero or more PR records.
- Each PR record has an integer/null number, canonical GitHub PR URL/null, and nullable state, CI, and task-link evidence.
- Multiple repositories and PRs are represented as separate typed records; delimiter-packed singular values are invalid.
- Unknown fields are retained without interpretation. Sentinel strings used in place of null, malformed URLs and ambiguous known identity prose remain invalid.
- `historicalExecutionEvidence` is retained read-only evidence and never substitutes for active repository, PR, scheduler, guardrail, handoff, or remote-CI state.
- `planningSessionCostUsd` is optional and backward-compatible. When present, it records the latest cumulative guided Create planning-session cost from Pi RPC `get_session_stats.cost`; implementation-session cost remains in `scheduler.sessionCostUsd`.
- `remoteCi` is optional and backward-compatible. When present, every active request carries machine-readable epic/task identity, repository owner/name, workflow identity, required check names, feature/base kind, target ref, required SHA, registration timestamp, state, and bounded last-observation details. Run history records retain explicit request/task/epic linkage and are pruned deterministically by the worker.

## Operations and history

Retention/manual-settlement admission, lossless-update compatibility, installed adoption and the T1182 legacy conversion are documented in the source repository's `docs/kanban-workflows.md#kanban-record-operations-and-history`, not here.
