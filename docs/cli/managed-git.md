# CLI — Managed Git and workspace publication

← [Command index](../pivan-harness-cli.md)

Inspect operation records and index locks, or publish approved workspace maintenance.

## Managed Git operation records

All recorder work reads this storage/coverage core,
[reader/schema](#reader-and-downstream-producer-contract) and
[atomicity/failure](#atomicity-bounds-and-failure-semantics). Native adapter or lock
correlation changes add [native observations](#native-coverage-and-current-index-lock-observations);
helper interval changes add [helper-held locks](#helper-held-index-lock-intervals).
Coverage/attribution work also uses the [coverage matrix](#cumulative-managed-coverage-and-explicit-limits).
For a single diagnostic lookup, read this core plus the reader contract; add the
relevant correlation/failure sections before interpreting unknown results or changing producers.

Managed CLI/Pi Git adapters record production diagnostics without enabling Redux
or performance logging. The canonical owner is `managed_tools.py` (the same
self-contained source ships in CLI, installer and native adapter layouts).
Native managed Git Command builders use this same recorder with producer `native`;
there is no Rust journal. This boundary does not claim coverage for external/absolute
Git, scrubbed PATH, or hooks where Git's own exec-path takes precedence. `gh` itself is not a Git record; actual adapter-routed Git children
are. Selection/version and repository-identity probes are not operations and do
not enter the caller's private Trace2 stream. Requested Git keeps its Trace2.

The store is `<selected-workspace>/.pivan-state-log/git-operations/`, or
`$PIVAN_STATE_LOG_DIR/git-operations` when explicitly routed. The shipped workspace
ignores `.pivan-state-log/`; synthetic/legacy workspaces must retain that namespace
ignore or explicitly route diagnostics outside their Git inputs. The default store
keeps its dot-named namespace because Spotlight skips hidden directories, so
record churn never reaches `mds`; a guard test fails if the store path loses its
only hidden (or `.noindex`) component.

The recorder skips an operation whose resolved repository (checkout, Git directory
and common directory) lies entirely outside the selected workspace, the
repositories root and the worktrees root (`PIVAN_REPOSITORIES_ROOT` /
`PIVAN_WORKTREE_ROOT`, else their Application Support defaults). Throwaway
repositories such as test fixtures in the OS temp folder therefore produce no
record and cannot evict useful ones. Git still runs unchanged; the skip is not a
store failure. Unresolved identities (unsupported routing, clone/init, non-repository
commands) are still recorded with their uncertainty. Pivan's harness pytest
sessions route their own store into session temp, so an inherited real workspace
is never written.

**Read-only queries are recorded only when they fail.** `read_only_query` in
`managed_tools.py` admits an exact allowlist of argv forms that cannot take a Git
lock under their actual environment: the [inspection categories](#atomicity-bounds-and-failure-semantics) except `diff`
(whose worktree refresh ignores optional locks), and excluding `log`/`show --output`,
`grep -O` and `describe --dirty`/`--broken`; `config` only in get/list forms;
`remote` with no subcommand, `-v` or `get-url`; `symbolic-ref` reading one name;
`branch` only listing or `--show-current`. It also requires optional locks to be
off: effective `GIT_OPTIONAL_LOCKS=0` (the adapter default) or `--no-optional-locks`.
Unknown options, aliases, redacted categories, an explicit caller value other than
`0`, a recorded parent (`PIVAN_GIT_PARENT_OPERATION`, including helper intervals)
and `helper-run` callers with pre-assigned IDs all keep the up-front record. A
qualifying query runs with no store transaction, identity probe or lease. Exit 0
or 1 writes nothing. Exit 128 or higher, a signal or a spawn failure writes one
terminal schema-v1 snapshot after the fact: identity is resolved then, the child's
PID/birth observed at spawn is kept, and no lease exists. Such a record describes
an ended process and is never a lock `candidate`; a lock-refused query becomes a
`historical-failure` reference. A still-running read-only query holds no lock, so
missing records for running queries lose no lock evidence. Every other command
keeps the up-front intent, live lease, running snapshot and terminal result.

No producer adds Git ignores/configuration or changes the target repository. No global discovery,
hooks, daemon, content logging or Git-lock mutation is introduced.

The shared namespace may already be owner-controlled 0755 (for example from
local-CI history) or 0700. Both recording and reading admit it only when it is
owned by the effective user, non-symlink and not group/world writable. Existing
namespace permissions and sibling history bytes are never changed. Fresh
namespaces are created 0700; the child `git-operations` must remain private 0700,
with files 0600, including when explicitly routed. Unsafe objects are refused,
not adopted or repaired with chmod.

## Reader and downstream producer contract

A stable reference is **physical store path + operationId**, not a PID or a task
copy of the record. One collision-resistant 32-hex operation ID identifies one actual Git process
or one attempted [helper index-lock interval](#helper-held-index-lock-intervals); never both.
Adapter-routed nested children receive distinct IDs and optional parent references.
Use the installed read-only single-ID route:

```bash
pivan-harness git-record <32-hex-operation-id>
pivan-harness doctor --json
```

`git-record` returns JSON `{availability: "available", store, record, observation}` and exit 0. Output is one compact line when piped and indented on a terminal or with `--pretty` (same document); `git-record --help` explains where IDs come from.
The additive `observation.terminalOutcome` is `observed` or `unobserved` from the saved
lifecycle, and `processActivity` is always `not-assessed`: a running snapshot does not
assert current liveness. Existing schema-v1 snapshots remain unchanged. Lookup returns
`{availability: "unavailable", reason}` and exit 1 for missing/expired/unsafe/
corrupt/unsupported records. Invalid IDs are rejected before lookup; reads create
nothing. Failure responses add a finite `category` and static `recovery` guidance
without raw exception text: `routing-unavailable`, `unsafe-storage`,
`permission-denied`, `storage-missing`, `storage-full`, `store-busy`,
`record-unavailable`, `recording-failed`, or `storage-io`. Existing `reason` fields
remain compatible. These fields also explain failures before a writable store or
health marker exists; they are current observations, not proof of earlier writes.
There is no unbounded listing/search API. Python consumers use
`read_operation(id, env)` with the same semantics. Consumers ignore additive
unknown fields; unsupported schema and missing required lifecycle facts are not
success. Native producers use this owner rather than a Rust journal copy; instrumenting
an adapter-launched process a second time is forbidden.

Schema version 1 snapshots contain:

- `schemaVersion`, `operationId`, monotonic `revision`, `producer` (`managed-adapter`, `native`,
  or `helper-index-lock`), closed `category` (unknown Git operations/options become redacted;
  helper intervals use `index-lock`).
- `repository`: physical `checkout`, `gitDir`, `commonDir`, active `index` path
  including `-C`, explicit Git/worktree directories and `GIT_INDEX_FILE`; observed
  device/inode facts where present, or explicit uncertainty reasons. A missing
  index stat is an observation, not ownership proof. Scoped helper-private child indexes use
  `scope: helper-private`, a SHA-256 `pathDigest` and available device/inode instead of the
  raw temporary path; they cannot match the real index interval. Unsupported routing and
  non-repository commands retain uncertainty rather than inventing a checkout.
  Clone/init destination operands and unknown aliases deliberately remain
  unresolved; their launch cwd must not be mistaken for a verified target.
- `launcher` and `git`: observed `pid`, `birth` (Darwin proc_bsdinfo timeval or
  Linux start ticks), `boot` (Darwin boot timeval or Linux boot ID), and unavailable
  reasons. PID/birth observations never assert current liveness; PID reuse and
  reboot require matching complete identities in any later observation.
- `context`: allowlisted available canonical `taskPath`, `sessionId`, `toolCallId`
  and explicit environment provenance, **not consent or authority**; nullable
  `parentOperationId`. Identifiers are 1–160 ASCII letters/digits or `_.:|-`,
  including Pi pipe-bearing call IDs; controls, spaces and oversized values are
  omitted at ingestion and storage projection. No transcript/receipt contents are copied.
  The production Pi delegate/native capture exports only diagnostic
  `PIVAN_GIT_DIAGNOSTIC_SESSION` / `PIVAN_GIT_DIAGNOSTIC_CALL` after capture,
  discarding receipt/invocation/owner capabilities before user code. The session
  is Pi's actual session ID, not the externally assigned RPC ID. Each delegate
  invocation clears inherited aliases; unsupported capture paths retain absence
  rather than another call's identity. Nested adapter children can inherit that
  invocation's facts. Legacy origin-session/call environment remains accepted
  for compatible producers when the diagnostic key is absent; neither namespace
  is authorization. Native background builders strip both namespaces.
- `intentAt`, `startedAt`, `updatedAt`, `finishedAt` Unix-second timestamps;
  `lifecycle` (intent, running, exited, spawn-failed); nullable observed `exitCode`
  or `signal`. Exited/zero means only that Git's process exited zero, not that a
  task, publication or higher-level transaction completed.

`OperationStore.begin` admits the sanitized intent and returns a writer holding a
lifetime lease. `writer.update(pid=...)` records observed start identity;
`writer.update(returncode=...)` records **only an observed wait result**;
`writer.close()` releases the lease without fabricating a terminal outcome.
Revision comparison plus exclusive admission prevents overwriting a different
operation or stale revision. Never infer safe-to-retry from a missing record.
The actual-process supervisor uses `writer.finish` for an observed wait/spawn
failure: at most four terminal persistence attempts, each with the unchanged
100 ms transaction admission and 20 ms between failed attempts (about 460 ms
lock/backoff budget, excluding filesystem IO/scheduling). It reconciles only an
exact attempted snapshot after uncertain replacement and retries its directory
sync without creating a new revision or child. An observed result can supersede
an unwritten start observation; an exactly replaced start can be reconciled first.
Conflicting revisions/unsafe records are not adopted or overwritten. Helper
interval updates keep their separate, non-retrying lifecycle.

## Native coverage and current index-lock observations

`managed_git_tools::command("git")` preserves native Command configuration and
streaming through the same signal-aware supervisor, using the already selected
backing executable. Native sync/manual/run helpers (`git_ops.rs`, `git_ops/sync.rs`),
diff/head reads (`git_ops/inspection.rs`), image object/size/streaming reads
(`git_image.rs`), workspace initialization (`workspace_ops/setup.rs`) and task publication
checks (`task_created/publication.rs`) all join this boundary, and their read-only
queries follow the recorder's [failure-only rule](#managed-git-operation-records).

The Git status scan (`list_all_git_changes`) is the exception: it is direct and
unrecorded. Discovery reads `.git` entries without running Git, and each repository's
status query runs the selected backing executable through
`managed_git_tools::direct_query()`, with no Python supervisor, no record, the
adapter `PATH` for children, `GIT_OPTIONAL_LOCKS=0` and the existing refusal of
redirected `GIT_DIR`/`GIT_WORK_TREE`/`GIT_COMMON_DIR`/`GIT_INDEX_FILE`. Scan errors
still reach the Git panel. Direct Git matches
in native test modules are fixture setup, not production bypasses. Selection and
identity probes remain intentionally unrecorded; unsupported/non-checkout commands
still receive a record with unresolved repository identity. No selected workspace
means the shared store is unavailable, not that Git did not run.

Native selected workspace routes the store without inventing task ownership.
Background/inspection remove inherited task/session context; publication checklist
checks explicitly supply the available canonical task. `gh` remains direct, with
ordinary records for actual adapter-routed Git children. Native errors may carry
at most eight compact store/ID references; lookups can be unavailable, expired or
unspawned, and references do not prove which operation caused a high-level error.
Each native reference is explicitly an attempted reference, with additive
`availability: unverified`, `reason: persistence-unverified` and bounded recovery
text pointing to `git-record` and doctor. IDs are allocated before spawn/persistence;
this sideband does not promise a record exists. No per-command health lookup is
added, and current healthy storage cannot retroactively verify a particular write.
Older consumers safely ignore these additive fields. No canonical record payload,
argv or command output is copied into that sideband.
Bounded retained error strings may omit a truncated sideband; missing provenance
always stays unknown.

Read-only native background snapshots optionally include `lockObservation`:
observation ID, start/completion times (Unix milliseconds), physical checkout and
Git-selected index/lock paths, presence (`present`, `absent`, `unknown`), optional
physical device/inode/type/time facts, candidate references and explicit reasons.
The observer never opens the lock, writes Git state, deletes a lock or scans
processes. It rechecks descriptor-relative lock/parent identity around correlation;
nonregular, inaccessible or replaced objects are unknown. Git resolves index
symlinks for locking: stderr can name an alias even when its target lock is the
actual blocker. Do not infer the physical lock from that string alone.

Holder inspection is currently **unsupported** on all platforms
(`holder-inspection-unavailable`). Matching checkout, physical Git-directory and
index routing plus a fresh PID/birth/boot match can identify a **candidate operation**,
not a verified holder or historical creator. External holders and crash leftovers
remain unknown. Correlation examines at most 2052 store entries, the newest 64
snapshots within a 100ms read window, and eight references from the last 15 minutes;
truncation, malformed/pruned records and lookup failure are explicit. It is not an
exhaustive search. Use the canonical single-ID reader for details.

Snapshot reads reserve native sequence before IO and discard obsolete root,
selection-generation or ordered completions. Existing status-completion/native
subscription/reconnect lifetimes coalesce observation, including when the development gate denies sync, without a timer or mutation permission. The Git selector binds current
facts to checkout, reported index path and diagnostic time. Fresh matching absence
relabels the old failure as history without success, pending-path clearing, navigation
or suppression of newer ahead/network/other errors. Unbound/alias/older diagnostics
remain historical/unknown. Missing optional fields support older producers safely.
Helper intervals use the same canonical owner and never upgrade candidate correlation
into verified ownership.

## Helper-held index-lock intervals

The [Pivan-taken index lock](../git-workflows.md#managed-git-mutation-locking) records one attempted admission in the same store, with
producer `helper-index-lock`, category `index-lock`, ordinary repository/context/parent
fields and a `helper` object. Its closed `purpose` is `content-status`, `content-commit`,
`task-finalize`, `task-finalize-dry-run` or `unspecified`; content purposes remain readable historical values, not current producers. Explicit caller task and available
session/call context are facts, not authorization. `helper.process` contains the helper's
PID/birth/boot; `git` remains unobserved. Each actual adapter-routed Git child keeps its
own record and scoped `parentOperationId`. A context-local copied environment is reset
on nested/exceptional exit; no process-global current-task assignment is made.

The initial `intent` precedes exclusive open where diagnostics are available. Only the
original successful open/fstat permits `helper-held` with `acquiredAt` and physical
device/inode. `helper-ended` records observed interval exit, `endedAt`, and independent
`outcome: returned|raised|unknown`. It has no Git exit code and never certifies content
commit/finalizer success: refused and finalized-partial finalizers can return normally.
`helper-refused` means open was observed failing (`release: not-acquired`), not held.
Older readers reject unfamiliar helper lifecycle states as unavailable, not Git success.

`release` is `unlinked` only after the original same-inode unlink succeeds;
`index-replaced` only after a historical content reconciliation's successful replace was
explicitly observed (that producer is retired); `missing` when the path vanished without that evidence; `replaced`
when the path names a different object; otherwise `unobserved`. No final snapshot is
success by default. Intent/open/fstat/recording remain separate effects: interruption
can leave intent with an actual held lock, or helper-held after release. Failed writes
stop further updates to that writer and use the existing bounded health marker rather
than guessing the missed acquisition or replaying effects.

Fresh helper PID/birth/boot plus acquired device/inode matching the current stable lock
observation permits only a candidate reference. There is no fresh live-descriptor
inspector, so verified-holder remains unsupported. Replaced objects, missing process
identity and PID reuse cannot inherit a helper candidate. Ended/refused raised intervals
may remain historical-failure references after absence; they cannot revive a current
warning, assert release, hide an ahead refusal or authorize cleanup. Helpers never add
provenance bytes, another lock descriptor/protocol, acquisition retry, lifecycle writer,
content publication or broader release authority. Original close/inode-check/unlink and
historical private-index reconciliation retain their actual effect facts; retirement never rewrites history.

## Cumulative managed coverage and explicit limits

| Surface                                                                                                | Canonical recording / attribution                                                                              |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Managed CLI and Pi Bash actual Git                                                                     | One managed-adapter process record per actual execution, except read-only queries                              |
| Allowlisted lock-free read-only queries (adapter and native)                                           | Not recorded on exit 0/1; one after-the-fact record on exit ≥128, signal or spawn failure                      |
| Native Git status scan discovery and per-repository status queries                                     | Not recorded; discovery spawns no Git, queries run the selected Git directly                                   |
| Inherited gh/hook/nested Git                                                                           | Separate child record only when actually adapter-routed; parent references where available                     |
| Native sync/manual execution and diff/head inspection                                                  | Same embedded recorder, native producer; background operations do not invent task ownership                    |
| Native image/object/streaming, workspace initialization, task publication checks                       | Existing native Command boundary; publication supplies its known task                                          |
| Content status/commit and finalizer/dry-run/refused/partial helper intervals                           | One helper interval across distinct Git children, explicit object/process facts and candidate-only correlation |
| Selection/version/internal identity probes                                                             | Intentionally excluded; no recursion or caller Trace2 pollution                                                |
| Repositories resolved entirely outside the workspace, repositories and worktrees roots                 | Deliberately not recorded; Git runs unchanged                                                                  |
| External Git, explicit executable, replaced/scrubbed PATH, hook exec-path bypass                       | No guaranteed record; missing provenance is unknown                                                            |
| Unsupported routing, absent context/start/boot/holder inspection, pruned/corrupt/full/unwritable store | Explicit uncertainty/unavailable; neither exhaustive tracing nor creator/release authority                     |

This is identified managed coverage, not OS-wide interception or historical incident
attribution. Rollback preserves readable records.

## Atomicity, bounds and failure semantics

A bounded cross-process flock serializes snapshot replacement/pruning; lifetime
per-ID leases prevent eviction of current writers. An up-front record writes three
snapshots (intent, running, terminal) because each is reader-visible: intent shows a
pre-spawn crash, running carries the PID/birth that lock correlation needs, and the
terminal snapshot carries the result. An after-the-fact query record writes one
snapshot and no lease. Snapshot bytes are written to a
private temporary file, flushed/fsynced, atomically renamed, then the directory is
fsynced where supported. Readers see an old complete snapshot or a new complete
snapshot. Interrupted intent/spawn/identity/wait/finalization leaves incomplete
facts; nonterminal snapshots mean **unknown**, not live. The rename is not atomic
with Git's effect or index-lock creation. Filesystem/OS fsync semantics apply;
unsupported directory fsync and lack of device-level full-sync prevent a universal
power-loss durability guarantee.

The private store is 0700, files 0600; descriptor-relative no-follow directory and
regular-file checks reject symlinks, FIFOs, hardlinks and unsafe permissions.
The same user can still alter their own files; this is not protection against
malicious code running as that user. Limits are 1024 record/lease pairs, seven-day
age, 16 KiB per snapshot (at most 16 MiB canonical bytes), 2052 directory entries
examined, one-ID reads and 100 ms transaction-lock admission. Capacity held by
active writers degrades diagnostics instead of blocking Git. Pruning first expires
old records, then reclaims successful inspection-class snapshots before useful
causal records; within each priority it reclaims the oldest `updatedAt` first.
A routine snapshot must be from a known managed/native producer, `exited`, exit
zero with no signal, and an allowlisted inspection category (`status`, `rev-parse`,
`rev-list`, `ls-files`, `ls-tree`, `diff`, `log`, `show`, `cat-file`, `for-each-ref`,
`merge-base`, `ls-remote`, `check-ignore`, `check-attr`, `check-ref-format`, `describe`,
`blame`, `grep`, `show-ref`). This is a retention hint, **not proof of read-only
Git effects or index-lock ownership**; even status can refresh an index.

Helpers (held/ended/refused), mutations/mixed-use commands, failures/signals,
spawn failures, abandoned/nonterminal observations, unknown categories/producers
and older schema-v1 records without producer classification retain useful priority.
No new record fields, raw argv/output, journal or unlimited pinning are introduced.
Live leases always win, including a completed inspection whose writer still owns
its lease. The existing shared count/byte/age/entry bounds are unchanged: useful
records may borrow the entire capacity, but a full useful set must lose its oldest
eligible entry to admit a new operation. A flood of useful or simultaneously leased
operations can still displace evidence or exhaust admission. No seven-day minimum
retention or exhaustive historical attribution is promised. Routine completed churn
recycles its own eligible entries instead of repeatedly evicting useful records.

Pruning may remove expired incomplete records but never rewrites them successful.
Orphan temporary snapshots/leases are reclaimable under the same transaction/lease
rules. Canonical single-ID lookup remains available/unavailable under the same
schema-v1 contract; missing/pruned/unwritten records never mean no effect.

See also [Git execution and diagnostic failures](#git-execution-and-diagnostic-failures).

## Git execution and diagnostic failures

Managed Git retains argument boundaries, cwd, inherited streams and process
group. The requested CLI/Pi child defaults **unset** `GIT_OPTIONAL_LOCKS` to
`0`, not merely its internal identity probes. This suppresses Git's optional-lock-aware
refreshes even for mixed/unknown commands without claiming they are read-only.
Git 2.55.0's worktree `diff` refresh path does **not** consult optional locks. Native
read-only comparison and working-diff safety queries additionally pass
`-c diff.autoRefreshIndex=false` before the command. Arbitrary agent/user Git argv
is not rewritten; callers needing a non-refreshing diff should use that scoped option.
Required locks/writes (including add/commit) are unchanged and held required
locks still refuse normally; no lock is deleted. Explicit environment values
(including `1`, `0` or invalid values) retain Git's semantics, and explicit Git
`--no-optional-locks` still wins. Native builders retain their existing explicit
`0`; an explicit caller Command environment override remains effective. This is
the narrow inherited-environment exception, not an argv/alias safety classifier
or a guarantee for an explicit opt-in to optional writes.

The adapter supervises once, forwards INT/TERM/HUP/QUIT cancellation and
reproduces observed child signals. Group-delivered signals already reach Git;
forwarding can also deliver the signal to the direct child. Uncatchable supervisor
death may leave a child running and always leaves its outcome unknown. There is
no replay or timeout added to the actual Git execution. Diagnostic probes alone
have independent one-second/output bounds and cannot consume stdin or hooks.

Diagnostic failures do not change Git's result or interleave messages into its
parse-sensitive stdout/stderr. An `unavailable` marker is refreshed on each
recording failure when writable. Doctor shows `lastRecordingFailureAt` when the
marker is readable. Its bounded read-only check treats the failure as current
unless it finds a newer readable operation snapshot. It does not remove the
marker or repair history. Doctor reports inaccessible/unsafe stores unavailable.
A total storage failure may also prevent marking it; readable-store availability
is never a completeness claim or proof that a missing operation had no effect.
Finite terminal recovery improves
observed-result persistence, not guaranteed terminalization: permanent contention,
full/unwritable/unsafe storage or supervisor SIGKILL can leave an older intent or
running snapshot. That is an incomplete observation, never current liveness or a
synthetic exit. A post-replace sync failure may leave readable terminal bytes but
still degraded durability/health. No repair populates historical missing outcomes. Rollback may disable producers but
must preserve readable records.

## Explicit index-lock inspection and recovery

Passive background snapshots, `git-record` and doctor never delete locks. The
separate supported CLI first inspects an exact physical checkout:

```bash
pivan-harness git-index-lock inspect --checkout /exact/physical/checkout
# Read target, evidence, expectedEffect and limitations before confirming.
pivan-harness git-index-lock recover --checkout /exact/physical/checkout \
  --expect '<fresh confirmation from inspect>' --confirm-remove-lock
```

`git-index-lock --help` leads with this purpose and two-step flow before the limitations; JSON is indented on a terminal and one line when piped. Inspection is read-only and allocates no confirmation store. Its short-lived
confirmation (60 seconds) binds checkout, Git/common directory, active physical
index, parent and lock device/inode/type/ownership/metadata. Linked worktrees and
in-root alternate indexes use Git's actual routing, including physical index
aliases; exotic external indexes and symlink checkout roots refuse. A missing
index may be observed; unsafe existing indexes/locks (symlink/nonregular/hardlink,
foreign ownership or group/world-write) refuse. Lock age/size/content and absent
records never establish staleness. Task Start or past incident consent is not
confirmation for a current real checkout.

Recovery joins [managed Git mutation locking](../git-workflows.md#managed-git-mutation-locking)
without waiting (its standard lock file may be created), re-resolves routing,
collects bounded current macOS exact-path `lsof` and process-name evidence, then
rechecks target/routing/index/lock identities immediately before descriptor-relative
unlink. Any current Git process conservatively prevents eligibility, even if it
might belong to another checkout; any holder, unknown/denied/timed-out/oversized
inspection, replaced object or stale confirmation refuses. Linux/other platforms
currently refuse recovery; real macOS evidence is required, not a simulated pass.
Inspection can still report actual absence without running a holder probe.

**Residual race limit:** these are current observations, not historical creator
proof or an atomic compare-and-unlink operation. Unmanaged writers do not honor
the managed flock; a replacement after the final identity check can race unlink.
Do not confirm while uncontrolled writers might be active. Confirmation explicitly
accepts this disclosed bounded observation limit, not permission to kill processes,
ignore unavailable evidence or remove an unknown/live lock.

JSON distinguishes `present`, `already-absent` (no mutation), `removed`, `refused`
and `partial`. It reports the target, evidence/time, limitations, mutation and reason;
recovery also reports independent canonical recording health. An uncertain unlink
is `unlink-outcome-unknown`, never rollback or invented success. Post-unlink arrival,
index change or failed postcondition yields partial, with no second deletion. A
recording-health failure is not an undo of the filesystem effect. Output/exit state
is not Git synchronization: there is no automatic retry, sync, reset, stash, process
termination or change to old records. Reinspect before a new independently confirmed
attempt.

## Explicit workspace maintenance publication

`workspace-publish` is explicit managed persistence for operator-approved exact-path
maintenance in the selected primary workspace. It needs no task, task lock,
worker, feature worktree or PR. The conversation-aware agent owns approval and
maintenance suitability; edit or install approval alone is not publication approval.
File extensions/keywords are not authorization. Maintenance includes an existing
custom skill/package installed as supplied, scripts and dependency metadata
included: name each file with `--path`; regular and executable files keep their mode.
Developing or changing source/scripts/config/workflows and policy/safety/visibility
decisions keep their task/PR and independent safety gates; publication never
authorizes running the installed scripts.

```bash
pivan-harness workspace-publish --message "Approved reference maintenance" --path epics/E0005-example/content/reference.md --path epics/E0005-example/content/.gitkeep
pivan-harness workspace-publish --observe <full-original-sha>
pivan-harness workspace-publish --resume <full-original-sha> --path epics/E0005-example/content/reference.md --path epics/E0005-example/content/.gitkeep
```

Repeat `--path` for concrete literal files, never directories/globs; use
`--path=-leading-name.md` for a leading dash. Spaces, Unicode and pathspec-looking
names are literal. Selection uses the **whole working file**, not just its staged
portion. Both rename endpoints must be approved. A repeated selection already equal
to HEAD (including an already deleted missing leaf) is a no-op, not a new commit.
Unselected index entries and staged/unstaged/untracked bytes remain intact; ignored
artifacts, symlinks/unsafe parents, nested Git roots and selected hidden index flags
refuse. A temporary HEAD-based index creates the selected tree; a separate copy of
the original index reconciles only selected entries after verified commit success.
Private indexes live only in the admitted Git directory for this bounded Git
interval; they are not task attachments or a shared mutable compiler cache.

Admission requires a physical primary `.git` directory, existing main HEAD, no
merge/rebase/unmerged state, safe Git environment/metadata, one matching origin
fetch/push URL and **HEAD equal to actual remote main**. Every unpublished ancestor
refuses, even operational-only history; this command never imports automatic-sync
eligibility. Native/task helpers share the [common-directory mutation flock](../git-workflows.md#managed-git-mutation-locking).
Publication checks mutable Git state after acquiring it. The real index lock remains
held through commit, push and readback. Target/HEAD/index,
selected inputs, URL and remote ancestry are rechecked around effects. Same-user
unmanaged processes are not universally serialized; detected interference refuses,
not rollback. Ordinary hooks, non-force Git and provider protections remain intact.
Explicit publication does not depend on automatic sync or ask it to finish a partial result.

See also [Workspace publication outcomes and recovery](#workspace-publication-outcomes-and-recovery).

## Workspace publication outcomes and recovery

`workspace-publish --help` gives the purpose, approval responsibility, publish/observe/resume examples, result states and exit codes; JSON is indented on a terminal and one line when piped. JSON results carry `state`, `commit`, `paths`, `localCreated`, `pushAttempted`,
`indexReconciled`, `remote`, `ref`, `failure` and `nextAction`. Successful
`published` and `no-op` results carry `operationCount`; `pending`, `local`,
`unknown` and `refused` retain `operationIds` for diagnosis and recovery:

- `no-op`: no commit/push created. `pathProvenance` lists each selected path's
  last-changing historical `commit` (full SHA), `subject` and `remoteConfirmed`;
  `nextAction` summarizes them. Confirmation follows from the admitted HEAD matching
  actual origin/main, not a tracking ref. Missing history or diagnostic failure gives
  null fields and an unavailable message. The top-level `commit` remains null; history
  does not prove approval. `refused`: no admitted publication effect.
- `local`: a local commit exists but a later safety/reconciliation step refused.
- `pending`: remote observation does not confirm the original commit; retain the
  original failure (e.g. a rejecting hook), SHA and ref.
- `unknown`: an effect/remote readback could not be settled. This never means no
  commit or safe-to-retry. Timeout settles the owned process group without claiming
  rollback; a kill/interruption can still leave private state or locks to inspect.
- `published`: actual remote main equals or demonstrably contains the original
  commit; a preceding client failure remains a separate fact. Exit 0 is only
  `published`/`no-op`; other structured outcomes exit 3. Invalid arguments exit 2.

New commits carry a unique `Pivan-Workspace-Publish: <id>` trailer, not an approval
ledger. After interruption inspect HEAD/history and the original
[managed operation records](#managed-git-operation-records); observe the full original
SHA before retrying. `--observe` performs no commit/push or index reconciliation.
`--resume` requires a marked single-parent commit, exact original changed paths,
unchanged local HEAD, and remote still equal to its parent; an already-published
commit returns confirmation without another push. Recovery never creates a duplicate
commit. Remote advancement/divergence, missing ancestry/records, changed inputs or
foreign locks require exact reconciliation, never reset/stash/history rewriting,
force push, hook suppression or lock deletion. Missing records prove no absence of
effects. Recovery preserves the current index: an interrupted original selected-entry
reconciliation can remain unfinished even after remote confirmation. Inspect it
without discarding newer staging. This is a bounded recovery interface, not a second
Git scheduler, approval store or task-content replacement.

This exception grants no manual protected/base push or protection bypass. A provider
refusal is real; use a separately authorized normal route when necessary. Source
and fixture evidence do not prove live authentication, service protection acceptance
or installed adoption. Apply [installed-helper compatibility](runtime.md#installed-helper-compatibility)
when older runtimes report unavailable; no manual-main fallback is permitted.
Retired task-content and local-only artifacts remain unchanged.
