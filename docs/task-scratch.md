# Task scratch, terminal retention and legacy rollout

Keep meaningful conclusions, decisions, validation results and durable evidence references in their existing task files/PRs/code owners. Do not stage duplicate trace/sweep narratives or evidence certificates in scratch: prefer [safe explicit trace stdin](pivan-harness-cli.md#trace-append) when the installed helper supports it. Supporting raw logs, submitted attachments, inspected captures, necessary provider JSON/receipts and reproduction inputs remain legitimate scratch; existing file-consuming interfaces and necessary older-helper transport remain supported. This changes no artifact category, retention, evidence-quality or adoption gate.

New task scratch belongs only under `<workspace>/scratch.noindex/<epic-id>/<task-id>/`, independent of slugs, CWD and source-repository location. Example: `scratch.noindex/E0005/T0898/`. The `.noindex` suffix excludes the directory from Spotlight on macOS, and Git ignores it; task state and tracked `content/` remain in the task folder. Atomic state-file replacement temporaries and OS/build-tool internals are not task scratch; do not change global `TMPDIR`.

```bash
PIVAN_TASK_SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
pivan-harness task-source-setup "$PIVAN_TASK_PATH"
git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
```

Creating a previously absent canonical task scratch leaf uses POSIX mode `0700` (owner-private), including through `task-scratch path --create` and source setup. Existing scratch permissions, contents and source aliases remain unchanged; parent permissions and the process umask are not modified. Existing non-private scratch still needs separately authorized preparation or a private child before use by privacy-sensitive consumers; their checks are not relaxed. [Installed-helper compatibility](pivan-harness-cli.md#pivan-harness-cli-and-command-manifest) applies; no permission migration is performed.

Updated Pi Bash context exports `PIVAN_TASK_SCRATCH` without creating it. Source setup lazily creates `source-worktree` and `source-worktrees/<normalized-repo>` aliases under that root. Physical Git worktrees remain in their app-owned location. Root aliases win; one-repo defaults and indexed multi-repo variables preserve their meanings. Multi-repo metadata never gets a default merely because only one alias is currently available. Invalid/unknown task context resets exports instead of guessing.

## Explicit recovery and disposable categories

Matching app and harness versions share the same scratch root and export it through the same shell variable. Upgrading does not move or adopt data from a previous root. The CLI exposes two finite categories:

```bash
pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category evidence --create
pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category disposable --create
```

New categories are exclusively created owner-private directories. An existing readable0755 canonical root may serve as an owner-controlled container only when other users cannot write it; the new category itself must be0700. Existing root permissions are never changed, and group/world-writable containers refuse. A private registration outside expiring roots binds the canonical workspace/task/root/ancestors/category inode/type/birth identities and an exclusively created private marker. A name, mtime or receipt alone is insufficient. Existing unclassified named directories, redirected/foreign/replaced objects and malformed/stale proof refuse classification and retain the seven-day default; inspection never writes/adopts. This is same-user filesystem provenance, not authentication against a malicious same-user owner. No root API, task/Kanban schema or historical packet migration is needed.

Allocation and verified reuse hold shared workspace admission plus a short exclusive lease on the canonical task-directory inode, not the workspace-wide maintenance mutex. Both categories share this task/root domain because cleanup can expire the whole root. Unrelated tasks proceed independently, including during maintenance planning. Scratch deletion takes the same task lease before fresh proof/traversal and skips contention until the next normal sweep; maintenance single-flight still serializes sweep owners. No task-lease holder acquires maintenance, upgrades a lease or delegates a nested allocator. Source setup/worktree wrappers retain shared workspace admission and Git's genuine metadata/collision controls; same-worktree build/run admission is unchanged.

Allocation/reuse retries only temporary task-flock contention internally for at most five seconds, using monotonic time and capped 50ms intervals. Exhaustion names the operation/resource, elapsed time/budget and explicitly unknown holder; filesystem/identity/proof errors are not retried. Interrupts release descriptors without clearing a holder, deleting locks or adopting partial publication. Read-only verification remains a snapshot, not a runtime-use lease; overdue closed resources can still expire after the transaction finishes. Older allocator/cleanup versions do not participate in this task lease: concurrent mixed-version scratch operations are unsupported. Settle old in-flight operations and adopt matching allocation and cleanup consumers together under separate update authority; receipt/marker bytes need no migration. See [installed-helper compatibility](pivan-harness-cli.md#pivan-harness-cli-and-command-manifest).

Guided Create submitted screenshots also use each canonical ticket's resolver-returned `evidence/input-images/`, independently of inherited task context. Verify exclusive copies, size/SHA-256 readback, actual image inspection, task-relative links in checklist Notes and the spec and ignored/untracked storage before readiness. They outlive composer/session staging cleanup and handoff only until configured evidence/default expiry; links may later break, so retain essential interpretation/provenance in durable task text. Keep generated smoke in `evidence/screenshots/`; inputs are not smoke proof. Genuine retained attachments still use [artifacts](workspace-artifacts.md). Existing historical image copies are not migrated. No new clock, hold or model cleanup is introduced.

Compact logs, diagnostic/source/artifact receipts, necessary reproduction inputs and inspected PNGs belong in `evidence/`. Rebuildable toolchain homes (`CARGO_HOME`, Python venvs, package caches), staged app or binary copies, build outputs and temporary runtime/data copies belong in `disposable/`. Tooling selects paths; do not invent them or duplicate an entire bulky run into evidence. Successful producers persist compact evidence before existing owned disposal. Failure, unknown effects or incomplete settlement do not change allocation class: genuine disposable data keeps its six-hour lifetime after canonical closure. Deliberately select necessary failure/reproduction inputs into evidence with truthful bounded purpose before closure; do not copy an entire runtime/cache or invent evidence preservation from a receipt. Original failure, cleanup errors and process-settlement facts remain independent and truthful. The former `task-scratch preserve` entry point is removed.

The exact historical `preserve-recovery-v1\n` marker on a fully proven genuine disposable allocation is non-authoritative metadata, not a seven-day override. Default verification, resolution, scheduled observation/effect rechecks and legacy proof inventory accept it without changing marker/registration bytes. Empty markers remain valid; arbitrary/truncated/oversized content, evidence-category tokens, missing/foreign/replaced/nonprivate/hardlinked proof still refuse classification. The token alone never supplies ownership or purpose.

This contract applies to **every epic, including E0005**. Worktrees primarily contain source/edits, not hidden rebuildable bulk. Prefer supported output-directory controls; mutable build state remains isolated by task/source-worktree identity. Inspect compatible artifacts before building: source bytes including dirty/deleted/nonignored untracked inputs, configuration/locks/dependency bytes/toolchain/mode and complete output inventory must agree. Missing/corrupt/uncertain state rebuilds/refuses, never existence-only reuse. Record the basis and resource disposition; ordinary/debug/probe artifacts remain distinct.

Pivan's [checkout-local compiler reuse and admission](development-testing.md#checkout-local-compiler-reuse-and-admission)
owns the `src-tauri/target` build/smoke exception and writer coordination. Source
setup verifies ownership/aliases/registration before managed smoke selects it;
stop/failure cannot dispose that target, and old scratch targets/receipts are not
adopted or migrated. Runtime/fixtures and evidence keep their existing categories;
Vite dev serves without production output. Checkout-local `node_modules` and
bundled Pi remain required by Node/native resolution and committed preparation
locks, not copied to another cache. Production assembly owns checkout-relative
`dist`/Tauri bundle resources and artifact verification paths. These exceptions
retain source-worktree ownership and its six-hour disposal lifetime, not a blanket
exception for new generated bulk or current-smoke equivalence from old artifacts.

Other projects own their toolchain-specific exceptions. For Trainer, [preparation reuse and owned disposal](https://github.com/codexa-bh/ai-garmin-trainer/blob/main/docs/smoke/ownership.md#preparation-reuse-and-owned-disposal) owns checkout-local outputs, verified preparation identity, category placement and evidence-first disposal. The [original integration approval](https://github.com/eye1/pivan-workspace/blob/main/epics/E0005-pivan/T1492-categorized-task-scratch-evidence-disposable/plan.md#approved-batch-boundary-and-ownership) records its bounded adoption scope. Those project-specific rules are not additional Pivan or other-project permissions.

## Warning-first pre-close hygiene

`task-scratch hygiene <canonical-task> [--json]` inspects only that selected-workspace task's physical scratch, without allocating metadata, following aliases/source worktrees, executing package tools or changing data, marker bytes, categories or closure. Missing scratch is absent, not created. The report labels visited unique regular-file logical bytes and allocated `st_blocks * 512` bytes, category proof, historical marker provenance, largest files, recognized generated trees and exact executable-member groups, and coverage limits. Hard links count once at their lexicographically first path and never prove generated bulk; aliases and special files are excluded. These are allocation observations, not APFS-exclusive reclaim estimates. Reads can update filesystem access times.

Hygiene warns about the outermost recognizable rebuildable directories outside `disposable/`, including build outputs, app bundles, Python venvs and Cargo homes. The warning names the directory and its observed allocated bytes (a lower bound on incomplete scans). It neither proves misclassification nor changes the exit code, category or close decision. Placement warnings use only the remaining finding slots.

A total of 300 MiB is attention only. Large verified disposable data never refuses. A genuine historical disposable marker reports verified disposable classification and bounded provenance with **no retention effect**; its original purpose is unavailable, not judged unnecessary. Missing/malformed category proof, inaccessible/replaced objects, mounts and incomplete inspection remain unknown diagnostics, never name-based adoption or a guessed placement refusal.

Only independent positive substantial generated-content proof in default-unclassified or verified-evidence storage, without justified recovery, can refuse **new** canonical closure. Cargo recognition requires coherent `deps` plus `.fingerprint`/`incremental` layout and at least three producer-shaped compiled files with binary/archive magic. Node recognition requires an installed `node_modules/.package-lock.json`, at least three matching installed name/version manifests and real payloads. Only recognized unique bytes count: at least 128 MiB of **both** logical and allocated generated bytes, independently of the 300 MiB attention threshold. Directory names, source/manifests, enclosing size and small fixtures are insufficient. Ordinary logs, screenshots, receipts, source, archives/data and necessary reproduction inputs do not qualify by size alone.

Copied-executable proof requires a bounded supported Mach-O executable header, coherent load-command/segment bounds and usable LC_UUID build identity **plus** coherent same-user native-smoke producer observations. The supported run contract is `native-<UUID>/bin/app`, a matching `.synthetic-smoke-run`, and bounded schemaVersion 1 `receipt.json` whose runId, exact canonical root, sourceIdentity (`<40-hex commit>:<64-hex source digest>`) and declared binarySha256 agree. No config/token file is read. Magic, UUID, permissions, repeated names/sizes or a claimed hash alone are insufficient. Only thin little-endian 64-bit Mach-O is supported; other formats remain unproven. Malformed supported structures, oversized/malformed metadata or conflicting same-source/UUID build declarations report unknown/incomplete coverage, never a guessed refusal. Reads never execute/load candidates, invoke binary/package tools, hash whole executables or follow receipt-supplied paths.

`generatedGroups` separates placement classes and corroborated source/declared-hash/observed-build relationships. Individually small run copies can aggregate within a group; disposable members never increase or shelter evidence/default bytes. Each ordered exact member reports its task-relative path, durable identity, observed signature, bounded build observations and selected producer declarations. Other detectors' exact recognized members cannot count twice; unrelated enclosing evidence never contributes. A preparation/release copy contributes only with an explicit receipt `binarySource` naming an inventoried task-relative `prepared-app` or `release-app` whose actual observed build matches. Existing producers without that linkage leave such copies unproven; matching names/UUID alone do not supply the missing relationship. Full binary SHA-256 remains **declared metadata**, not independently verified equality or current reuse proof. Same-user corroboration is not authentication against a malicious same-user owner.

Limits are cooperative five-second wall time, 50,000 entries, 4,096 names per directory, depth 32, 1,024 encoded bytes per relative path, 8 MiB aggregate content probes (16 KiB per file for manifests/producer metadata/native headers; 512-byte Cargo/Node payload headers), 20 combined tree/group candidates, 128 exact executable members across groups and 40 findings. The 20-row largest-file summary reports omissions without claiming exhaustive output. Descriptor-relative no-follow traversal under pinned canonical scratch and bounded metadata rechecks detect observed replacements; no scan is an immutable filesystem snapshot. A reached traversal/probe/candidate/member limit, or a full finding list that omits a non-placement finding, is visibly incomplete and disables refusal, including otherwise positive findings. Omitted advisory placement warnings alone do not mark the scan incomplete. Exact groups are never silently truncated to fit. Text is escaped and width-bounded; JSON retains exact bounded task-relative names, member identities, uncertainty and tree/group bindings without file contents or capability tokens. CLI exit 0 means complete/absent without refusal (warnings allowed), 2 means positive misclassification, 3 means unsafe/incomplete/unknown inspection, **not** a universal completion veto.

For necessary generated failure/reproduction data, optional `--recovery-justification '<JSON>'` binds declared purpose to current reported trees or exact executable groups; the same argument is accepted by `task-finalize`. First inspect the report, then supply this shape, copying its exact task/tree identity/snapshot or group id/snapshot (either selection array may be omitted):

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
  ],
  "groups": [
    {
      "id": "<exact reported group id>",
      "snapshot": "<exact reported group snapshot>",
      "reason": "Retain these exact executable members to reproduce the recorded native failure."
    }
  ]
}
```

This is an invocation-scoped same-user declaration, not authenticated historical provenance, a persisted bypass or a new certificate. Input is at most 16 KiB and 20 selected trees/groups combined, with at least one selection; each reason is 20–1,000 non-control characters. Existing `{task, allocations}` tree callers remain compatible. Group id/snapshot bind this task, scratch identity, placement, corroborated build/provenance and the complete exact member paths/identities/signatures. Snapshot hashes cover bounded observed metadata/probes, **not full executable contents**; IDs are selectors, not authority. Added/removed/substituted members, category changes, stale identities or changed observed member/receipt metadata invalidate the binding. Unrelated evidence outside group membership is not justified and does not invalidate that group's declaration. Foreign/stale bindings, prefix/root-wide assertions, duplicate selectors, unknown keys, empty or malformed input remain visible unknown, never silently waive placement. A valid declaration applies only to its exact tree/group; unrelated positive misplacement still refuses, even when another declaration is invalid. No reason is invented for old hold markers.

The canonical finalizer invokes this once per new close attempt (also dry-run), before lifecycle writes and with existing ownership/control snapshot checks. Warnings/unknowns do not veto attributed completion. Prior accepted Done/tail reconciliation and explicit legacy `--resolve-closure` skip it, retaining clocks/attribution/partial-effect semantics. This is a narrow placement safeguard, not engineering/report certification or cleanup authority. On a refusal, correct future producer placement or obtain separately authorized exact-data review/remediation; never blindly delete/move data or clear historical markers just to close. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) applies; hygiene introduces no migration or retention effect.

## Temporary explicit-request clean-scratches agreement

The temporary agreement belongs to its [original operator approval](https://github.com/eye1/pivan-workspace/blob/main/epics/E0005-pivan/T1492-categorized-task-scratch-evidence-disposable/plan.md#temporary-operator-agreement--clean-scratches), not to Pivan's repository-wide policy. That owner defines the approved operator and scope, the explicit-request-only ticket waiver, and its installed-adoption retirement condition. Consult it before relying on the agreement; do not infer applicability or retirement from this guide, a source merge or release publication. The precautions below grant no cleanup authority and do not replace the approval's limits.

On each requested use freshly verify exact task/path/ownership and complete current process-use checks. Preserve active/reopened/locked/ambiguous targets, originals, aliases, every worktree, logs/receipts/screenshots and necessary failed/reproduction state. Databases/non-reconstructable data require independent sufficient proof and authorization; size/names/past inspection/closure alone never suffice. Never follow aliases, remove whole scratch roots, invoke live retention sweeps, signal orphans, bypass denied permissions or patch installed helpers. Incomplete/warning probes retain the target; discount only exact inspector-owned descriptors, not all Python/tool processes. Any permission handling for read-only test copies requires the known exact owner/artifact contract, never broad chmod/elevation. Report actual removed/preserved/partial effects and measured free space, distinguishing allocation estimates from APFS-exclusive reclamation. Unknown checks permit only independent proven-safe candidates; this documentation performs no cleanup.

## Automatic terminal-task retention

Read this section and [Current closure policy](#current-closure-policy) for routine
closure/expiration questions. Retention implementation also reads the
[association view](#one-bounded-current-association-view), both identity contracts
([durable](#device-independent-durable-identity), [scheduled](#device-independent-scheduled-ownership)),
[coordination](#activity-coordination-and-manual-separation) and
[bounds](#bounds-reports-and-inspection), plus the affected resource safeguard below.
Inspection/incident work adds the matching [closure diagnostic](#scratch-closure-diagnostics-and-explicit-legacy-resolution)
or [exact-target recovery](#separately-authorized-incident-adoption-and-exact-target-recovery).
Union these reads for cross-resource changes; the selector grants no cleanup authority.

With a matching app/runtime installed, Pivan exclusively owns automatic task-resource disposal. Model task sessions must not invoke worktree removal, retention apply/sweep or broad filesystem deletion for cleanup, including after Done. They report source/worktree/CI facts and independent process keep/stop decisions. Completion itself performs no disposal. The selected-workspace serial scheduler sweeps immediately at open/resume, then one hour after each completed sweep. Lifecycle/CI events, eligibility deadlines, skips and failures cannot accelerate cleanup. Missed opportunities never stack. Workspace replacement/close cancels subsequent effects, not a Git/filesystem operation already started. No Pi cleanup worker, remote-CI polling or daemon after app exit is involved.

## Current closure policy

All three resource types use exactly one age authority: the current canonical checklist's owner-written `**Closed at:**` zoned ISO instant, normalized to UTC. Exactly one supported status is required. Current `✅ Done` and `❌ Cancelled` are closed; a current nonterminal status excludes the task even when old closure fields remain. Missing, duplicate, malformed or future dates/status retain the resource with a bounded diagnostic. `Closure ID` may correlate lifecycle events but is not required for scheduled disposal.

The five installation-wide periods are configurable in **App Settings → Scheduled cleanup expiration** as whole hours from 1 to 87,600 (ten years). Each sweep reads one immutable policy; saving does not run or reschedule cleanup. Task resources become eligible at or beyond the configured period from the current `Closed at`. Temporary entries must be older than their period, measured from their own modification time. Shortening periods can make existing items eligible at the next scheduled opportunity; deleted content cannot be restored by rollback.

| Disposable resource                                   | Default period | Age measured from |
| ----------------------------------------------------- | -------------- | ----------------- |
| Physical source worktree or exact absent registration | 6 hours        | Task `Closed at`  |
| Positively registered disposable scratch category     | 6 hours        | Task `Closed at`  |
| Evidence, root/default and all unclassified scratch   | 7 days         | Task `Closed at`  |
| Associated task origin feature ref                    | 7 days         | Task `Closed at`  |
| [System temp folder entries](#system-temp-folder)     | 24 hours       | Last modification |

No Git lifecycle history, committedness, board corroboration, tip committer time, physical creation/mtime or first-observed grace supplies permission. An uncommitted current owner write is usable. Missing legacy dates are retained without automatic migration or fallback grace. Reaffirmation preserves the date; Notes, same-lane, CI and session bookkeeping do not renew it. [Reopen the Done task](pivan-harness-cli.md#reopen-a-done-task) before expiry to keep resources that still exist. The next close records a new date. Retention intentionally accepts a rare reopen/reclose racing deletion after the sweep's one current observation; it does not repeatedly reread task bytes or acquire a task-writer lock to eliminate that race.

With a separately authorized compatible runtime update, only positively allocated disposable categories shorten to six hours. All old/unclassified root data retains seven days without moves or a new installation/request-time clock; the predecessor's uniform48-hour root expiry is no longer used. With defaults, at six hours only the verified disposable subtree may be removed; root/evidence/default/source aliases remain. At seven days existing concrete root safeguards permit whole-root expiry. Configured scratch periods remain independent, including reversed periods: if evidence/default expires first, pinned immediate non-disposable entries may expire while the verified disposable allocation, its root identity and external registration remain. Whole-root removal requires all recognized contained classes to be due; ambiguous proof retains the root with a diagnostic, never clamps the periods. A classification refusal never shortens old data. No manual acceleration is implied.

**Recovery risk is explicit:** closed-task scratch, dirty/untracked/ignored/uncommitted/unmerged/unpushed worktrees and remote-only or undelivered origin content are disposable. Remote refs may be deleted despite an open PR, local-ahead commits or checked-out source. Recovery can require a follow-up task and recreated worktree; discarded content is not guaranteed recoverable. Rollback cannot recover already deleted content.

## System temp folder

After task-resource cleanup, the same scheduled job uses the app's `$TMPDIR` only if it is an absolute, private directory owned by the current user, not a symlink. It removes old top-level `pivan-*` and `pi-claude-code-*` entries, excluding the live `pivan-pi-rpc-image-attachments` store. It also prunes old regular files one level inside `node-compile-cache/<version>/` and removes empty version directories. Other names stay untouched. Paths cannot be supplied by callers; inspection never deletes.

Deletion uses pinned directories and no-follow checks. Foreign-owned, replaced and mounted entries are not followed or removed. The pass stops on cancellation or after at most 5,000 removals or 60 seconds; subsequent hourly runs reevaluate surviving entries. Partial deletion can change an interrupted directory's modification time. The sweep result and app log report system temp counts separately; temp errors do not fail or skip task-resource cleanup. Native Git and GitHub wrappers live in app support rather than `$TMPDIR`.

## One bounded current association view

One sweep-local view covers canonical tasks and their current repository/feature/base records and source-alias targets. Each selected repository binding is resolved once; known same-origin clones share branch conflicts. Exact current cross-task feature/base/physical/alias claims preserve the affected resource, including claims from terminal tasks. Base aliases such as `origin/main` normalize to `main`; feature names stay literal. Missing unrelated metadata is not a wildcard claim; null/missing base and feature fields on an unrelated row do not veto a whole origin repository. Positive exact feature/base claims still count on incomplete rows, while malformed essentials on the selected owner or incomplete bounded inventory retain affected candidates. No committed dirty/deleted claims, historical claimant walks or final stabilization scans remain. A claimant appearing after observation is an accepted race, not a reason to reconstruct the old proof stack.

Origin discovery inventories the exact verified repository's live heads. Within the bounded verified same-origin group (including logical repository aliases), association follows this order:

1. A unique full canonical task explicitly recording the literal feature ref is authoritative, including custom names with no task ID or unrelated/multiple incidental tokens. Short-ID collisions in other epics cannot veto or reassign that exact owner. Multiple explicit full owners, current base/default/shared claims, unresolved exact competing claims and essential-identity failures still preserve the ref.
2. Without an exact record, an adjacent complete epic/task pair such as `e0005-t1459-feature` or `repair/E0005-T1459/old` may resolve only against existing canonical tasks with verified current repository/origin association. Epic and task tokens separated by words are never independently combined; conflicting, embedded, malformed or partial pairs retain.
3. Legacy short names use only an unambiguous repository-backed task association. Tokens are case-insensitive `tNNNN` with exactly four digits and non-ASCII-alphanumeric separators or string boundaries on both sides: `t1459-feature` and `feature/T1459/old` qualify; `unrelatedt1459`, `t14590`, `t1459word` do not. Same-short-ID cross-epic ambiguity without an exact/full association retains.

Names are fallback evidence, never a task record, ownership receipt or deletion authorization. Closure/age, current controls, inventory bounds and exact observed-SHA effects remain independent. Older named branches remain discoverable after the current feature name changes; scheduled discovery does not reconstruct PR/session history. Ambiguous old repair refs need separately authorized exact-case reconciliation through supported tooling based on real task/repository evidence; if unavailable, retain and report, never backfill guessed metadata or treat a merged PR alone as deletion permission. Missing essential base metadata on the selected owner still refuses that candidate; unrelated incomplete rows follow the bounded association contract above. This naming/association change does not backfill or remediate legacy metadata.

## Concrete deletion safeguards

Select [scratch](#scratch-deletion-safeguards), [physical worktrees](#physical-worktree-deletion-safeguards),
[absent registrations](#absent-registration-deletion-safeguards) or
[origin refs](#origin-ref-deletion-safeguards) for the affected effect, together with
[retention's shared implementation context](#automatic-terminal-task-retention).
Physical/registration uncertainty also requires the origin-ref safeguards when it
can affect associated ref disposal.

## Scratch deletion safeguards

**Scratch:** only physical canonical `<workspace>/scratch.noindex/<epic-id>/<task-id>` directories uniquely mapped to selected-workspace tasks are candidates. Pin workspace, ancestors and target; reject symlink/redirect/replacement/mount boundaries. Descriptor-relative no-follow traversal unlinks contained aliases without following them, including dangling source aliases, nested repositories, FIFO/socket and tracked disposable contents. Never traverse into task state/content, primary clones or external alias targets. Registered disposable effects pin their observed category registration/marker and canonical ancestors again before traversal; replacement or malformed proof refuses early deletion; an exact genuine historical marker does not. Logs, screenshots and downloads expire with their evidence/default seven-day root without archiving. Preserve necessary evidence in durable task/PR text; do not commit or upload new screenshots.

Scheduled scratch traversal may add only the owner-write bit to an already opened, identity-verified same-user read-only directory, so owned copied-package probes with `0555` parents and `0444` files can expire. This is preparation under existing exact disposal authority, not a chmod-on-EACCES retry: regular files are never made writable, aliases are not followed, and mount/replacement checks remain. Foreign ownership, attached ACLs (including Linux default ACLs), filesystem flags, special mode bits or unavailable protection inspection refuse preparation; no ACL/flag clearing or privilege fallback exists. Earlier removals or prepared directories can survive a later failure: reports stay failed/partial, not rolled back or fully reclaimed. Siblings continue and only the next ordinary hourly opportunity may reconsider surviving resources under fresh proof. A missing/replaced category marker or invalid content still refuses early category deletion; failure never grants reclassification. Shared manual/legacy cleanup and worktree-residual traversal do not opt into permission preparation.

Before scratch recursive effects, cleanup advances/fsyncs the freshly pinned
canonical task scratch root's mtime under the existing exclusive task-inode lease.
This is a measurement dirty hint for storage, not eligibility, an effect
journal or proof of removed bytes. Same-owner/no-follow/protection checks refuse
rather than relaxing permissions for the hint. It covers nested partial mutation
with surviving directories and interrupted/lost replies before later sweep phases.
Storage only briefly observes a shared task lease at sample start/commit, never
across traversal; busy coverage retains prior facts. The saved root stamp survives
cache/restart comparison without consuming truncated reports. Cleanup failure stays
failed and its original evidence remains; source rollback cannot restore data.

## Physical worktree deletion safeguards

**Physical worktrees:** bounded configured-root and verified-primary registration inventory is physical-first, not reconstructed from mutable branch metadata. Exclusive receipts bind exact workspace/epic/task/target identity. Verify nonprimary target, selected primary/common-Git/admin/receipt/target/ancestor identities at the effect boundary. Missing, foreign, replaced or nonexclusive ownership retains; never silently adopt it. Multiple receipt-owned targets for one task remain independent. Explicit same-repository allocations retain separate literal branch/base/PR rows; current `source-allocations/<repo>/<branch-segment>` aliases contribute exact competing claims alongside the established default aliases. Alias expiration does not hide physical receipt-owned targets or renew their closure age. For supported recreation/selection after disposal, see [source setup](pivan-harness-cli.md#recovering-and-selecting-allocations-t1791); recovery is not cleanup, receipt adoption or a broad registration prune. Inventory caps remain 256 parents/primaries, 4,096 entries per namespace/registration directory and 16,384 combined observations; incomplete inventories preserve their targets. Diagnostics retain at most 128 details plus omissions.

Removal uses guarded `git worktree remove --force --force -- <verified-absolute-target>`, preserving refs. The scheduled-only repeated force handles Git's worktree lock; it is not a manual-removal exception. A started-effect journal retains exact physical identity independently of report eviction. Retry requires the original surviving inode/admin/receipt/ancestor binding, not a replacement. Where Git removed only the `.git` link, reconstruct it exclusively inside that same proven inode before Git removal. Where registration/receipt are gone but the original journal-bound directory remains, existing pinned no-follow residual traversal may remove only that exact residual; no arbitrary recursive deletion or blanket prune.

Before an already-admitted physical worktree effect, its owner also pins the
same writable same-owner directory inode, takes nonblocking EX, advances/fsyncs
its mutable stamp and holds the descriptor through Git or residual traversal.
Native storage sample start/commit briefly take SH, never a walk-long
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

## Absent-registration deletion safeguards

**Absent-directory registrations:** a prunable label is not permission. Require current exclusive receipt, verified topology/admin/common-Git/HEAD and independent current exact target/HEAD association, or an actual original-target started-effect journal. Without this authority retain with a diagnostic; no candidate history lookup repairs it. Keep the journaled bounded registration inventory and atomic maintenance-owned non-directory reservation at the absent name. Remove only pinned no-follow entries; release only the transaction's own guard after confirmed registration absence. Lost reservations, recreated targets, unexpected entries or replacements retain. Registration reconciliation and physical removal remain distinct counts; already absent is not newly deleted. Partial registration uncertainty preserves its associated origin ref.

## Origin-ref deletion safeguards

**Origin refs:** selected-workspace resolution is explicit, never basename-only or rescued by a same-named managed clone. Primary/top-level/common-Git and a single matching fetch/push origin must agree. Reject credential-bearing/unsupported provider URLs. GitHub.com origins are supported. Obtain only exact repository/default identity, once per verified binding; unknown/authentication/transport/malformed identity retains. Exclude current default/base/shared refs and current cross-task conflicts. Validate ref grammar and full inventory SHA. No ancestry, object fetch, delivery/PR/local-work, branch-protection/rules/visibility capability proof or repeated provider bracketing remains. Server-enforced protection still binds and refusal is reported, never bypassed.

The only remote mutation is one exact expected-SHA compare-delete against the observed pinned origin. Concurrent advancement/recreation survives the lease. A command-only isolated transport remote with no fetch mapping prevents collateral tracking-ref/config mutation (including Git 2.56 URL mapping); namespace collisions refuse. Never delete/rewrite local heads, tracking refs, config, task/history or CI facts. Confirm actual absence before reporting deletion. Server refusal with unchanged head is failed; ref advancement is skipped/preserved; independent absence is not newly deleted. Started/uncertain effects remain durably journaled. A later hourly opportunity reconciles original authoritative presence/absence before any subsequent attempt; no same-sweep replay. Cancellation cannot claim rollback of an already-started effect.

<a id="device-independent-durable-identity-t1754"></a>

## Device-independent durable identity

OS device numbers are mount observations that change across reboot/remount, so a **saved** device is evidence only. Manual/shared owner receipts, retention smoke scopes, participant receipts, branch-health workspace bindings, repair-request keys, Pi grouping sidecars and saved `device:inode` Start/successor/publication bindings compare inode (plus type and birth when both sides have it); receipts written without birth stay readable. Short-lived descriptor, mount-boundary and race checks inside one operation still compare the live device and inode. Legacy device-keyed repair records and grouping sidecars are found by bounded lookup, never rewritten on read; conflicting candidates refuse for exact-target reconciliation. Compatibility grants no Start, merge, repair or deletion authority.

<a id="device-independent-scheduled-ownership-t1475"></a>

## Device-independent scheduled ownership

Scheduled proofs use `["scheduled-inode-birth-v1", inode, type, birth-time]` in the exact canonical workspace/task and configured worktree namespace, corroborated by primary/common-Git/admin topology and current competing claims. This is not a global inode identifier or permission by pathname. Inode/type/birth replacement, foreign scope, symlinks and current mount boundaries still refuse. Native/Python flock and open-descriptor comparisons retain contemporaneous device observations solely for current-operation coordination, not durable ownership.

When birth evidence is available, new exclusive owner receipts add version-1 `scheduledBinding` with exact workspace/worktree-root scope and four typed identities. Existing schema-1 fields remain intact for manual/shared readers; conflicting old/new evidence refuses. macOS uses birth time; Linux new bindings use no-follow `statx` birth time without external probes. Unsupported/missing birth evidence retains the resource with an exact-target reconciliation diagnostic, never an inode-only fallback. Complete legacy receipts can be interpreted after device-only renumbering through the full independent scope/topology proof, without rewriting receipt bytes. Inspection never migrates them.

New scheduled keys omit devices from known typed identity fields, preserving opaque receipt evidence and entry-content hashes. A started legacy physical/orphan effect keeps its **original journal key** only after complete residual/ancestor/entry/guard validation; multiple started journals for one target retain for reviewed reconciliation. Lost `.git`/admin recovery never adopts a replacement. Missing/ambiguous evidence requires reviewing that exact owner/target/journal; no live repair or blanket migration is implied.

Older scheduled readers cannot resume tagged proofs and fail closed; manual readers retain their original identity contract. Preserve journals before any downgrade and use a matching forward runtime for recovery. [Runtime adoption](components-overview.md#runtime-dependencies-and-delivery) grants no live reconciliation. The bounded final-200-report-row omission limitation is unchanged; an omitted detail is not evidence that ownership passed.

## Activity, coordination and manual separation

Scheduled physical and scratch disposal remain activity/content independent: live/retained sessions, processes, cwd/open files, participant receipts/shared leases, task/Git locks, CI and dirty disposable contents do not veto or renew age. Overdue resources can disappear beneath live processes. Sweeps neither consult nor retire participant receipts as a prerequisite and never kill holders or erase locks to manufacture eligibility. Shared workspace-inode admission and exclusive maintenance-directory-inode single-flight remain independent target controls. Short exact-task scratch transactions additionally serialize allocation/reuse with fresh deletion proof/traversal, without leasing runtime use or extending closure age; unrelated task setup is not excluded.

Manual checks use the checklist's single Done or Cancelled status to distinguish closed tasks. A closed task's saved owner is not liveness evidence. An active dispatcher state protects it only if its heartbeat is no more than six hours old; a future heartbeat counts as fresh, but a missing or invalid one does not. Unfinished and unknown states keep their existing protection. Execution locks and active Remote CI still protect the task. Confirmed Sources and Storage removal also retain their Stop/Pause/return/pushback, current file/cwd use and other effect-specific checks. Lifecycle resolution and explicit legacy cleanup retain their separate confirmation, content and history requirements.

The [Files Storage wrench](workspace-browsing.md#files-storage-estimates-t1512) starts a separate report-first session, not a scheduler sweep; its [`storage-remove`](pivan-harness-cli.md#storage-cleanup-report-and-removal) removes only operator-named paths and refuses while a retention sweep holds the maintenance directory.

## Bounds, reports and inspection

Keep existing cancellation, finite output/inventories, 30-second local planning, rotating 64-live-origin opportunity window, 240-second origin phase, cumulative 60-second candidate plan/effect budget, 15-second transport calls and 1,800-second native deadline. No parallelism, larger budgets or immediate retries. Branch work starts independently after scratch/physical work; each plan streams to its effect. Rotating opportunities provide bounded fairness, not a completion-time guarantee.

```bash
# Read-only: no clocks, journals, config/ref writes or cleanup.
pivan-harness task-retention inspect
```

Cleanup itself runs only through the app scheduler (`retention.sweep`); the former
`task-retention apply` has no CLI entry.

Native Settings owns atomic, revision-checked `task-cleanup.json` in the installation app-support directory (`Library/Application Support/com.pivan.app` beneath the resolved HOME/account home). Schema 1 requires a revision and a `policy` with `worktreeSeconds`, `disposableScratchSeconds`, `evidenceScratchSeconds`, and `originBranchSeconds`. New saves also include `systemTempSeconds`; omission uses the 24-hour default without rewriting existing files. Each period must be a whole-hour integer from 3,600 to 315,360,000 seconds. Unrelated top-level settings survive saves. Absence alone uses defaults without writing; invalid/unreadable/unsupported configuration is preserved and blocks affected disposal, not silently reset. Native and Python share HOME/account-home resolution, including ignoring `/var/root` for a nonroot account. A helper reads the file once for both sweep and standalone inspection, returning `effectivePolicy`; no policy payload or arbitrary path is added to the strict app-operation wire. A matching app/helper is required; older runtimes ignore these settings and may use hardcoded periods after downgrade.

No arbitrary deletion paths or clock overrides are accepted. Inspection is not advance deletion permission. Apply carries observed eligibility/current sharing to concrete effect checks, not another lifecycle/provider/history proof. Existing schema-v1 records/readers remain compatible and historical bytes are not rewritten. Legacy `tasks`, physical `worktrees` and `worktreeTerminals` clock fields stay readable but never authorize age; the latter also retain exact started/residual journals. `originBranchEffects`, latest 200 operation reports and fixed `nextSweepSeconds: 3600` retain truthful deleted/retained/skipped/failed/cancelled/already-absent distinctions. Corrupt/unavailable/over-bound ledgers are preserved for reconciliation, not reset.

The latest helper `sweepProgress` checkpoint remains at most 32 KiB, latest 32 stages/16 samples with omission counts and fixed-key disjoint `stageTotals`. Stage/effect boundaries persist; intermediate updates are at most once per second, not per catalog row. A contender cannot replace the owner's checkpoint. Native `retention-native-v1.json` remains separately atomic/no-follow, at most 8 KiB with bounded 1000-character error, correlated run ID/native PID/source helper identity/timestamps and cancellation/timeout/failure/returned outcome. Interrupted helper checkpoints stay incomplete, started effects uncertain, never rolled back. These diagnostics are not lifecycle or disposal authority.

The opt-in disposable measurement driver is `tools/pivan-harness/tests/fixtures/multi_resource_retention.py` (`--source <checkout> --case <new-root>`). Default inputs are 1,990 packets/78 scratch/seven worktrees/80 refs/32 noisy commits. Compare identical semantic manifests, instrumented sources and serial cold pairs; `--warm` must prime both sides equally. Setup/verification are excluded, real Git/filesystem/effects counted beneath wrappers, fake provider transport labeled (not live network). Server-side hooks model protected-ref rejection. Actual Python Git children exclude Git grandchildren. Account for phase timing, current catalog reads/parses, persistence/journals, effects/refusals/deferrals and work per useful effect, not just aggregate speed.

Source-native local/origin/orphan fixtures exercise the real scheduler and parent-stream transport on owned disposable resources. A narrowing-only smoke manifest cannot hide competing claims or grant eligibility; production calls remain unscoped. Never run the ignored allowlisted live smoke without separately explicit scope. Apply [installed-helper compatibility](pivan-harness-cli.md#pivan-harness-cli-and-command-manifest).

## Scratch closure diagnostics and explicit legacy resolution

Scheduled inspection reports missing/duplicate/malformed/future current `Closed at`, invalid status, current conflicts or concrete target errors. It never invents a date, resolves Git history or backfills old packets. Restore actual owner-written evidence; when genuinely unavailable retain or seek separately authorized exact-target manual disposition.

The independent explicit lifecycle writer still supports:

```bash
pivan-harness task-finalize <absolute-task-path> --close-authorized --resolve-closure
```

This opt-in operation retains its original canonical target/writer/lock/content-durability and bounded historical proof semantics. It can recover a provable actual historical instant while preserving attribution/status/provider/lock/tail history; it never stamps now on an undated legacy task, creates grace, performs cleanup or bulk adoption. Scheduled cleanup never calls it. Missing history needed by this explicit operation is its own limitation, not a scheduled prerequisite.

## Separately authorized incident adoption and exact-target recovery

For helper updates, apply [installed-helper compatibility](pivan-harness-cli.md#pivan-harness-cli-and-command-manifest).
Existing incident data remains; an implementation session must not run live apply. Before any separately authorized exact-target recovery, retain the original native/helper run IDs, errors, reports/journals and necessary durable evidence. Refresh the canonical status/clock, target and ancestor ownership/identities, category registration/marker and any historical marker provenance; distinguish the surviving original allocation from a replacement. An errno, old path, size or prior eligibility snapshot grants no permission. On missing/changed proof or independent ACL/immutable protection, retain and route through the supported owner for an exact decision, never broad chmod, hold clearing, guessed dates or accelerated retry. Source rollback cannot restore already deleted data.

Undated terminal scratch is expected to remain retained by scheduled inspection. For a separately authorized exact task, the existing explicit closure-resolution writer above can use bounded committed current-lifecycle owner provenance; creation time, Git commit time, mtime, observation time and worker fields are not substitutes. Split owner writes can be provable, but ambiguous events, unavailable/truncated history or evidence predating a reopen must be reconciled or retained. Reaffirming an undated terminal task must not stamp now. Inspecting historical proof is not writing a recovered clock, and proof for one task never authorizes bulk backfill or cleanup of another.

Forward [Remote CI Repair](monitoring-workflows.md#explicit-remote-ci-repair-t1250)
creates an ordinary owning task. Its explicit task-source-setup/categorized
scratch and own canonical closure use these same rules; original-task closure
cannot expire a new active repair's allocations. This does not convert historical
unowned sessions or upgrade nonexclusive receipts through reuse. Exact old owner/
scratch disposition and any compatible reconciliation operation remain separately
gated; no association with an expired original or improvement ticket is inferred.
