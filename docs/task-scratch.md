# Task scratch, terminal retention and legacy rollout

New task scratch belongs only under `<workspace>/tmp/<epic-id>/<task-id>/`, independent of slugs, CWD and source-repository location. Example: `tmp/E0005/T0898/`. Root `tmp/` remains ignored; task state and tracked `content/` remain in the task folder. Atomic state-file replacement temporaries and OS/build-tool internals are not task scratch; do not change global `TMPDIR`.

```bash
PIVAN_TASK_SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
pivan-harness task-source-setup "$PIVAN_TASK_PATH"
git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
```

Creating a previously absent canonical task scratch leaf uses POSIX mode `0700` (owner-private), including through `task-scratch path --create` and source setup. Existing scratch permissions, contents and source aliases remain unchanged; parent permissions and the process umask are not modified. Existing non-private scratch still needs separately authorized preparation or a private child before use by privacy-sensitive consumers; their checks are not relaxed. This is source-first behavior: installed callers need a separately authorized compatible app/runtime update, not an inline patch or migration.

Updated Pi Bash context exports `PIVAN_TASK_SCRATCH` without creating it. Source setup lazily creates `source-worktree` and `source-worktrees/<normalized-repo>` aliases under that root. Physical Git worktrees remain in their app-owned location. Root aliases win; one-repo defaults and indexed multi-repo variables preserve their meanings. Multi-repo metadata never gets a default merely because only one alias is currently available. Invalid/unknown task context resets exports instead of guessing.

## Explicit recovery and disposable categories

Root resolution/exports and source aliases remain compatible. Matching tooling adds finite categories, without moving or adopting existing data:

```bash
pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category evidence --create
pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category disposable --create
```

New categories are exclusively created owner-private directories. An existing readable0755 canonical root may serve as an owner-controlled container only when other users cannot write it; the new category itself must be0700. Existing root permissions are never changed, and group/world-writable containers refuse. A private registration outside expiring roots binds the canonical workspace/task/root/ancestors/category inode/type/birth identities and an exclusively created private marker. A name, mtime or receipt alone is insufficient. Existing unclassified named directories, redirected/foreign/replaced objects and malformed/stale proof refuse classification and retain the seven-day default; inspection never writes/adopts. This is same-user filesystem provenance, not authentication against a malicious same-user owner. No root API, task/Kanban schema or historical packet migration is needed.

Allocation and verified reuse hold shared workspace admission plus a short exclusive lease on the canonical task-directory inode, not the workspace-wide maintenance mutex. Both categories share this task/root domain because cleanup can expire the whole root. Unrelated tasks proceed independently, including during maintenance planning. Scratch deletion takes the same task lease before fresh proof/traversal and skips contention until the next normal sweep; maintenance single-flight still serializes sweep owners. No task-lease holder acquires maintenance, upgrades a lease or delegates a nested allocator. Source setup/worktree wrappers retain shared workspace admission and Git's genuine metadata/collision controls; same-worktree build/run admission is unchanged.

Allocation/reuse retries only temporary task-flock contention internally for at most five seconds, using monotonic time and capped 50ms intervals. Exhaustion names the operation/resource, elapsed time/budget and explicitly unknown holder; filesystem/identity/proof errors are not retried. Interrupts release descriptors without clearing a holder, deleting locks or adopting partial publication. Read-only verification remains a snapshot, not a runtime-use lease; overdue closed resources can still expire after the transaction finishes. Older allocator/cleanup versions do not participate in this task lease: concurrent mixed-version scratch operations are unsupported. Settle old in-flight operations and adopt matching allocation and cleanup consumers together under separate update authority; receipt/marker bytes need no migration. Source delivery does not install this protocol.

Compact logs, diagnostic/source/artifact receipts, necessary reproduction inputs and inspected PNGs belong in `evidence/`; rebuildable app/executable copies, build/staging and temporary runtime/data copies belong in `disposable/`. Tooling selects paths; do not invent them or duplicate an entire bulky run into evidence. Successful producers persist compact evidence before existing owned disposal. Failure, unknown effects or incomplete settlement do not change allocation class: genuine disposable data keeps its six-hour lifetime after canonical closure. Deliberately select necessary failure/reproduction inputs into evidence with truthful bounded purpose before closure; do not copy an entire runtime/cache or invent evidence preservation from a receipt. Original failure, cleanup errors and process-settlement facts remain independent and truthful. `task-scratch preserve <task> --category disposable` and Python `preserve` are retired compatibility entry points: they refuse explicitly without writes or claiming preservation; callers must use deliberate evidence placement instead.

The exact historical `preserve-recovery-v1\n` marker on a fully proven genuine disposable allocation is non-authoritative metadata, not a seven-day override. Default verification, resolution, scheduled observation/effect rechecks and legacy proof inventory accept it without changing marker/registration bytes. The old `allow_preserved` read keyword is inert. Empty markers remain valid; arbitrary/truncated/oversized content, evidence-category tokens, missing/foreign/replaced/nonprivate/hardlinked proof still refuse classification. The token alone never supplies ownership or purpose.

This contract applies to **every epic, including E0005**. Worktrees primarily contain source/edits, not hidden rebuildable bulk. Prefer supported output-directory controls; mutable build state remains isolated by task/source-worktree identity. Inspect compatible artifacts before building: source bytes including dirty/deleted/nonignored untracked inputs, configuration/locks/dependency bytes/toolchain/mode and complete output inventory must agree. Missing/corrupt/uncertain state rebuilds/refuses, never existence-only reuse. Record the basis and resource disposition; ordinary/debug/probe artifacts remain distinct.

Concrete current toolchain exceptions: new Pivan managed dev smoke shares the exact task-owned source worktree's ordinary `src-tauri/target` with validation/build, explicitly selecting it after ownership/alias/registration checks. Cargo/Tauri always validate current source/configuration/resources; flags, profiles and toolchains can legitimately rebuild different outputs within that target. Supported writer/run entry points use one nonblocking checkout-local lease for the command or smoke lifetime; separate worktrees never share mutable targets. Stop/failure cannot dispose the worktree target, and old scratch targets/receipts are neither adopted nor migrated. Runtime/fixtures and evidence retain their existing categories; Vite dev serves without production output. Checkout-local `node_modules` and bundled Pi remain required by Node/native package resolution and existing committed preparation locks, not copied into another cache. Pivan production assembly still owns checkout-relative `dist`/Tauri bundle resources and supported artifact verification paths. Trainer Next standalone/resource assembly, ordinary Tauri packaging and T0259's verified preparation stamps currently bind checkout-relative `.next`, `dist`, `src-tauri/resources` and `src-tauri/target`; speculative relocation would change build/resource/admission contracts, not just path plumbing. These specific build/dependency exceptions retain source-worktree ownership and its six-hour disposal lifetime, never cross-worktree mutable sharing or current-smoke equivalence from old artifacts. Trainer run/execution/app/runtime copies use the managed disposable category; receipts/logs/PNGs/preparation inputs use evidence, with deliberate necessary failure/reproduction evidence selection as above. No blanket exception covers new generated bulk.

## Warning-first pre-close hygiene

`task-scratch hygiene <canonical-task> [--json]` inspects only that selected-workspace task's physical scratch, without allocating metadata, following aliases/source worktrees, executing package tools or changing data, marker bytes, categories or closure. Missing scratch is absent, not created. The report labels visited unique regular-file logical bytes and allocated `st_blocks * 512` bytes, category proof, historical marker provenance, largest files, recognized generated trees and coverage limits. Hard links count once at their lexicographically first path and never prove generated bulk; aliases and special files are excluded. These are allocation observations, not APFS-exclusive reclaim estimates. Reads can update filesystem access times.

A total of 300 MiB is attention only. Large verified disposable data never refuses. A genuine historical disposable marker reports verified disposable classification and bounded provenance with **no retention effect**; its original purpose is unavailable, not judged unnecessary. Missing/malformed category proof, inaccessible/replaced objects, mounts and incomplete inspection remain unknown diagnostics, never name-based adoption or a guessed placement refusal.

Only independent positive substantial generated-content proof outside verified disposable storage, without justified recovery, can refuse **new** canonical closure. Cargo recognition requires coherent `deps` plus `.fingerprint`/`incremental` layout and at least three producer-shaped compiled files with binary/archive magic. Node recognition requires an installed `node_modules/.package-lock.json`, at least three matching installed name/version manifests and real payloads. Only recognized bytes count: at least 128 MiB of both logical and allocated generated bytes, independently of the 300 MiB attention threshold. Directory names, source/manifests, enclosing size and small fixtures are insufficient. Ordinary logs, evidence and reproduction data do not qualify by size alone.

Limits are cooperative five-second wall time, 50,000 entries, 4,096 names per directory, depth 32, 8 MiB aggregate content probes (16 KiB per manifest, 512-byte payload headers), 20 largest files/generated trees and 40 findings. Descriptor-relative no-follow traversal and bounded metadata rechecks detect observed replacements; no scan is an immutable filesystem snapshot. A reached traversal/probe/candidate/report limit is visibly incomplete and disables refusal. Text is width-bounded; JSON retains exact bounded task-relative names and tree bindings. CLI exit 0 means complete/absent without refusal (warnings allowed), 2 means positive misclassification, 3 means unsafe/incomplete/unknown inspection, **not** a universal completion veto.

For necessary generated failure/reproduction data, optional `--recovery-justification '<JSON>'` binds declared purpose to a current reported tree; the same argument is accepted by `task-finalize`. First inspect the report, then supply this shape, copying its exact task/tree identity/snapshot:

```json
{
  "task": "epics/E0005-example/T0123-example",
  "allocations": [
    {
      "path": "evidence/target/debug",
      "identity": ["scheduled-inode-birth-v1", 12345, 16384, 1800000000.1],
      "snapshot": "<exact reported SHA-256>",
      "reason": "Retain these exact compiled outputs to reproduce the recorded linker failure."
    }
  ]
}
```

This is an invocation-scoped same-user declaration, not authenticated historical provenance, a persisted bypass or a new certificate. Input is at most 16 KiB/20 exact trees; reason is 20–1,000 non-control characters. Foreign/stale identity, changed inventory, prefix/root-wide assertions, duplicate trees and malformed input remain visible unknown, never silently waive placement. A valid declaration applies only to its exact tree; unrelated positive misplacement still refuses. No reason is invented for old hold markers.

The canonical finalizer invokes this once per new close attempt (also dry-run), before lifecycle writes and with existing ownership/control snapshot checks. Warnings/unknowns do not veto attributed completion. Prior accepted Done/tail reconciliation and explicit legacy `--resolve-closure` skip it, retaining clocks/attribution/partial-effect semantics. This is a narrow placement safeguard, not engineering/report certification or cleanup authority. On a refusal, correct future producer placement or obtain separately authorized exact-data review/remediation; never blindly delete/move data or clear historical markers just to close. Source delivery needs matching runtime/guidance adoption and grants no install, restart, migration or retention effect.

## Temporary explicit-request clean-scratches agreement

For the operator who approved this transitional agreement, an explicit request to **clean scratches** waives only the otherwise-required new ticket for bounded mechanical removal of verified unused rebuildable copies in canonical scratch of currently closed tasks. This is not an automatic sweep, arbitrary-path removal API, SQLite/process-control exception or authority during implementation. Matching installed category-aware producers/scheduler/readers/guidance retire the shorthand only after verified usable adoption, not source merge/release publication.

On each requested use freshly verify exact task/path/ownership and complete current process-use checks. Preserve active/reopened/locked/ambiguous targets, originals, aliases, every worktree, logs/receipts/screenshots and necessary failed/reproduction state. Databases/non-reconstructable data require independent sufficient proof and authorization; size/names/past inspection/closure alone never suffice. Never follow aliases, remove whole scratch roots, invoke live retention sweeps, signal orphans, bypass denied permissions or patch installed helpers. Incomplete/warning probes retain the target; discount only exact inspector-owned descriptors, not all Python/tool processes. Any permission handling for read-only test copies requires the known exact owner/artifact contract, never broad chmod/elevation. Report actual removed/preserved/partial effects and measured free space, distinguishing allocation estimates from APFS-exclusive reclamation. Unknown checks permit only independent proven-safe candidates; this documentation performs no cleanup.

## Automatic terminal-task retention

With a matching app/runtime installed, Pivan exclusively owns automatic task-resource disposal. Model task sessions must not invoke worktree removal, retention apply/sweep or broad filesystem deletion for cleanup, including after Done. They report source/worktree/CI facts and independent process keep/stop decisions. Completion itself performs no disposal. The selected-workspace serial scheduler sweeps immediately at open/resume, then one hour after each completed sweep. Lifecycle/CI events, eligibility deadlines, skips and failures cannot accelerate cleanup. Missed opportunities never stack. Workspace replacement/close cancels subsequent effects, not a Git/filesystem operation already started. No Pi cleanup worker, remote-CI polling or daemon after app exit is involved.

### Current closure policy

All three resource types use exactly one age authority: the current canonical checklist's owner-written `**Closed at:**` zoned ISO instant, normalized to UTC. Exactly one supported status is required. Current `✅ Done` and `❌ Cancelled` are closed; a current nonterminal status excludes the task even when old closure fields remain. Missing, duplicate, malformed or future dates/status retain the resource with a bounded diagnostic. `Closure ID` may correlate lifecycle events but is not required for scheduled disposal.

The four installation-wide periods are configurable in **App Settings → Scheduled cleanup expiration** as whole hours from 1 to 87,600 (ten years). The table lists unchanged defaults, not fixed expiration for a configured installation. One immutable policy is read at each ordinary sweep admission; saving does not run/restart/accelerate cleanup. Existing and future closed tasks use the next captured policy and their original current closure date. Shortening periods can make existing resources immediately eligible at the next ordinary opportunity; deleted content cannot be restored by rollback.

| Disposable resource                                   | Default inclusive elapsed threshold from Closed at |
| ----------------------------------------------------- | -------------------------------------------------- |
| Physical source worktree or exact absent registration | 21,600 seconds (six full hours)                    |
| Positively registered disposable scratch category     | 21,600 seconds (six full hours)                    |
| Evidence, root/default and all unclassified scratch   | 604,800 seconds (seven full days)                  |
| Associated task origin feature ref                    | 604,800 seconds (seven full days)                  |

No Git lifecycle history, committedness, board corroboration, tip committer time, physical creation/mtime or first-observed grace supplies permission. An uncommitted current owner write is usable. Missing legacy dates are retained without automatic migration or fallback grace. Lifecycle writers continue to preserve the date on reaffirmation and replace it on genuine reopen/reclose; Notes, same-lane, CI and session bookkeeping do not renew it. Reopen before expiry to protect resources. Retention intentionally accepts a rare reopen/reclose racing deletion after the sweep's one current observation; it does not repeatedly reread task bytes or acquire a task-writer lock to eliminate that race.

With a separately authorized compatible runtime update, only positively allocated disposable categories shorten to six hours. All old/unclassified root data retains seven days without moves or a new installation/request-time clock; the predecessor's uniform48-hour root expiry is no longer used. With defaults, at six hours only the verified disposable subtree may be removed; root/evidence/default/source aliases remain. At seven days existing concrete root safeguards permit whole-root expiry. Configured scratch periods remain independent, including reversed periods: if evidence/default expires first, pinned immediate non-disposable entries may expire while the verified disposable allocation, its root identity and external registration remain. Whole-root removal requires all recognized contained classes to be due; ambiguous proof retains the root with a diagnostic, never clamps the periods. A classification refusal never shortens old data. No manual acceleration is implied.

**Recovery risk is explicit:** closed-task scratch, dirty/untracked/ignored/uncommitted/unmerged/unpushed worktrees and remote-only or undelivered origin content are disposable. Remote refs may be deleted despite an open PR, local-ahead commits or checked-out source. Recovery can require a follow-up task and recreated worktree; discarded content is not guaranteed recoverable. Rollback cannot recover already deleted content.

### One bounded current association view

One sweep-local view covers canonical tasks and their current repository/feature/base records and source-alias targets. Each selected repository binding is resolved once; known same-origin clones share branch conflicts. Exact current cross-task feature/base/physical/alias claims preserve the affected resource, including claims from terminal tasks. Base aliases such as `origin/main` normalize to `main`; feature names stay literal. Missing unrelated metadata is not a wildcard claim; null/missing base and feature fields on an unrelated row do not veto a whole origin repository. Positive exact feature/base claims still count on incomplete rows, while malformed essentials on the selected owner or incomplete bounded inventory retain affected candidates. No committed dirty/deleted claims, historical claimant walks or final stabilization scans remain. A claimant appearing after observation is an accepted race, not a reason to reconstruct the old proof stack.

Origin discovery inventories the exact verified repository's live heads. Within the bounded verified same-origin group (including logical repository aliases), association follows this order:

1. A unique full canonical task explicitly recording the literal feature ref is authoritative, including custom names with no task ID or unrelated/multiple incidental tokens. Short-ID collisions in other epics cannot veto or reassign that exact owner. Multiple explicit full owners, current base/default/shared claims, unresolved exact competing claims and essential-identity failures still preserve the ref.
2. Without an exact record, an adjacent complete epic/task pair such as `e0005-t1459-feature` or `repair/E0005-T1459/old` may resolve only against existing canonical tasks with verified current repository/origin association. Epic and task tokens separated by words are never independently combined; conflicting, embedded, malformed or partial pairs retain.
3. Legacy short names use only an unambiguous repository-backed task association. Tokens are case-insensitive `tNNNN` with exactly four digits and non-ASCII-alphanumeric separators or string boundaries on both sides: `t1459-feature` and `feature/T1459/old` qualify; `unrelatedt1459`, `t14590`, `t1459word` do not. Same-short-ID cross-epic ambiguity without an exact/full association retains.

Names are fallback evidence, never a task record, ownership receipt or deletion authorization. Closure/age, current controls, inventory bounds and exact observed-SHA effects remain independent. Older named branches remain discoverable after the current feature name changes; scheduled discovery does not reconstruct PR/session history. Ambiguous old repair refs need separately authorized exact-case reconciliation through supported tooling based on real task/repository evidence; if unavailable, retain and report, never backfill guessed metadata or treat a merged PR alone as deletion permission. Missing essential base metadata on the selected owner still refuses that candidate; unrelated incomplete rows are isolated by the separate T1548 contract above. This naming/association change does not backfill or remediate legacy metadata.

### Concrete deletion safeguards

**Scratch:** only physical canonical `<workspace>/tmp/<epic-id>/<task-id>` directories uniquely mapped to selected-workspace tasks are candidates. Pin workspace, ancestors and target; reject symlink/redirect/replacement/mount boundaries. Descriptor-relative no-follow traversal unlinks contained aliases without following them, including dangling source aliases, nested repositories, FIFO/socket and tracked disposable contents. Never traverse into task state/content, primary clones or external alias targets. Registered disposable effects pin their observed category registration/marker and canonical ancestors again before traversal; replacement or malformed proof refuses early deletion; an exact genuine historical marker does not. Logs, screenshots and downloads expire with their evidence/default seven-day root without archiving. Preserve necessary evidence in durable task/PR text; do not commit or upload new screenshots.

Scheduled scratch traversal may add only the owner-write bit to an already opened, identity-verified same-user read-only directory, so owned copied-package probes with `0555` parents and `0444` files can expire. This is preparation under existing exact disposal authority, not a chmod-on-EACCES retry: regular files are never made writable, aliases are not followed, and mount/replacement checks remain. Foreign ownership, attached ACLs (including Linux default ACLs), filesystem flags, special mode bits or unavailable protection inspection refuse preparation; no ACL/flag clearing or privilege fallback exists. Earlier removals or prepared directories can survive a later failure: reports stay failed/partial, not rolled back or fully reclaimed. Siblings continue and only the next ordinary hourly opportunity may reconsider surviving resources under fresh proof. A missing/replaced category marker or invalid content still refuses early category deletion; failure never grants reclassification. Shared manual/legacy cleanup and worktree-residual traversal do not opt into permission preparation.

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

**Physical worktrees:** bounded configured-root and verified-primary registration inventory is physical-first, not reconstructed from mutable branch metadata. Exclusive receipts bind exact workspace/epic/task/target identity. Verify nonprimary target, selected primary/common-Git/admin/receipt/target/ancestor identities at the effect boundary. Missing, foreign, replaced or nonexclusive ownership retains; never silently adopt it. Multiple receipt-owned targets for one task remain independent. Inventory caps remain 256 parents/primaries, 4,096 entries per namespace/registration directory and 16,384 combined observations; incomplete inventories preserve their targets. Diagnostics retain at most 128 details plus omissions.

Removal uses guarded `git worktree remove --force --force -- <verified-absolute-target>`, preserving refs. The scheduled-only repeated force handles Git's worktree lock; it is not a manual-removal exception. A started-effect journal retains exact physical identity independently of report eviction. Retry requires the original surviving inode/admin/receipt/ancestor binding, not a replacement. Where Git removed only the `.git` link, reconstruct it exclusively inside that same proven inode before Git removal. Where registration/receipt are gone but the original journal-bound directory remains, existing pinned no-follow residual traversal may remove only that exact residual; no arbitrary recursive deletion or blanket prune.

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

**Absent-directory registrations:** a prunable label is not permission. Require current exclusive receipt, verified topology/admin/common-Git/HEAD and independent current exact target/HEAD association, or an actual original-target started-effect journal. Without this authority retain with a diagnostic; no candidate history lookup repairs it. Keep the journaled bounded registration inventory and atomic maintenance-owned non-directory reservation at the absent name. Remove only pinned no-follow entries; release only the transaction's own guard after confirmed registration absence. Lost reservations, recreated targets, unexpected entries or replacements retain. Registration reconciliation and physical removal remain distinct counts; already absent is not newly deleted. Partial registration uncertainty preserves its associated origin ref.

**Origin refs:** selected-workspace resolution is explicit, never basename-only or rescued by a same-named managed clone. Primary/top-level/common-Git and a single matching fetch/push origin must agree. Reject credential-bearing/unsupported provider URLs. GitHub.com origins are supported. Obtain only exact repository/default identity, once per verified binding; unknown/authentication/transport/malformed identity retains. Exclude current default/base/shared refs and current cross-task conflicts. Validate ref grammar and full inventory SHA. No ancestry, object fetch, delivery/PR/local-work, branch-protection/rules/visibility capability proof or repeated provider bracketing remains. Server-enforced protection still binds and refusal is reported, never bypassed.

The only remote mutation is one exact expected-SHA compare-delete against the observed pinned origin. Concurrent advancement/recreation survives the lease. A command-only isolated transport remote with no fetch mapping prevents collateral tracking-ref/config mutation (including Git 2.56 URL mapping); namespace collisions refuse. Never delete/rewrite local heads, tracking refs, config, task/history or CI facts. Confirm actual absence before reporting deletion. Server refusal with unchanged head is failed; ref advancement is skipped/preserved; independent absence is not newly deleted. Started/uncertain effects remain durably journaled. A later hourly opportunity reconciles original authoritative presence/absence before any subsequent attempt; no same-sweep replay. Cancellation cannot claim rollback of an already-started effect.

### Device-independent scheduled ownership (T1475)

Scheduled proofs use `["scheduled-inode-birth-v1", inode, type, birth-time]` in the exact canonical workspace/task and configured worktree namespace, corroborated by primary/common-Git/admin topology and current competing claims. This is not a global inode identifier or permission by pathname. Inode/type/birth replacement, foreign scope, symlinks and current mount boundaries still refuse. Native/Python flock and open-descriptor comparisons retain contemporaneous device observations solely for current-operation coordination, not durable ownership.

When birth evidence is available, new exclusive owner receipts add version-1 `scheduledBinding` with exact workspace/worktree-root scope and four typed identities. Existing schema-1 fields remain intact for manual/shared readers; conflicting old/new evidence refuses. macOS uses birth time; Linux new bindings use no-follow `statx` birth time without external probes. Unsupported/missing birth evidence retains the resource with an exact-target reconciliation diagnostic, never an inode-only fallback. Complete legacy receipts can be interpreted after device-only renumbering through the full independent scope/topology proof, without rewriting receipt bytes. Inspection never migrates them.

New scheduled keys omit devices from known typed identity fields, preserving opaque receipt evidence and entry-content hashes. A started legacy physical/orphan effect keeps its **original journal key** only after complete residual/ancestor/entry/guard validation; multiple started journals for one target retain for reviewed reconciliation. Lost `.git`/admin recovery never adopts a replacement. Missing/ambiguous evidence requires reviewing that exact owner/target/journal; no live repair or blanket migration is implied.

Older scheduled readers cannot resume tagged proofs and fail closed; manual readers retain their original identity contract. Preserve journals before any downgrade and use a matching forward runtime for recovery. Source delivery does not update the installed app/runtime or authorize live reconciliation. The bounded final-200-report-row omission limitation is unchanged; an omitted detail is not evidence that ownership passed.

### Activity, coordination and manual separation

Scheduled physical and scratch disposal remain activity/content independent: live/retained sessions, processes, cwd/open files, participant receipts/shared leases, task/Git locks, CI and dirty disposable contents do not veto or renew age. Overdue resources can disappear beneath live processes. Sweeps neither consult nor retire participant receipts as a prerequisite and never kill holders or erase locks to manufacture eligibility. Shared workspace-inode admission and exclusive maintenance-directory-inode single-flight remain independent target controls. Short exact-task scratch transactions additionally serialize allocation/reuse with fresh deletion proof/traversal, without leasing runtime use or extending closure age; unrelated task setup is not excluded. Manual confirmed Sources removal, explicit legacy cleanup and lifecycle resolution keep their separate confirmation/activity/content/history protections unchanged.

### Bounds, reports and inspection

Keep existing cancellation, finite output/inventories, 30-second local planning, rotating 64-live-origin opportunity window, 240-second origin phase, cumulative 60-second candidate plan/effect budget, 15-second transport calls and 1,800-second native deadline. No parallelism, larger budgets or immediate retries. Branch work starts independently after scratch/physical work; each plan streams to its effect. Rotating opportunities provide bounded fairness, not a completion-time guarantee.

```bash
# Read-only: no clocks, journals, config/ref writes or cleanup.
pivan-harness task-retention inspect
# Operator maintenance interface only; model task sessions must not invoke apply.
pivan-harness task-retention apply
```

Native Settings owns atomic, revision-checked `task-cleanup.json` in the installation app-support directory (`Library/Application Support/com.pivan.app` beneath the resolved HOME/account home). Schema 1 requires a revision and complete `policy` with `worktreeSeconds`, `disposableScratchSeconds`, `evidenceScratchSeconds`, and `originBranchSeconds`; each must be a whole-hour integer from 3,600 to 315,360,000 seconds. Unrelated top-level settings survive saves. Absence alone uses defaults without writing; invalid/unreadable/unsupported configuration is preserved and blocks affected disposal, not silently reset. Native and Python share HOME/account-home resolution, including ignoring `/var/root` for a nonroot account. A helper reads the file once for both sweep and standalone inspection, returning `effectivePolicy`; no policy payload or arbitrary path is added to the strict app-operation wire. A matching app/helper is required; older runtimes ignore these settings and may use hardcoded periods after downgrade.

No arbitrary deletion paths or clock overrides are accepted. Inspection is not advance deletion permission. Apply carries observed eligibility/current sharing to concrete effect checks, not another lifecycle/provider/history proof. Existing schema-v1 records/readers remain compatible and historical bytes are not rewritten. Legacy `tasks`, physical `worktrees` and `worktreeTerminals` clock fields stay readable but never authorize age; the latter also retain exact started/residual journals. `originBranchEffects`, latest 200 operation reports and fixed `nextSweepSeconds: 3600` retain truthful deleted/retained/skipped/failed/cancelled/already-absent distinctions. Corrupt/unavailable/over-bound ledgers are preserved for reconciliation, not reset.

The latest helper `sweepProgress` checkpoint remains at most 32 KiB, latest 32 stages/16 samples with omission counts and fixed-key disjoint `stageTotals`. Stage/effect boundaries persist; intermediate updates are at most once per second, not per catalog row. A contender cannot replace the owner's checkpoint. Native `retention-native-v1.json` remains separately atomic/no-follow, at most 8 KiB with bounded 1000-character error, correlated run ID/native PID/source helper identity/timestamps and cancellation/timeout/failure/returned outcome. Interrupted helper checkpoints stay incomplete, started effects uncertain, never rolled back. These diagnostics are not lifecycle or disposal authority.

The opt-in disposable measurement driver is `tools/pivan-harness/tests/fixtures/multi_resource_retention.py` (`--source <checkout> --case <new-root>`). Default inputs are 1,990 packets/78 scratch/seven worktrees/80 refs/32 noisy commits. Compare identical semantic manifests, instrumented sources and serial cold pairs; `--warm` must prime both sides equally. Setup/verification are excluded, real Git/filesystem/effects counted beneath wrappers, fake provider transport labeled (not live network). Server-side hooks model protected-ref rejection. Actual Python Git children exclude Git grandchildren. Account for phase timing, current catalog reads/parses, persistence/journals, effects/refusals/deferrals and work per useful effect, not just aggregate speed.

Source-native local/origin/orphan fixtures exercise the real scheduler and parent-stream transport on owned disposable resources. A narrowing-only smoke manifest cannot hide competing claims or grant eligibility; production calls remain unscoped. Never run the ignored allowlisted live smoke without separately explicit scope. Source delivery is not installed adoption: older installed participants retain their prior behavior until separately authorized matching rollout, without inline patching or operator-app restart.

### Scratch closure diagnostics and explicit legacy resolution

Scheduled inspection reports missing/duplicate/malformed/future current `Closed at`, invalid status, current conflicts or concrete target errors. It never invents a date, resolves Git history or backfills old packets. Restore actual owner-written evidence; when genuinely unavailable retain or seek separately authorized exact-target manual disposition.

The independent explicit lifecycle writer still supports:

```bash
pivan-harness task-finalize <absolute-task-path> --close-authorized --resolve-closure
```

This opt-in operation retains its original canonical target/writer/lock/content-durability and bounded historical proof semantics. It can recover a provable actual historical instant while preserving attribution/status/provider/lock/tail history; it never stamps now on an undated legacy task, creates grace, performs cleanup or bulk adoption. Scheduled cleanup never calls it. Missing history needed by this explicit operation is its own limitation, not a scheduled prerequisite.

### Separately authorized incident adoption and exact-target recovery

Source delivery does not repair the installed helper or remove existing incident data. Adopt a matching reviewed app/runtime only under separate update authority; do not patch installed files, restart the operator app or run live apply from an implementation session. Before any separately authorized exact-target recovery, retain the original native/helper run IDs, errors, reports/journals and necessary durable evidence. Refresh the canonical status/clock, target and ancestor ownership/identities, category registration/marker and any historical marker provenance; distinguish the surviving original allocation from a replacement. An errno, old path, size or prior eligibility snapshot grants no permission. On missing/changed proof or independent ACL/immutable protection, retain and route through the supported owner for an exact decision, never broad chmod, hold clearing, guessed dates or accelerated retry. Source rollback cannot restore already deleted data.

Undated terminal scratch is expected to remain retained by scheduled inspection. For a separately authorized exact task, the existing explicit closure-resolution writer above can use bounded committed current-lifecycle owner provenance; creation time, Git commit time, mtime, observation time and worker fields are not substitutes. Split owner writes can be provable, but ambiguous events, unavailable/truncated history or evidence predating a reopen must be reconciled or retained. Reaffirming an undated terminal task must not stamp now. Inspecting historical proof is not writing a recovered clock, and proof for one task never authorizes bulk backfill or cleanup of another.

Forward [Remote CI Repair](monitoring-workflows.md#explicit-remote-ci-repair-t1250)
now creates an ordinary owning task. Its explicit task-source-setup/categorized
scratch and own canonical closure use these same rules; original-task closure
cannot expire a new active repair's allocations. This does not convert historical
unowned sessions or upgrade nonexclusive receipts through reuse. Exact old owner/
scratch disposition and any compatible reconciliation operation remain separately
gated; no association with an expired original or improvement ticket is inferred.

## Source-first rollout

Category safety requires matching producers/resolver/scheduler/evidence readers/guidance. Recovery-hold removal likewise requires matching adoption: old writers may still emit the exact historical token, new readers ignore its former retention effect, and retired preserve callers now fail explicitly. Old readers can continue stranding genuine historical allocations. After separately authorized matching rollout, surviving genuine allocations use their original canonical Closed at, including overdue failed runtime/cache data at the next ordinary scheduled opportunity; no fresh grace, marker clearing or historical rewrite occurs. Deliberately necessary evidence must be selected before that rollout. Rollback can strand survivors again and cannot restore deleted data. An old uniform-root runtime can still remove newly categorized evidence at its old threshold: category receipts do not protect against that old reader. Source delivery grants no install/patch/restart. Rollback must preserve survivor evidence expectations rather than automatically reinstalling a shorter uniform-root policy; deleted data cannot be restored.

1. Deliver and review the app/runtime/scaffold baseline before workspace guidance alignment. Normal operators need a released unified installer/reinstall; contributors can rebuild/relaunch the matching source app and harness. Do not patch the installed runtime inline or silently replace running sessions.
2. Inventory the exact selected workspace. This reads direct canonical task tmp entries only and probes process-open paths with `lsof`; failed/incomplete probes stop rather than authorizing deletion. Git tracked paths, physical `.git` markers, locks, nonterminal/conflicting/malformed state and possible live use are protected. No age heuristic grants deletion permission.
3. Review and register **only pre-existing active exceptions** before enforcing root-only checks. Registration writes ignored workspace operational metadata at `tmp/task-scratch-legacy.json`, keyed by exact task path and filesystem identity, and refuses to overwrite an existing registry. An unknown status is preserved but not exempted. This is a bounded rollout snapshot, not a permit for all active tasks to create tmp. Registry changes require another explicit reviewed rollout decision, not an automatic refresh.
4. Align workspace guidance via its separate PR. Confirm old writers cannot recreate deleted paths; retain active legacy data until safe quiescence. Existing sessions continue under their captured runtime context; never delete their aliases or worktrees to force migration.
5. Rerun fresh inventory and explicitly apply inactive-only cleanup. Completed/cancelled status alone is insufficient. Apply checks process/state/path facts again for every candidate and pins ancestors with no-follow directory descriptors. Directory aliases are unlinked, not traversed. Errors report residuals and exit nonzero; inspect them rather than retrying blindly. New state/path conflicts are preserved and require review.
6. Record actual deleted/preserved counts and exact protected references in durable task state. Historical inactive evidence is intentionally deleted, not migrated or archived. Do not rewrite old traces to imply it survives. Run a final inventory and root-only check; active registered exceptions may remain until later safe cleanup.

```bash
pivan-harness task-scratch inventory > "$PIVAN_TASK_SCRATCH/legacy-inventory.json"
# Review the inventory before either explicit mutation:
pivan-harness task-scratch register-exceptions --inventory "$PIVAN_TASK_SCRATCH/legacy-inventory.json"
pivan-harness task-scratch cleanup --inventory "$PIVAN_TASK_SCRATCH/legacy-inventory.json" # dry-run
pivan-harness task-scratch cleanup --inventory "$PIVAN_TASK_SCRATCH/legacy-inventory.json" --apply > "$PIVAN_TASK_SCRATCH/cleanup-result.json"
pivan-harness task-scratch inventory > "$PIVAN_TASK_SCRATCH/legacy-after.json"
pivan-harness task-scratch check
```

`validate-harness-core` also checks root-only scratch. New/non-exempt legacy paths produce remediation diagnostics; recorded, still-protected exceptions are reported as pending quiescence. Exceptions cease to validate after inode replacement or terminal quiescence. This legacy cleanup command remains explicit and inactive-only; it does not perform root-scratch retention, content migration, other-workspace mutation or physical-worktree relocation.

Screenshot: not applicable — filesystem assertions and real shell export/cleanup evidence prove this behavior more directly than UI images. See [contributor validation](development-testing.md#validation) and the active workspace/task policy for delivery gates.
