# Evidence — Task scratch, terminal retention and legacy rollout

← [Task scratch, terminal retention and legacy rollout](../task-scratch.md)

How changes to this area were tested, rolled out or migrated. Review and maintenance
background only, not a required read; the guide owns current behavior.

## Source-first rollout

Category safety requires matching producers/resolver/scheduler/evidence readers/guidance. Recovery-hold removal likewise requires matching adoption: old writers may still emit the exact historical token, new readers ignore its former retention effect, and retired preserve callers now fail explicitly. Old readers can continue stranding genuine historical allocations. After separately authorized matching rollout, surviving genuine allocations use their original canonical Closed at, including overdue failed runtime/cache data at the next ordinary scheduled opportunity; no fresh grace, marker clearing or historical rewrite occurs. Deliberately necessary evidence must be selected before that rollout. Rollback can strand survivors again and cannot restore deleted data. An old uniform-root runtime can still remove newly categorized evidence at its old threshold: category receipts do not protect against that old reader. Source delivery grants no install/patch/restart. Rollback must preserve survivor evidence expectations rather than automatically reinstalling a shorter uniform-root policy; deleted data cannot be restored.

The one-time legacy task-local `tmp/` migration (inventory, register exceptions,
inactive-only cleanup) is complete, and its `task-scratch inventory|check|register-exceptions|cleanup`
subcommands were removed in T1743. An already-registered exception file is still honored.
Any remaining task-local `tmp/` is reported by `validate-harness`; move still-needed files
to the task's canonical scratch by hand.

The core pass of `validate-harness` also checks root-only scratch. New/non-exempt legacy paths produce remediation diagnostics; previously recorded, still-protected exceptions are reported as pending quiescence. Exceptions cease to validate after inode replacement or terminal quiescence. This legacy cleanup command remains explicit and inactive-only; it does not perform root-scratch retention, content migration, other-workspace mutation or physical-worktree relocation.

Screenshot: not applicable — filesystem assertions and real shell export/cleanup evidence prove this behavior more directly than UI images. See [contributor validation](../development-testing.md#validation) and the active workspace/task policy for delivery gates.

## Contract wording provenance

Separated during T1863 from baseline `b92ab7fc9cc0770c39eef9b30bfae02e2ec280d8`. Original excerpts
retain constraints, reasons, examples, measurements and qualifications, including
obsolete ownership promises. They do not amend the current guide.

### 1. docs/task-scratch.md — Explicit recovery and disposable categories (baseline L34)

``````````text
Compact logs, diagnostic/source/artifact receipts, necessary reproduction inputs and inspected PNGs belong in `evidence/`; rebuildable app/executable copies, build/staging and temporary runtime/data copies belong in `disposable/`. Tooling selects paths; do not invent them or duplicate an entire bulky run into evidence. Successful producers persist compact evidence before existing owned disposal. Failure, unknown effects or incomplete settlement do not change allocation class: genuine disposable data keeps its six-hour lifetime after canonical closure. Deliberately select necessary failure/reproduction inputs into evidence with truthful bounded purpose before closure; do not copy an entire runtime/cache or invent evidence preservation from a receipt. Original failure, cleanup errors and process-settlement facts remain independent and truthful. The former `task-scratch preserve` entry point was removed in T1743.
``````````

### 2. docs/task-scratch.md — One bounded current association view (baseline L122)

``````````text
Names are fallback evidence, never a task record, ownership receipt or deletion authorization. Closure/age, current controls, inventory bounds and exact observed-SHA effects remain independent. Older named branches remain discoverable after the current feature name changes; scheduled discovery does not reconstruct PR/session history. Ambiguous old repair refs need separately authorized exact-case reconciliation through supported tooling based on real task/repository evidence; if unavailable, retain and report, never backfill guessed metadata or treat a merged PR alone as deletion permission. Missing essential base metadata on the selected owner still refuses that candidate; unrelated incomplete rows are isolated by the separate T1548 contract above. This naming/association change does not backfill or remediate legacy metadata.
``````````

### 3. docs/task-scratch.md — Concrete deletion safeguards (baseline L130)

``````````text
Before scratch recursive effects, cleanup advances/fsyncs the freshly pinned
canonical task scratch root's mtime under the existing exclusive task-inode lease
(T1645). This is a measurement dirty hint for storage, not eligibility, an effect
journal or proof of removed bytes. Same-owner/no-follow/protection checks refuse
rather than relaxing permissions for the hint. It covers nested partial mutation
with surviving directories and interrupted/lost replies before later sweep phases.
Storage only briefly observes a shared task lease at sample start/commit, never
across traversal; busy coverage retains prior facts. The saved root stamp survives
cache/restart comparison without consuming truncated reports. Cleanup failure stays
failed and its original evidence remains; source rollback cannot restore data.
``````````

### 4. docs/task-scratch.md — Concrete deletion safeguards (baseline L145)

``````````text
Before an already-admitted physical worktree effect, its owner also pins the
same writable same-owner directory inode, takes nonblocking EX, advances/fsyncs
its mutable stamp and holds the descriptor through Git or residual traversal
(T1650). Native storage sample start/commit briefly take SH, never a walk-long
lease. Busy/changed/protected notification refuses before effects without relaxing
permissions or flags. This covers surviving-root deep partial failures and lost
replies; it neither subtracts allocation nor turns a failed removal into success.
A residual without admissible physical `.git` stays historical/unsafe in storage,
not a newly admitted root or fresh zero. Registration-only/origin operations and
all independent scheduled/manual proofs are unchanged. The explicitly confirmed
Sources discard owner uses the same notification after fresh topology/coordination
checks and before starting Git, without task-history/receipt eligibility or changed
single-force/manual confirmation rules. Notification refusal is pre-effect;
partial Git errors/timeouts stay failed and retain residual evidence. Storage
itself remains read-only toward measured contents; this protocol grants no cleanup.
``````````

### 5. docs/task-scratch.md — Read-only: no clocks, journals, config/ref writes or cleanup. (baseline L194)

``````````text
Cleanup itself runs only through the app scheduler (`retention.sweep`); the former
`task-retention apply` CLI entry was removed in T1743.
``````````

### 6. docs/task-scratch.md — Separately authorized incident adoption and exact-target recovery (baseline L225)

``````````text
Forward [Remote CI Repair](monitoring-workflows.md#explicit-remote-ci-repair-t1250)
now creates an ordinary owning task. Its explicit task-source-setup/categorized
scratch and own canonical closure use these same rules; original-task closure
cannot expire a new active repair's allocations. This does not convert historical
unowned sessions or upgrade nonexclusive receipts through reuse. Exact old owner/
scratch disposition and any compatible reconciliation operation remain separately
gated; no association with an expired original or improvement ticket is inferred.
``````````
