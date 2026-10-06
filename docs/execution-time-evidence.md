# Execution-time start evidence

Velocity reads the optional top-level `implementationStartedAt` timestamp in
`kanban.json` as its **only** start source. It subtracts that instant from the
existing task completion timestamp. Missing, invalid or inverted starts exclude
an execution-time sample without removing the task's completion bar. Daily/Weekly
bucketing, minute units and the five-sample median floor are unchanged.

The chart never resolves transitions, reads session stores or filesystem dates,
or writes a migration. Exact and approved estimated timestamps are displayed
identically; provenance is retained separately for review.

## Read-only historical analytics (T1176)

Native scanning projects `historicalExecutionTiming` separately from executable
Kanban and the stricter `historicalKanban` display DTO. Only schema2/3 records with
canonical `✅ Done` checklist status, Done/Complete metadata, no physical task lock
or owner, and absent/null or succeeded/running scheduler without Stop/Pause requests
qualify. A retained running claim is admitted **only for statistics**; its existing
metadata warning and execution/mutation refusal remain unchanged.

The projection reads only the stored top-level start, never reconstructing it.
Its completion uses the latest valid Done transition by RFC3339 instant, before
existing lazy trace fallback, just like v1. This can correct a historical task's
completion bucket when later trace bookkeeping previously determined its date.
Missing/invalid/inverted starts remain exclusions; completion bars, future-date
checks, units and the five-sample display floor are unchanged. Shared per-task
execution-time readers use the same derivation. No historical file, unknown field,
receipt, journal or scheduler is rewritten or replayed; timing is not validation,
closure, ownership, launch or release authority. Unsupported/conflicting records
stay conservative. Receive the change through a separately authorized compatible
app update; source delivery does not certify installed-app behavior.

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
used by an older app. A source merge alone does not upgrade an installed app.
Release/install authority remains separate; do not bypass an old validator.

## Reviewed historical normalization

T0969's one-workspace recovery is an explicit, approval-gated operation, not an
application feature or a general migration framework. It preserves an existing
valid field, otherwise resolves:

1. Valid existing implementation transitions or explicit historical start markers.
2. The first user prompt in a verifiably linked original implementation session.
3. The original workspace file's filesystem Created/birth timestamp.
4. The persisted `Created at` timestamp **inside** `checklist.md`, when file birth
   is unavailable or later than completion.

The last two are operator-selected estimates, not proof of execution launch.
Creation can precede work and include planning/queue time. File copying,
replacement and identity migrations can change filesystem birth time. Never use
birth time from a fresh worktree or substitute mtime, ctime or Git timestamps.
Do not replace contradictory explicit starts with an optimistic fallback. Reject
unavailable or inverted final estimates; do not clamp negative durations. Zero
recovery durations are unknown: leave `implementationStartedAt` absent/null and
do not append a recovery event. These tasks retain completion bars but contribute
no execution-time sample. Do not persist a zero-duration estimate as known work.

The review binds input/evidence digests, original-file birth identity when used,
source method and timestamp, proposed field/provenance, duration and output
digest. Existing valid transition starts also need field materialization. Tasks
without Kanban metadata and records incompatible with a consumer stay separate
from accepted candidates. Apply only the approved, still-current manifest in an
isolated worktree, with atomic per-file writes, backups/journal and idempotency.
Preserve task status, lane, scheduler, completion derivation and trace history.

## Recent exclusions and lifecycle repair

T0994 found rollout-window omissions as well as older schema and chronology
problems. An absent field on a pre-upgrade launch is not proof that updated launch
writers failed. The chart remains field-only; there is no automatic historical
migration or lower sample floor.

New repository values supplied to the phase helper must use JSON `null` for
absence, not `"none"`, `"pending"` or other frontend-rejected prose sentinels.
Use `--repository-json` to explicitly clear an optional repository field. Ordinary
updates preserve existing legacy repository values; they do not silently clean up
historical files. Real identifiers such as `feature/none` remain unchanged.

Finalization records a new completion after a task reopens. Its idempotency is
scoped to the current lifecycle, rather than any previous successful close.
Original events and the canonical first start are preserved. This writer fix does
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

Receive these writer fixes through a compatible app/runtime update. Source merge
alone does not update the installed app; historical integration still requires
installed-reader compatibility verification and separate manifest approval.
