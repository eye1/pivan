# Kanban JSON schema v1

The packaged [`kanban.schema.json`](kanban.schema.json) is the authoritative current writer structural contract; resolve it with `pivan-harness docs path kanban.schema.json`. Each task stores active Kanban run state in its root `kanban.json` with `schemaVersion: 1`, validates required known fields while preserving opaque unknown fields at the root and nested object boundaries, uses JSON-native null/boolean/number values, and nests branch/deploy/PR state under `repositories[]`. Existing records may omit the optional top-level `successor`, `planningSessionCostUsd` and `remoteCi` domains; `successor` is a single canonical workspace-relative `epics/E000N-slug/TNNNN-slug` path, omitted at chain end (never null), and is declaration rather than launch consent; planning cost is added only after validated guided Create task association, while remote CI is added only for eligible Kanban tasks that register asynchronous task-linked remote-CI hygiene.

Validate a workspace, task subtree, or individual file with the stable read-only command:

```bash
pivan-harness kanban-json-validate .
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task
pivan-harness kanban-json-validate epics/E000N-your-epic/TNNNN-your-task/kanban.json
```

Replace the placeholder epic and task path with an existing task in the workspace you are validating.

Validation never writes task state. It prints bounded file, valid, warning, and failure counts and exits nonzero when JSON is malformed, a version is unsupported, a required known field is missing or an object has the wrong shape, a value has the wrong type, or lifecycle state violates the active validation profile. Executable validation remains v1-only; the filesystem sweep also recognizes the completed historical forms below. Pre-v1 input is unsupported and fails closed. The optional `--local-check-noise-policy` profile is only for the Editor toolbar local Check path; it can emit warning-only active-task diagnostics but never rewrites or finalizes task state.

## Field-use and cardinality matrix

| Field                                                  | Producers                                    | Consumers                                  | Schema-v1 rule                                                                                                                                     |
| ------------------------------------------------------ | -------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`                                        | GUI serializer, transition helper, finalizer | validators/readers                         | required integer constant `1`                                                                                                                      |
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
| `guardrails[]`                                         | policy/check writers                         | detail/terminal policy                     | required known records with boolean `checked` and a closed status enum                                                                             |
| handoff fields                                         | scheduler/transition/finalizer               | prompts, terminal verifier, detail         | nullable strings                                                                                                                                   |
| `transitions[]`                                        | transition helper                            | history/detail                             | known transition fields, with extra fields retained                                                                                                |
| `pushback`                                             | failed scheduler/transition                  | prompts/detail                             | null or a required-known diagnostic object                                                                                                         |
| `scheduler`                                            | GUI scheduler/transition                     | resume, board, terminal verifier           | null or a required-known object; timestamps include timezone and request flags are booleans/null                                                   |
| `planningSessionCostUsd`                               | guided Create cost writer                    | detail UI                                  | optional nullable non-negative USD number from Pi RPC `get_session_stats.cost`, decoupled from scheduler implementation-session cost               |
| `warnings[]`                                           | validators/parsers                           | detail/diagnostics                         | array of strings                                                                                                                                   |
| `historicalExecutionEvidence[]`                        | retained schema-v1 history                   | reviewers/audit only                       | required `{field,value,reason}` fields plus opaque extensions; active lifecycle tooling must not infer current state from them                     |
| `remoteCi.activeRequests[]`                            | PR handoff/finalizer/remote-CI worker        | terminal verifier, remote-CI worker/UI     | optional required-known records for registered pending/failed/unavailable feature/base CI requests with task/epic/repo/workflow/ref/SHA provenance |
| `remoteCi.runHistory[]`                                | remote-CI worker                             | remote-CI UI/repair prompts/audit          | optional bounded known run evidence with retained extensions; success clears active requests but retains task-linked history                       |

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

## Supported-only validation after T1182

Strict and local Check sweeps require schema1. Schema2/3 archives no longer have a separate validator, in-memory projection or manual-removal admission path. The selected workspace's 41 completed legacy records were converted through a reviewed data PR before runtime retirement, preserving failed CI, scheduler claims, starts, transitions, policies and PRs. Full preimages and hash-bound rollback mapping remain outside task discovery under `archives/kanban/T1182/`; they are not current execution or delivery evidence.

Unsupported versions and malformed known records fail closed regardless of terminal status, scope or local-check noise policy. Unknown fields alone are compatible. A discriminator-only change cannot admit legacy journals or overrides as v1 authority. No automatic migration or evidence rewriting occurs. `historicalExecutionEvidence[].value` remains opaque retained v1 evidence.

The v1 reader also accepts optional `remoteCi.runHistory[].coverage` with required `{version: 1, requiredSha, createdAt, requiredChecks}` and optional `merge: {featureRequestId, featureSha, featureBranch, mergeSha, prUrl}`, plus opaque additions. SHA/identity fields remain nonempty strings, checks an array of strings, timestamps valid zoned calendar instants, and PR URLs canonical. Recognized versions/types and all original remote-CI checks remain enforced. Exact `mergeDelegation` controls retain known generation/history/origin/state consistency checks; extras supply no consent. Version 1 retains operator UI/chat history. Version 2 requires an explicit `handoff` / `task-session` event with null messageId and native `session` provenance (rpcSessionId, runId, sessionPath, taskIdentity, submissionId, pendingRefusal). Genuine chat revoke preserves the version/history; old strict v1 participants reject v2. Registration, observation and lifecycle never create a handoff. The packaged JSON schema describes structural keys/types; canonical runtime validators additionally own calendar and control-consistency checks.

### Explicit manual worktree settlement

Sources confirmed worktree-only removal uses strict supported metadata and committed provenance to assess manual settlement. Unsupported versions refuse. Preserved running/blocked v1 scheduler claims remain conservative protection, not permission to erase them. Independent current locks/owner/Stop/Pause/Remote CI, file/cwd use, unique ownership/association, reference/alias and clean delivered Git proofs remain mandatory through final pre-effect revalidation. This assessment grants no automatic-retention clock, writer, Resume, launch, delivery-assessment or finalizer authority.

For schema1, the exact T0969 and T0994 checklist-created historical start-recovery suffixes can supply manual nonownership only with committed prior terminal history and a verified source-checklist digest, creation line and time at their introduction commit. T0969 retains its implementation/null/Coding suffix and typed relative source fact; T0994 requires its no-phase/null/null suffix, exact absolute same-task checklist path and original opaque evidence string. No on-disk sorting, generic unordered-history exception or automatic clock relaxation is performed. Genuine reopens, uncertain provenance and task-specific admission after retained settlement refuse. Workspace-only admission is a freshness input, not task-specific reopen proof; both scopes' original bytes/identity are bound through confirmation and final revalidation.

Receipt-less manual targets require an independently unique concrete task association and current physical Git repository/registration/branch proof before any explicit-null claimant can be excluded through committed terminal nonownership and current absence of use. Unknown/missing/malformed identities, invalid existing receipts and competing aliases/claims still refuse. No receipt is adopted and automatic callers retain their existing strict ownership and aggregate admission semantics.

### Lossless updates and compatible participants

Unrelated writes preserve opaque JSON values at their original object paths. Same-identity repository/PR updates retain additions even when reordered; removing a PR explicitly removes that targeted object only. Cost, lane/scheduler, remote-CI and attributed-finalization paths preserve unaffected data and adverse facts. Receipt updates never backfill omitted known coverage from older observations. Read/scan is non-mutating. Retired `scheduler.deadline` is known inert input with its existing omission contract, not an unknown extension.

App/native/frontend and packaged helper consumers must ship together. Older strict readers may reject extensions; older serializers may drop them. Inspect extended persisted state before a rollback and use a reviewed compatible strategy, never automatic extension deletion or installed-byte patching. Shared extension/known-invalid fixtures are under `tests/fixtures/kanban-v1-{extensions,invalid}.json`.

### Supported adoption

A merged source PR does not update `/Library/Pivan/harness`. The unified installer packages the `tools/pivan-harness` source directory. Runtime adoption requires a separately approved supported release/installation; never patch installed tools to obtain a green Check. Any further data migration needs its own reviewed manifest, compatible installed readers, coordinated writers and byte-exact rollback. After authorized adoption, verify `pivan-harness doctor --json` and payload provenance, then rerun the live toolbar Check (or `pivan-harness validate-harness --local-check-noise-policy`). Source or copied-payload smoke is not proof of installed adoption. Rollback uses supported delivery, never evidence deletion.

## Repository and PR identity rules

- Repository names are stable checkout/repository labels, not paths or descriptions.
- A repository owns its base branch, feature branch, deploy target, and zero or more PR records.
- Each PR record has an integer/null number, canonical GitHub PR URL/null, and nullable state, CI, and task-link evidence.
- Multiple repositories and PRs are represented as separate typed records; delimiter-packed singular values are invalid.
- Unknown fields are retained without interpretation. Sentinel strings used in place of null, malformed URLs and ambiguous known identity prose remain invalid.
- `historicalExecutionEvidence` is retained read-only evidence and never substitutes for active repository, PR, scheduler, guardrail, handoff, or remote-CI state.
- `planningSessionCostUsd` is optional and backward-compatible. When present, it records the latest cumulative guided Create planning-session cost from Pi RPC `get_session_stats.cost`; implementation-session cost remains in `scheduler.sessionCostUsd`.
- `remoteCi` is optional and backward-compatible. When present, every active request carries machine-readable epic/task identity, repository owner/name, workflow identity, required check names, feature/base kind, target ref, required SHA, registration timestamp, state, and bounded last-observation details. Run history records retain explicit request/task/epic linkage and are pruned deterministically by the worker.
