# Local CI error history

Pivan retains bounded local evidence for the Editor toolbar's `local-harness` Check so repeated failures can be analysed after the current Redux snapshot changes.

## Toolbar diagnostics

Actionable local Check failures show a compact reason and task identity when the captured diagnostic supports them. **Technical details** is collapsed initially and reveals the full diagnostic already available in the bounded monitor snapshot, category, check metadata and checked time. **Copy details** copies that same technical payload whether expanded or collapsed. Unknown diagnostics use conservative summary text rather than guessing a cause or recovery.

The repair badge and **Start repair session…** footer still open the existing confirmation flow; expanding or copying never starts repair. Failure classification, the 60-second persistence delay, immediate clearing on recovery and warning suppression are unchanged. Details do not fetch additional logs or imply that an unsafe lock is stale or safe to remove.

## Storage and retention

- Path: `<selected-workspace>/.pivan-state-log/local-ci-history/YYYY-MM-DD.jsonl`
- Availability: development and production builds
- Retention: files older than 30 days are pruned at workspace startup and before append; the 30-day boundary is retained
- Safety: `.pivan-state-log/` remains ignored by git and both backend/frontend file-watcher routing, so history writes do not request another local check
- Failure mode: directory creation, pruning, locking, serialization, append, and flush errors are diagnostic-only and never replace the monitor result
- Append integrity: writers use an in-process mutex plus an OS file lock and write each JSONL record with its trailing newline as one append buffer, reducing same-machine multi-session concatenation risk

Malformed or unclassifiable artifacts are preserved for manual inspection as `history-integrity` diagnostics. History is local-only and is never uploaded by Pivan.

## Schema version 1

Each JSONL line contains:

| Field               | Meaning                                                                                      |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `schemaVersion`     | Schema version (`1`)                                                                         |
| `eventId`           | Unique identity within the current app session                                               |
| `timestamp`         | UTC occurrence time                                                                          |
| `eventKind`         | `error` or `recovery`                                                                        |
| `appSessionId`      | Process-session identity; regenerated on app restart                                         |
| `workspaceIdentity` | Canonical selected-workspace path when available                                             |
| `source`            | Always `local-harness`                                                                       |
| `monitorStage`      | Local validation/prerequisite/runner stage or scheduler/request/snapshot orchestration stage |
| `state`             | Observed `failed`, `unavailable`, or recovery `passed` state                                 |
| `summary`           | Existing local monitor summary                                                               |
| `failingChecks`     | Local failing-check name/status/conclusion facts                                             |
| `diagnostic`        | Existing bounded local diagnostic, or bounded orchestration error text                       |

The logger does not add process environment, stdin, GitHub/PR payloads, remote CI records, or unbounded stdout/stderr.

## Occurrence and recovery semantics

Every observed failed or unavailable local-harness result is appended, including identical results from separate monitor runs. Scheduler start/request and snapshot listener/emission failures append separate unavailable orchestration occurrences.

After this app session successfully writes one or more local errors for a workspace, the next passing local-harness snapshot writes one recovery event and resets the in-memory latch. A new app session never reads persisted history to infer a recovery. GitHub-backed workspace and task PR CI remain outside this history.

## Category policy

Retained records and current local Check diagnostics are classified with stable, bounded signatures so the toolbar and repair prompt can separate real task-state corruption from recoverable local noise.

| Category                      | Severity            | Typical signature                                                                                           | Operator semantics                                                                                                                                                                                                   |
| ----------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actionable-failure`          | Actionable failure  | `local-check-failure`                                                                                       | Start a bounded local harness Check repair session if the live failure remains.                                                                                                                                      |
| `generated-progress-drift`    | Actionable failure  | `generated-progress-drift`                                                                                  | Generated summaries/checklist progress drift still needs repair or inspection when it was not repaired in the same run.                                                                                              |
| `repaired-generated-progress` | Recoverable warning | `generated-progress-repaired`                                                                               | The local Check repaired generated progress before continuing; rerun/observe rather than treating the retained line as an actionable task-state failure.                                                             |
| `active-task-lock-warning`    | Recoverable warning | `active-task-lock-warning`                                                                                  | Retained ownership in intermediate lanes is non-failing in both validation modes, regardless of execution outcome. No lock action is required; independent schema, terminal and malformed-lock guards remain strict. |
| `active-schema-drift-warning` | Recoverable warning | `active-repository-worktree-field-drift`, `active-pull-request-field-drift`, or `active-last-updated-drift` | Bounded to active/in-flight local Check noise. Terminal verification, finalization, and strict validators still fail canonical terminal schema drift.                                                                |
| `local-check-runtime-skew`    | Recoverable warning | `local-check-runtime-skew`                                                                                  | The installed `pivan-harness` runtime is too old to accept/pass the local-check noise-policy flag; update/install the bundled runtime rather than repairing task state.                                              |
| `ignored-scratch-kanban`      | Ignored scratch     | `scratch-kanban-schema-drift`                                                                               | `kanban.json` under task-local `tmp/**`, `smoke-workspace`, or equivalent scratch trees is excluded from local-check canonical validation. Canonical `epics/**/T*/v*/kanban.json` remains strict.                    |
| `scheduler-unavailable`       | Recoverable warning | `scheduler-request-unavailable`                                                                             | The GUI requested a local Check before the scheduler was running; wait for startup or request another run.                                                                                                           |
| `history-integrity`           | History integrity   | `malformed-jsonl-record` or `concatenated-jsonl-records`                                                    | Preserve for diagnostics; do not present as task-state corruption.                                                                                                                                                   |
| `recovery`                    | Recovery            | `local-check-passed`                                                                                        | Same-session local Check recovery evidence; no repair needed.                                                                                                                                                        |

Otherwise valid retained locks are accepted in both validation modes in Coding (displayed Implementation), QA, Review/PR and Integrate. Retention does not depend on checklist lifecycle profile, ordinary substate or execution outcome: failed, blocked, timed-out, cancelled, idle and succeeded attempts are included, as are schema-valid null scheduler/runState values. In particular, Review/PR + CI failed + failed is not an unsafe lock. Retained ownership does not prove active execution, conflicting ownership, expiration or permission to claim/run the task. Validation leaves lock and task-state bytes unchanged.

Intake and Done locks fail with an explicit `retained task lock conflicts with lane=…` diagnostic. Finalized Done checklists and Done evidence pending do not turn those conflicts into warnings. Reconcile lane and retained ownership through the task lifecycle; do not blindly delete locks. No record migration or automatic repair is performed. Installed behavior changes only after an authorized packaged-runtime upgrade.

Independent guards remain strict: malformed locks, missing checklists, invalid schema/lanes/run states, terminal evidence, ownership/admission, failed CI and finalization. Done evidence pending in an intermediate lane still requires terminal verification; its failures identify the evidence condition rather than claiming the execution outcome makes a lock unsafe. Close-eligible intermediate retention keeps its existing diagnostic. Out-of-scope locks remain non-blocking in scoped validation, but unrelated schema/terminal-consistency errors are not waived; unscoped validation checks every canonical task.

Active-repository and active-PR metadata tolerances remain local-check-noise-policy-only. Blocked and terminal checklist profiles retain their existing strict schema rules in both modes; lock acceptance does not relax them.
