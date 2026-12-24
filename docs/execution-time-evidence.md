# Execution-time start evidence

Velocity reads the optional top-level `implementationStartedAt` timestamp in
`kanban.json` as its **only** start source. It subtracts that instant from the
existing task completion timestamp. Missing, invalid or inverted starts exclude
an execution-time sample without removing the task's completion bar. Daily/Weekly
bucketing, minute units and the five-sample median floor are unchanged.

The chart never resolves transitions, reads session stores or filesystem dates,
or writes a migration. Exact and approved estimated timestamps are displayed
identically; provenance is retained separately for review.

## Migrated records use ordinary v1 timing

Converted records use the ordinary v1 analytics path and the same display/timing DTO.
Unsupported records retain metadata warnings and strict write/execution refusal;
archive files are never loaded as current authority.

Stored starts, transitions, PRs, failed CI and running/blocked scheduler claims
retain their independent facts. Per-task details use the same timing path as the
chart. Timing is not validation, closure, ownership, launch or deletion authority.

Data adoption requires compatible installed readers and coordinated writers under
[runtime delivery](components-overview.md#runtime-dependencies-and-delivery). Rollback requires matching converted
outputs/current ownership and the archived preimages with a compatible runtime,
not blind overwrite of legitimate observations made after conversion.

## Completion evidence

Successful checklist status is required. The latest valid `toLane: Done`
transition by offset-aware RFC3339 instant supplies the completion time, including
on reclose. Invalid timestamps and `phase: done` in another lane do not count.
Done tasks without a valid transition stay undated in analytics. Trace prose,
activity headings, CI or worker outcomes and checklist `Closed at`/`Closure ID`
are not completion sources. No scan or render rewrites task files or backfills dates.
[Board terminal age](backend-architecture.md#task-metadata-and-workspace-scanning)
and [retention](task-scratch.md#automatic-terminal-task-retention) have independent
rules; analytics dates do not authorize cleanup.

## Writers and compatibility

New manual and guided automatic launches persist a timezone-aware first-start
instant and verify it by rereading metadata before releasing startup ownership.
A valid existing field is preserved across retries. When a newly accepted launch
has only legacy transition evidence, the writer can materialize its earliest
valid start; invalid/contradictory evidence fails visibly rather than selecting a
later retry. Normal legacy Resume without a new launch fact remains exempt and
does not manufacture a timestamp.

The explicit implementation/coding phase helper also establishes/preserves the
field. Other phase and cost updates preserve it without synthesizing a start.
A legacy Done/reopen boundary requires evidence of an original start before that
boundary; a later rework entry cannot stand in for the first execution. A valid
canonical start remains authoritative across reopening.
After uncertain prompt submission or failed persistence, retain the existing
session/claim and use normal recovery; never blindly launch a second worker.

The field is optional for schema-v1 legacy compatibility in the **updated**
TypeScript, Rust and packaged Python consumers. Older installed versions reject
unknown top-level fields. Deliver compatible app and harness readers/writers
before enabling new writes or merging a historical data patch into a workspace
used by an older app. Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery);
never bypass an old validator.

## Repository values, finalization and corrections

The chart uses stored fields only, with no lower sample floor. An absent field on a launch recorded before the writers existed is
not proof that the writers failed.

New repository values supplied to the phase helper must use JSON `null` for
absence, not `"none"`, `"pending"` or other frontend-rejected prose sentinels.
Use `--repository-json` to explicitly clear an optional repository field. Ordinary
updates preserve existing legacy repository values; they do not silently clean up
historical files. Real identifiers such as `feature/none` remain unchanged.

Finalization records a new completion after a task reopens. Its idempotency is
scoped to the current lifecycle, rather than any previous successful close.
Original events and the canonical first start are preserved. Finalization does
not retroactively reinterpret old completions or treat later trace activity as
proof of successful closure.

Historical corrections require a separately approved digest-bound manifest,
including sentinel-only changes and any completion observation. The review must
state whether a start is exact or a creation estimate (which includes queue time),
and disclose completion precision, before/proposed buckets and unresolved rows.
A successful finalizer result timestamp is an observation of closure, not the
exact internal write instant. Preserve original events, bind external evidence,
retain preimages/journal, refuse stale inputs, and verify zero-write repeat apply.
Missing Kanban records remain untouched. Conflicting chronology and unproven local
time remain unknown; never clamp a duration or apply a blanket timezone shift.

Apply [runtime adoption](components-overview.md#runtime-dependencies-and-delivery) to writer changes.
Historical integration still requires installed-reader compatibility verification
and separate manifest approval.
