# Local CI error history

Pivan retains bounded local evidence for the Editor toolbar's `local-harness` Check so repeated failures can be analysed after the current Redux snapshot changes.

## Storage and retention

- Path: `<selected-workspace>/.pivan-state-log/local-ci-history/YYYY-MM-DD.jsonl`
- Availability: development and production builds
- Retention: files older than 30 days are pruned at workspace startup and before append; the 30-day boundary is retained
- Safety: `.pivan-state-log/` remains ignored by git and both backend/frontend file-watcher routing, so history writes do not request another local check
- Failure mode: directory creation, pruning, locking, serialization, append, and flush errors are diagnostic-only and never replace the monitor result

Malformed or unclassifiable artifacts are preserved for manual inspection. History is local-only and is never uploaded by Pivan.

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
