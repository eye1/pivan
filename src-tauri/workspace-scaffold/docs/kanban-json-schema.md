# Kanban JSON schema v1

`docs/kanban.schema.json` is the authoritative structural contract. Every task-version `kanban.json` has `schemaVersion: 1`, rejects unknown fields, uses JSON-native null/boolean/number values, and nests branch/deploy/PR state under `repositories[]`.

Validate the workspace or migrate the legacy singular shape:

```bash
python3 scripts/agent/rh-kanban-json-migrate.py .
python3 scripts/agent/rh-kanban-json-migrate.py . --write
python3 scripts/agent/rh-kanban-json-migrate.py . --check
```

Dry-run is the default. Migration is deterministic and idempotent. Values whose repository or PR association cannot be derived uniquely are retained verbatim in `historicalExecutionEvidence`; they are evidence, not active typed state, and are never interpreted by lifecycle tooling.

## Field-use and cardinality matrix

| Field | Producers | Consumers | Observed legacy usage | v1 decision |
|---|---|---|---|---|
| `schemaVersion` | migration, GUI serializer, transition helper | validators/readers | absent in 463 files | add required integer constant `1` |
| `modeType`, `autonomyLevel` | scheduler/start | autonomy policy, detail UI | mostly dispatcher/A3; historical freeform values | retain nullable strings because historical modes are not a closed enum |
| `ownerSession` | legacy/manual state | detail UI | 74 non-null | retain nullable string |
| `lastUpdated` | all writers | detail/scheduler | minute timestamps | retain as ISO-8601 timestamp with timezone |
| `allowedActions`, `forbiddenActions`, `stopConditions` | task policy/start | dispatcher prompt/policy | arrays in every file | retain string arrays |
| `timeBudget`, `lanePersona` | legacy/manual policy | dispatcher/detail | sparse | retain nullable strings |
| `hitlGates` | start dialog/scheduler | dispatcher/terminal policy | null or two booleans | retain strict nullable object |
| `currentLane`, `substate` | transition/scheduler/finalizer | board, Rust summary, terminal verifier | lane set is stable; substate contains historical variants | enum lane; retain non-empty substate string |
| `returnCount` | transition workflow | board/detail | integer/null | retain nullable non-negative integer |
| `targetReturnLane` | transition workflow | board/detail | mostly `none` sentinel | nullable string; migrate sentinels to null |
| legacy `repos` | transition/scheduler/manual | branch/PR matching | array, including 52 multi-entry and malformed prose splits | replace with `repositories[]` records |
| legacy `baseBranch`, `featureBranch` | worktree/transition/manual | branch matching/detail | singular and delimiter-packed | relocate per repository as nullable strings |
| legacy `deployTarget` | task run/final evidence | detail/operator | singular, often `none`, sometimes deployment prose | relocate per repository; ambiguous historical values remain evidence |
| legacy `pr`, `prNumber`, `prUrl`, `prState`, `prCi`, `prTaskLink` | transition/PR delivery | CI monitor, terminal verifier, detail | singular aliases; at least 20 files contain multiple URLs | replace with `repositories[].pullRequests[]`; number is integer, URL is canonical GitHub URL, remaining evidence is nullable string |
| `guardrails[]` | policy/check writers | detail/terminal policy | typed records | retain strict record and status enum |
| handoff fields | scheduler/transition/finalizer | prompts, terminal verifier, detail | live lifecycle evidence | retain nullable strings |
| `transitions[]` | transition helper | history/detail | `{raw}` prose | retype to `{at,fromLane,toLane,reason}`; unparseable historical entries retain `reason` with null structured facts |
| `pushback` | failed scheduler/transition | prompts/detail | currently null in baseline | retain strict nullable object |
| `scheduler` | GUI scheduler/transition | resume, board, terminal verifier | 456 objects; timestamps and yes/no strings | retain strict object; timestamps become ISO-8601, request flags become booleans |
| `warnings[]` | migration/parsers | detail/diagnostics | arrays in every file | retain string array |
| `historicalExecutionEvidence[]` | one-time migration | reviewers/audit only | needed for malformed or ambiguous legacy repo/PR prose | add typed evidence quarantine; no active consumer may infer execution state from it |

## Repository and PR identity rules

- Repository names are stable checkout/repository labels, not paths or descriptions.
- A repository owns its base branch, feature branch, deploy target, and zero or more PR records.
- A PR URL determines its repository and number. Number-only legacy values are assigned only when exactly one repository exists.
- Multi-value evidence is distributed only when labels or cardinality make association unique. Otherwise the original field/value is quarantined as historical evidence.
- `pending`, `none`, `n/a`, empty strings, and similar sentinels migrate to JSON `null` or an empty collection.
