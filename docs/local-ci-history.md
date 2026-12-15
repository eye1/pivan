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
- Append integrity: writers use an in-process mutex plus an exclusive file lock that waits at most five seconds, and write each JSONL record with its trailing newline as one append buffer, reducing same-machine multi-session concatenation risk. A still-busy file skips that record with a diagnostic and arms no recovery ([shared-store coordination](git-workflows.md#maintenance-and-shared-store-coordination))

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

| Category                      | Severity            | Typical signature                                                                                           | Operator semantics                                                                                                                                                                                |
| ----------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actionable-failure`          | Actionable failure  | `local-check-failure`                                                                                       | Start a bounded local harness Check repair session if the live failure remains.                                                                                                                   |
| `generated-progress-drift`    | Actionable failure  | `generated-progress-drift`                                                                                  | Generated summaries/checklist progress drift still needs repair or inspection when it was not repaired in the same run.                                                                           |
| `repaired-generated-progress` | Recoverable warning | `generated-progress-repaired`                                                                               | The local Check repaired generated progress before continuing; rerun/observe rather than treating the retained line as an actionable task-state failure.                                          |
| `active-task-lock-warning`    | Recoverable warning | `active-task-lock-warning`                                                                                  | Historical/older-runtime notice for normal retained active ownership; current validation emits no routine warning. No lock action is required; terminal and malformed-lock guards remain strict.  |
| `active-schema-drift-warning` | Recoverable warning | `active-repository-worktree-field-drift`, `active-pull-request-field-drift`, or `active-last-updated-drift` | Bounded to active/in-flight local Check noise. Terminal verification, finalization, and strict validators still fail canonical terminal schema drift.                                             |
| `local-check-runtime-skew`    | Recoverable warning | `local-check-runtime-skew`                                                                                  | The installed `pivan-harness` runtime is too old to accept/pass the local-check noise-policy flag; update/install the bundled runtime rather than repairing task state.                           |
| `ignored-scratch-kanban`      | Ignored scratch     | `scratch-kanban-schema-drift`                                                                               | `kanban.json` under workspace `scratch.noindex/`, task-local `tmp/**`, or `smoke-workspace` fixtures is excluded from local-check canonical validation. Canonical `epics/**/T*/v*/kanban.json` remains strict. |
| `scheduler-unavailable`       | Recoverable warning | `scheduler-request-unavailable`                                                                             | The GUI requested a local Check before the scheduler was running; wait for startup or request another run.                                                                                        |
| `history-integrity`           | History integrity   | `malformed-jsonl-record` or `concatenated-jsonl-records`                                                    | Preserve for diagnostics; do not present as task-state corruption.                                                                                                                                |
| `recovery`                    | Recovery            | `local-check-passed`                                                                                        | Same-session local Check recovery evidence; no repair needed.                                                                                                                                     |

Normal retained locks on In progress and Blocked tasks are accepted in both validation modes when the lane is Intake, Coding, QA, Review/PR, or Integrate, independently of every schema-valid scheduler `runState` (including failed, blocked, timeout, cancelled, succeeded, idle and null) or a schema-valid null scheduler. This includes Review/PR + Blocked after a failed attempt and operator waits with either Needs operator or PR open substate. The display substate and execution outcome are context, not permission. Blocked schema validation stays strict in both modes.

A retained lock records ownership, not necessarily live execution. Healthy retained ownership is quiet in default local Check, scoped and full-workspace validation; explicit inspection of `.lock` and `kanban.json` retains owner/activity facts. Historical warning categories remain readable for older runtimes and retained history. Validation leaves lock and task-state files unchanged, including foreign-owner locks; acceptance grants no claim, resume, merge, Done, failed-check waiver or cleanup authority. Unknown run states, missing required schema keys and independent lifecycle/terminal-evidence failures remain failures. No lock action is required solely because an attempt ended.

Active-repository and active-PR metadata tolerances remain local-check-noise-policy-only. Explicit strict schema validation, malformed-lock checks, terminal verification, and finalization are not relaxed. Done evidence pending still goes through terminal verification before active-lock classification; existing stale Done-lock and close-eligible diagnostics are unchanged.
