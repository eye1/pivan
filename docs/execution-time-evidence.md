# Execution-time start evidence

Velocity reads the optional top-level `implementationStartedAt` timestamp in
`kanban.json` as its **only** start source. It subtracts that instant from the
existing task completion timestamp. Missing, invalid or inverted starts exclude
an execution-time sample without removing the task's completion bar. Daily/Weekly
bucketing, minute units and the five-sample median floor are unchanged.

The chart never resolves transitions, reads session stores or filesystem dates,
or writes a migration. Exact and approved estimated timestamps are displayed
identically; provenance is retained separately for review.

## Migrated records use ordinary v1 timing (T1182)

The selected workspace's 41 completed schema2/3 records were converted through a
separate reviewed data PR before retiring the historical display/timing DTOs.
Full byte-exact preimages and an input/output manifest remain outside live task
discovery under `archives/kanban/T1182/`. There is no runtime migration or second
analytics path. Other unsupported records retain metadata warnings and strict
write/execution refusal; archive files are never loaded as current authority.

Ordinary v1 completion uses the latest valid Done transition by RFC3339 instant
before lazy trace fallback. Stored starts, transitions, PRs and running/blocked
scheduler claims were preserved, including failed CI. T1107's previously excluded
stored start now contributes its explicitly approved 45h57m59s sample. Missing,
invalid or inverted starts remain exclusions; completion bars, future-date guards,
units and the five-sample floor are unchanged. Per-task details use the same path.
Timing is not validation, closure, ownership, launch or deletion authority.

Data adoption requires compatible installed readers and coordinated writers;
source merge is not an app installation. Rollback requires matching converted
outputs/current ownership and the archived preimages with a compatible runtime,
not blind overwrite of legitimate observations made after conversion.

## Completion evidence (T1449)

Successful checklist status is required. The latest valid `toLane: Done`
transition still wins by offset-aware RFC3339 instant, including genuine reclose;
invalid/missing alternatives and `phase: done` in another lane do not win.
Without that evidence, the backend accepts only this bounded historical trace
compatibility, not general natural-language inference:

- A top-level `### YYYY-MM-DD HH:MM` entry, with or without ` — label`, must
  contain an unindented affirmative result bullet beginning exactly
  `- Canonical task-finalize returned RESULT: finalized` or
  `- Canonical finalizer returned RESULT finalized`. `finalized-partial` also
  qualifies only when the lifecycle itself persisted; the unfinished tail is not
  certified successful.
- The result must be followed by a comma/semicolon and an exact clause
  `lifecycle persisted` or `lifecycle persisted and lock removed`, delimited by
  comma, semicolon, period or end of line. Labels, Done handoffs, worker/CI/PR
  success, intentions, quotes, indented/fenced examples and HTML comments do not
  establish closure. Entries whose labels contain `example`, `hypothetical`,
  `template` or `quoted` are excluded. Another heading ends the entry.
- One supported close establishes the date. Multiple different close dates
  without an explicit dated `- Canonical checklist status: 🟡 In progress.`
  boundary are ambiguous, not an earliest/latest-heading shortcut. That boundary
  clears the old close; a supported later close establishes the new cycle.
  Same-minute duplicate observations are stable. Reversed event chronology,
  malformed/undated event entries or an unreclosed boundary yield unknown.
- Legacy minute precision keeps the existing unzoned summary convention
  (`YYYY-MM-DDTHH:MM:00`), not an invented timezone or exact internal write instant.
  This is a closure observation, not authority for historical start recovery.

Cleanup, CI observations, lane reaffirmation and arbitrary later headings cannot
change a supported completion. Unsupported history stays nullable/unbucketed;
dated completions with missing/invalid/inverted starts still count as bars but
exclude execution samples. The frontend has no second history parser. No scan or
render rewrites task files, adds starts or backfills dates. Checklist `Closed at`
and `Closure ID` facts are deliberately not a new display fallback here: proving
their current lifecycle would require the separate committed-history contract.
Retention continues using that independent proof; neither display date authorizes
deletion. Board `terminalAt` retains its generic activity-heading compatibility,
sharing one optional trace read with the stricter completion projection.

The shared `tooling/fixtures/completion-evidence.json` is asserted through the
native scanner and Daily/Weekly analytics regression boundaries. Content-only
domain/application tests protect parsing, read-only scans and lazy reads. The
historical examples are sanitized; no exact replacement live total is promised.
Receive this read-time correction through a separately authorized compatible app
update; source merge does not install or restart the operator app.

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
