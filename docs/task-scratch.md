# Task scratch and terminal retention

Put raw logs, attachments, captures, provider receipts and reproduction inputs in scratch. Keep conclusions, decisions and inspected evidence references in their task, PR or code owner. Use [trace stdin](cli/task.md#trace-append) rather than staging a second narrative or certificate; file-consuming commands and older helpers may still need files. [Retained artifacts](workspace-artifacts.md) are separate.

Scratch lives at `<workspace>/scratch.noindex/<epic-id>/<task-id>/`, independent of slugs, CWD and repository location (for example `scratch.noindex/E0005/T0001/`). Git ignores it and macOS Spotlight excludes it. Task state and tracked `content/` stay in the task folder. Atomic state-file temporaries and OS/toolchain internals are not task scratch; do not change global `TMPDIR`.

```bash
PIVAN_TASK_SCRATCH=$(pivan-harness task-scratch path "$PIVAN_TASK_PATH" --create)
pivan-harness task-source-setup "$PIVAN_TASK_PATH"
git -C "$PIVAN_TASK_SCRATCH/source-worktree" status --short --branch
```

Pi exports `PIVAN_TASK_SCRATCH` without creating it. Creation uses mode `0700` for a new leaf, never chmods existing scratch or parents or changes umask. Privacy-sensitive consumers require a private leaf or separately authorized preparation. [Source setup](cli/source.md#source-setup-and-worktree-contracts) lazily creates `source-worktree` and `source-worktrees/<normalized-repo>` aliases to app-owned physical worktrees. Root aliases win. One-repo defaults and indexed multi-repo variables remain distinct: a multi-repo task never gets a default merely because only one alias exists. Invalid task context clears exports.

## Explicit recovery and disposable categories

Use `pivan-harness task-scratch path "$PIVAN_TASK_PATH" --category evidence --create` or `--category disposable --create` (see [CLI contract](cli/storage.md#categorized-task-scratch)). App and helper must agree on root and category proof; adoption does not move existing data.

- **Evidence:** compact logs, diagnostic/source/artifact receipts, inspected PNGs and necessary reproduction inputs. Guided Create images use the ticket's `evidence/input-images/` via [import](cli/storage.md#categorized-task-scratch) and [inspection/linking](session-launch-workflows.md#screenshot-intake), never inherited scratch or artifacts. They are local-only and expire with evidence, without their own clock or hold; separate from `evidence/screenshots/`. Existing copies are not migrated.
- **Disposable:** rebuildable toolchain homes (`CARGO_HOME`, venvs, caches), staged apps or binaries, build outputs and temporary runtime/data copies. Use the allocated paths. Persist compact evidence before owned disposal. Failure or unsettled execution does not change the class or its six-hour default after closure. Select exact necessary failure data into evidence with its purpose; do not copy a whole runtime/cache or infer preservation from a receipt. Keep failure, cleanup and settlement facts separate. [CLI storage](cli/storage.md#categorized-task-scratch) covers the retired `preserve` command.

Categories are created exclusively as `0700`. An existing readable `0755` root may contain them only if owner-controlled and not group/world writable; root permissions are not changed. Private external registration binds workspace/task/root/ancestor/category inode, type and birth identity plus an exclusive private marker. Existing unclassified names, redirects, foreign or replaced objects and invalid proof retain the default expiry, not a guessed class. This is same-user provenance, not authentication. Inspect/reuse without adopting or rewriting records; no task/Kanban migration. An empty marker or the exact historical `preserve-recovery-v1\n` on proven disposable data is valid unchanged and has **no retention effect**. Other bytes, evidence-category tokens, absent or foreign/replaced/nonprivate/hardlinked proof do not establish a category.

Allocation/reuse and deletion proof/traversal share a short exclusive lease on the canonical task-directory inode (both categories share the domain), under shared workspace admission. See [writer order and contention](git-workflows.md#managed-git-mutation-locking) and [ADR 0007](adr/0007-task-retention-and-scratch-safety.md#decision). Unrelated tasks proceed independently; a task-lease holder never takes maintenance, upgrades, or calls a nested allocator. Cleanup skips contention to the next normal sweep. Filesystem/identity/proof errors are not retried; interrupts release descriptors, not another holder, locks or partial publication. Read-only verification is not a runtime-use lease. Settle older in-flight allocators/cleaners before adopting matching versions together; mixed-version concurrency is unsupported and receipt/marker bytes need no migration. [Installed-helper compatibility](cli/runtime.md#installed-helper-compatibility) applies.

## Build and smoke placement

All epics, including E0005: keep worktrees for source/edits, isolate mutable build state per source worktree and prefer supported output-directory controls. Before reusing preparation check exact source (including dirty/deleted/nonignored untracked inputs), config, locks/dependencies, toolchain/mode and complete output inventory. Missing or uncertain proof rebuilds/refuses. Keep debug/probe and ordinary artifacts distinct; record reuse basis and resource disposition.

[Checkout-local compiler reuse and admission](development-testing.md#checkout-local-compiler-reuse-and-admission) owns Pivan's `src-tauri/target` exception: source setup verifies owner/aliases/registration before smoke selection; stopping/failing cannot dispose the target, and old scratch targets/receipts are not adopted. Runtime/fixtures and evidence use their normal categories; Vite dev needs no production output. Keep `node_modules` and bundled Pi checkout-local for Node/native resolution and preparation locks; production assembly owns checkout-relative `dist`/Tauri bundle resources and verification. These worktree-owned exceptions inherit its six-hour default, not a general exception for generated bulk or old smoke equivalence. Other projects own their exceptions, e.g. [Trainer's verified preparation and disposal](https://github.com/codexa-bh/ai-garmin-trainer/blob/main/docs/smoke/ownership.md#preparation-reuse-and-owned-disposal).

## Warning-first pre-close hygiene

[`task-scratch hygiene`](cli/storage.md#categorized-task-scratch) inspects only the canonical task's physical scratch, without following aliases, allocating, executing package tools or changing data, classification or closure. Missing scratch is absent. Reports include unique regular-file logical and allocated (`st_blocks * 512`) bytes, coverage, category proof, historical marker provenance, largest files, recognized trees and exact executable groups. Hard links count once at their lexicographically first path and do not prove generated bulk. Counts exclude aliases/special files, are not APFS-exclusive reclaim estimates, and reads can update atime.

- **Advisory only:** 300 MiB total, or outermost recognizable rebuildable trees outside `disposable/` (build outputs, app bundles, venvs, Cargo homes). Placement warnings use spare finding slots and observed allocated bytes (lower bound when incomplete); they never change exit or closure. Verified disposable may be large. Historical markers prove neither purpose nor a hold; ambiguous/inaccessible/replaced/mounted objects are unknown, not name-based proof.
- **Refusal:** new canonical closure only, with positive recognized default/evidence misplacement, at least 128 MiB of **both** unique logical and allocated generated bytes and no exact recovery justification. Cargo needs coherent `deps` plus `.fingerprint`/`incremental` and at least three producer-shaped compiled files with binary/archive magic. Node needs `node_modules/.package-lock.json`, three matching installed name/version manifests and real payloads. Names, enclosing size, ordinary evidence and small fixtures cannot establish it.
- **Executable copies:** require bounded thin little-endian 64-bit Mach-O executable structure, coherent load commands/segments and usable `LC_UUID`, plus a coherent same-user `native-<UUID>/bin/app`, `.synthetic-smoke-run` and bounded schemaVersion 1 `receipt.json` binding runId, exact canonical root, `sourceIdentity` (`<40-hex commit>:<64-hex source digest>`) and declared `binarySha256`. Do not read config/tokens, load/execute candidates, run binary/package tools, hash whole executables or follow receipt paths. Names, UUID, mode, size or declared hash alone are not proof; unsupported format stays unproven, malformed supported data and conflicting same-source/UUID declarations are unknown/incomplete.
- **Exact groups:** `generatedGroups` bind placement, source, declared hash, observed build and ordered member paths, durable identities, signatures, bounded build observations and selected producer declarations. Small copies can aggregate within a group; disposable members cannot contribute to or shelter other placement bytes. No double-counting between detectors or unrelated enclosing evidence. A preparation/release copy needs explicit receipt `binarySource` naming an inventoried task-relative `prepared-app` or `release-app` with matching observed build. Declared SHA-256 is not verified equality, reuse proof or hostile same-user authentication.
- **Coverage:** cooperative 5 s; 50,000 entries, 4,096 names/directory, depth 32, 1,024 encoded bytes/path; 8 MiB aggregate probes, 16 KiB per manifest/producer metadata/native header and 512 B per Cargo/Node payload header; 20 tree/group candidates, 128 exact members and 40 findings. The 20 largest-file rows report omissions. Pinned no-follow traversal and rechecks detect observed replacements, not a snapshot. A reached scan limit or omitted non-placement finding disables refusal; omitted advisory-only warnings do not. Never silently truncate a group. Text is escaped and width-bounded; JSON preserves bounded names, identities, uncertainty and bindings, not file contents/tokens.

## Justifying exact recovery data

Run hygiene first. Both hygiene and `task-finalize` take `--recovery-justification '<JSON>'` with the exact report bindings (either selector array may be omitted):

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

This invocation-scoped declaration is not persistent authority or authenticated history. Input is at most 16 KiB, one to 20 combined selectors and 20–1,000 non-control characters per reason. Existing `{task, allocations}` callers remain compatible. Group snapshots bind exact scratch, placement, corroboration and member paths/identities/signatures using bounded observed metadata/probes, not whole binary bytes. Membership, placement, identity or observed receipt changes invalidate the binding; unrelated evidence does not. Foreign/stale, broad/root/prefix, duplicate, unknown-key and malformed input stays unknown; a valid selector cannot excuse unrelated misplacement. Never infer a reason from a historical hold.

[Finalization](cli/task.md#finalization-admission-and-recovery) runs hygiene once on each new close, including dry runs, before lifecycle writes and with ownership/control rechecks. Warnings/unknowns do not veto; accepted Done/tail recovery and `--resolve-closure` skip it. A refusal calls for corrected producer placement or separately authorized exact-data review, not blind move/delete/marker changes. Hygiene is not certification, adoption, cleanup or a retention override.

<a id="temporary-explicit-request-clean-scratches-agreement"></a>

## Operator-specific cleanup agreement

The [operator-specific approval](https://github.com/eye1/pivan-workspace/blob/main/epics/E0005-pivan/T1492-categorized-task-scratch-evidence-disposable/plan.md#temporary-operator-agreement--clean-scratches) owns the express-request ticket waiver, fresh safety checks and compatible-installation retirement condition; this guide grants no cleanup authority. If applicable, discount only exact inspector-owned descriptors. Read-only copies need their exact owner/artifact contract, not broad chmod or elevation.

## Automatic terminal-task retention

For routine questions read [closure policy](#current-closure-policy). For implementation also read [current association](#one-bounded-current-association-view), [durable identity](#device-independent-durable-identity), [scheduled ownership](#device-independent-scheduled-ownership), [coordination](#activity-coordination-and-manual-separation), [bounds](#bounds-reports-and-inspection) and the affected [resource safeguards](#concrete-deletion-safeguards). For incidents add [closure diagnostics](#scratch-closure-diagnostics-and-explicit-legacy-resolution) or [exact-target recovery](#separately-authorized-incident-adoption-and-exact-target-recovery). [ADR 0007](adr/0007-task-retention-and-scratch-safety.md#decision) owns the independent-proof design.

Only Pivan's selected-workspace scheduler disposes of task resources automatically on a matching runtime. Model sessions do not run removal, retention apply/sweep or broad cleanup, even after Done. Report worktree/delivery and process dispositions independently. Completion removes nothing. Runs are serial: at open/resume and one hour after the last sweep ends; no lifecycle/CI/deadline trigger, acceleration on skip/failure, backlog, Pi worker, remote-CI polling or after-exit daemon. Workspace replacement/close cancels subsequent, not already-started, effects.

## Current closure policy

Scheduled task-resource age comes solely from the current canonical checklist's single supported status and owner-written zoned ISO `**Closed at:**`, normalized to UTC. Done and Cancelled are terminal; open tasks stay protected even with stale fields. Missing, duplicate, malformed or future proof retains with a diagnostic. Closure ID correlates but does not authorize. No commit/history, first-observed grace, mtime, board state or tip timestamp is a substitute. Uncommitted owner writes count; reaffirmation and bookkeeping do not renew age. No migration of undated tasks. [Reopen](cli/task.md#reopen-a-done-task) before expiry to protect surviving resources; next close sets a new date. Reopen/reclose after a sweep's current observation can race expiry by design, without repeated lifecycle reads or a task-writer lock.

**App Settings → Scheduled cleanup expiration** configures whole hours (1–87,600) installation-wide. Each sweep captures one policy; saves neither run nor reschedule it. Task resources qualify at or beyond the period; temporary entries must be older than theirs. Shortening can advance eligibility at the next ordinary sweep.

| Resource                                        | Default  | Age from          |
| ----------------------------------------------- | -------- | ----------------- |
| Physical worktree or exact absent registration  | 6 hours  | Task `Closed at`  |
| Proven disposable scratch                       | 6 hours  | Task `Closed at`  |
| Evidence, root/default and unclassified scratch | 7 days   | Task `Closed at`  |
| Associated origin feature ref                   | 7 days   | Task `Closed at`  |
| [System temp entries](#system-temp-folder)      | 24 hours | Last modification |

Only positively allocated disposable data gets the shorter default; old/unclassified data stays in place on compatible adoption, with no new clock. If disposable expires first, other root contents/aliases remain. In the reverse order, pinned immediate non-disposable entries can expire while the verified disposable allocation, root identity and external registration remain. Whole-root removal requires all contained classes due and concrete safeguards; ambiguous proof retains, never clamps periods or shortens old data.

**Recovery risk:** closed-task scratch, dirty/untracked/ignored/uncommitted/unmerged/unpushed worktree contents and undelivered origin refs may disappear. Open PRs, local-ahead commits and checked-out branches do not protect origin refs. A follow-up may need a new worktree; rollback cannot recover deleted data.

## System temp folder

After task resources, prune the app's `$TMPDIR` only if absolute, private, same-owner and not a symlink. Candidates: old top-level `pivan-*` and `pi-claude-code-*`, except live `pivan-pi-rpc-image-attachments`, and old regular files one level inside `node-compile-cache/<version>/` plus empty version dirs. Other names stay. No caller path or inspection deletion. Pinned no-follow checks exclude foreign/replaced/mounted entries. Stop on cancellation, 5,000 removals or 60 s; next hourly pass reevaluates survivors. Partial deletion may change a directory mtime. Temp counts are separate; errors do not fail/skip task-resource cleanup. Native Git/GitHub wrappers live outside `$TMPDIR`.

## One bounded current association view

A sweep inventories current canonical task repository/feature/base records and aliases once per repository binding. Verified same-origin clones share branch conflicts. Exact competing feature/base/physical/alias claims protect, including terminal claims. Base aliases normalize (`origin/main` → `main`); feature refs stay literal. Unrelated null/missing metadata is not a wildcard; exact positive claims on incomplete rows count. Missing owner essentials or incomplete inventory retains affected targets. No history-based claims or final stabilization scan; later claimants can race the observation.

For exact verified live origin heads, including logical aliases, use this precedence:

1. A unique full canonical task's literal feature record wins, including custom names with no or incidental IDs. Multiple full owners, default/base/shared claims, unresolved exact competitors or failed essential identity retain.
2. Otherwise an adjacent complete epic/task pair (`e0005-t0001-feature`, `repair/E0005-T0001/old`) can resolve against an existing task with verified current repository/origin. Never combine separated tokens; embedded, conflicting, malformed or partial pairs retain.
3. Otherwise a legacy short name needs unambiguous repository-backed association. `tNNNN` is case insensitive, exactly four digits, bounded by string ends or non-ASCII-alphanumeric separators: `t0001-feature` and `feature/T0001/old` qualify; `unrelatedt0001`, `t00010` and `t0001word` do not. Same-short-ID ambiguity retains.

Names do not create records, receipts, age/control proof or deletion permission. Older feature names remain discoverable without reconstructing PR/session history. Reconcile ambiguous refs only through separately authorized exact-case tooling and real evidence, otherwise retain. No guessed backfill or permission inferred from a merged PR.

## Concrete deletion safeguards

Read [shared context](#automatic-terminal-task-retention) and the affected proof: [scratch](#scratch-deletion-safeguards), [physical worktrees](#physical-worktree-deletion-safeguards), [absent registrations](#absent-registration-deletion-safeguards) or [origin refs](#origin-ref-deletion-safeguards). If local uncertainty affects a ref, also read the origin proof. [ADR 0007](adr/0007-task-retention-and-scratch-safety.md#decision) covers effect independence and exclusion.

## Scratch deletion safeguards

Operate only on uniquely mapped physical canonical task scratch. Pin workspace, ancestors and target; reject symlink/redirect/replacement/mount boundaries. Descriptor-relative traversal unlinks contained aliases (even dangling), nested repos, FIFO/socket and tracked disposable contents without following aliases into state, primary clones or external targets. Repin registration/marker and ancestors before early category deletion; missing/replaced/invalid proof refuses. Logs, images and downloads expire normally without archival; preserve necessary facts in task/PR text, never commit/upload new screenshots.

Scheduled scratch traversal may add only owner-write to an already opened, identity-verified same-owner read-only directory (e.g. `0555` parents with `0444` files). This is admitted preparation, not retry-on-EACCES; never change regular-file mode or follow aliases. Refuse foreign ownership, ACLs (including Linux default ACLs), flags, special mode bits or unavailable protection inspection; no clearing or elevation. Manual/legacy and worktree-residual traversal do not opt in. Earlier removals/preparation may survive a later failure; report partial, continue siblings and reevaluate only at the next ordinary sweep.

Under the existing exclusive task lease, advance/fsync the pinned root mtime before recursion as a storage measurement dirty hint, not eligibility or proof of removed bytes. Same-owner/no-follow/protection checks can refuse. It covers deep partial failure and lost replies; storage compares the stamp across restart and briefly observes a shared lease only at sample start/commit. Busy coverage retains prior facts. No cleanup failure becomes success or permits reclassification.

## Physical worktree deletion safeguards

Inventory is physical-first across the configured root and verified primary registrations, not branch metadata. Use an exclusive workspace/epic/task/target receipt plus fresh nonprimary target, selected primary/common-Git/admin/receipt/target/ancestor identities. Missing, foreign, replaced or nonexclusive proof retains without adoption. Multiple targets remain independent; explicit same-repository allocations have separate literal branch/base/PR rows and exact `source-allocations/<repo>/<branch-segment>` alias claims alongside defaults. Expired aliases do not hide receipt-owned worktrees or renew age. [Source setup](cli/source.md#recovering-and-selecting-allocations) owns recreation, not receipt adoption or broad prune. Bounds: 256 parents/primaries, 4,096 entries/namespace or registration dir, 16,384 combined observations, 128 diagnostic details plus omissions; incomplete inventory retains.

Use scheduled `git worktree remove --force --force -- <verified-absolute-target>` (refs preserved). As [ADR 0007](adr/0007-task-retention-and-scratch-safety.md#decision) specifies, this is not a manual exception. A started journal survives report eviction. Retry only with original inode/admin/receipt/ancestor proof. If Git removed only `.git`, reconstruct it exclusively in the proven inode; if registration/receipt are gone but the original journal-bound directory remains, only pinned no-follow traversal of that residual is allowed. No blanket prune or recursive fallback.

Before an admitted physical effect, pin the same writable same-owner inode, take nonblocking EX and advance/fsync its stamp through Git or residual traversal. Storage briefly takes SH at sample start/commit, never across the walk. Busy/changed/protected notification refuses before effects without relaxing permissions. Deep partial failure or lost replies stay failed/uncertain; a residual without admissible `.git` is historical/unsafe measurement, not fresh zero. Registration-only and origin effects are separate. Explicitly confirmed Sources discard uses the same notification after fresh topology/coordination checks without inheriting scheduled receipt/history eligibility or double force. Storage itself never changes measured contents.

## Absent-registration deletion safeguards

Require current exclusive receipt, verified topology/admin/common-Git/HEAD and independent current exact target/HEAD association, or an original-target started-effect journal. Prunable labels and candidate history are not proof. Journal bounded registration inventory, reserve the absent name atomically with a maintenance-owned non-directory, operate on pinned no-follow entries and release only the transaction's guard after confirmed absence. Lost guards, recreated/replaced targets and unexpected entries retain. Registration and physical removal are distinct counts; already absent is not newly deleted. Partial uncertainty protects the associated origin ref.

## Origin-ref deletion safeguards

Resolve from the selected workspace, never by basename or a substitute managed clone. Primary/top-level/common-Git and a single matching fetch/push origin must agree. Require supported credential-free GitHub.com origin and exact provider repo/default identity once per binding. Unknown/auth/transport/malformed results retain. Exclude current default/base/shared/competing refs and validate ref grammar and full live inventory SHA. No ancestry/fetch/delivery/PR/local-work or repeated provider-proof prerequisite; server protection and refusals still bind.

One exact observed-SHA compare-delete on the pinned origin preserves advancement/recreation. Use an isolated command-only remote without a fetch mapping to avoid tracking-ref/config mutation (including Git 2.56 URL mapping); namespace collision refuses. Never rewrite local refs, config, task/history or CI facts. Confirm absence before reporting deletion: unchanged server refusal is failed, advancement skipped/preserved, independently absent not newly deleted. Journal started/uncertain effects durably; reconcile original authoritative presence/absence at a later hourly opportunity, never replay in the same sweep or claim cancellation reverted an effect.

## Device-independent durable identity

Saved device numbers are evidence, not identity. Manual/shared receipts, smoke scope, participant/branch-health bindings, repair keys, Pi grouping and saved Start/successor/publication bindings compare inode plus type/birth when both sides have them; birthless receipts remain readable. Current descriptors, mounts and race checks still compare live device and inode. Bounded legacy device-key lookups never rewrite on read; conflicts require exact reconciliation. No effect authority follows from compatibility.

## Device-independent scheduled ownership

Scheduled proof is `["scheduled-inode-birth-v1", inode, type, birth-time]` in the exact workspace/task and configured namespace, with topology and competing-claim corroboration. It is not a global ID or path permission. Reject replacement, foreign scope, symlink or mount boundaries. Current flock/descriptor checks still use live devices. Native birth evidence (macOS birth time, Linux no-follow `statx`) is required; no inode-only fallback.

New exclusive receipts with birth evidence add version-1 `scheduledBinding` with workspace/worktree-root scope and four typed identities; schema-1 manual/shared fields stay. Conflicts refuse. Complete legacy receipts after device-only renumbering can prove ownership through full scope/topology without rewriting bytes. Typed scheduled keys omit device, not opaque receipt evidence or content hashes. Keep an original started legacy physical/orphan journal key only after exact residual/ancestor/entry/guard validation. Multiple journals or missing/ambiguous proof need exact reconciliation; never adopt a replacement or bulk-migrate. Older scheduled readers fail closed on tagged proofs; preserve journals for matching forward recovery if downgrading. Omitted bounded report rows do not prove ownership.

## Activity, coordination and manual separation

Scheduled scratch/physical expiry is independent of session, process, cwd/open-file use, participant/shared lease, task/Git lock, CI and dirty content. Overdue resources may disappear beneath processes; never kill holders, erase locks or retire receipts to manufacture eligibility. [Maintenance coordination](git-workflows.md#maintenance-and-shared-store-coordination) owns shared workspace admission and maintenance single-flight; the short [scratch lease](#explicit-recovery-and-disposable-categories) serializes proof/effects without extending runtime or age. [ADR 0007](adr/0007-task-retention-and-scratch-safety.md#decision) describes the exclusions.

Manual checks differ: a single Done/Cancelled status is necessary but a saved owner is not liveness. An active dispatcher on a closed task protects it only with heartbeat at most six hours old (future is fresh; missing/invalid is not). Unfinished/unknown tasks, execution locks and active Remote CI are protected; confirmed Sources/Storage operations retain Stop/Pause/return/pushback, live files/cwd and effect-specific checks. Lifecycle resolution and legacy cleanup have independent confirmation, content and history gates. The [Files Storage wrench](workspace-browsing.md#files-storage-estimates) is report-first; [`storage-remove`](cli/storage.md#storage-cleanup-report-and-removal) is exact operator-named removal and refuses during scheduled maintenance.

## Bounds, reports and inspection

Serial and cancellable: 30 s local planning, rotating 64-live-origin window, 240 s origin phase, 60 s cumulative candidate budget, 15 s transports and 1,800 s native deadline. Stream each branch plan to effect independently after scratch/physical work. No parallelism, immediate retries or fairness guarantee beyond bounded opportunities.

```bash
# Read-only: no clocks, journals, config/ref writes or cleanup.
pivan-harness task-retention inspect
pivan-harness task-retention inspect --task epics/E0005-example/T0123-example
```

`--task` takes one exact canonical task directory in the selected workspace. It shows every row attributed to that task by the existing discovery pass, without the workspace report's display limit. It does not change planning bounds, eligibility or safeguards; an absent row does not prove a resource is absent.

Only app `retention.sweep` cleans; no CLI apply, arbitrary delete paths or clock overrides. [App operations](app-operations.md#wire-contract-v1) owns wire shape/parent settlement. Legacy clock fields stay readable but not authoritative; existing schema-v1 records are not rewritten. Exact started/residual and `originBranchEffects` journals and the latest 200 reports distinguish deleted, retained, skipped, failed, cancelled and already absent, with fixed `nextSweepSeconds: 3600`. Corrupt, unavailable or over-bound ledgers are preserved for reconciliation.

## Retention policy and diagnostics storage

Native Settings writes revision-checked atomic installation `task-cleanup.json` under resolved `Library/Application Support/com.pivan.app`. Schema 1 needs revision and `policy` keys `worktreeSeconds`, `disposableScratchSeconds`, `evidenceScratchSeconds`, `originBranchSeconds`; saves include `systemTempSeconds`, whose omission means 24 h without rewrite. Periods are whole-hour integers 3,600–315,360,000 s. Preserve unrelated keys. Only absence selects defaults; invalid/unreadable/unsupported files stay intact and block affected disposal. Native/helper resolve HOME/account home consistently (ignore `/var/root` for nonroot), read once per sweep or inspection and report `effectivePolicy`. No arbitrary path/settings payload on the wire. Older runtime downgrades can use fixed periods instead.

Helper `sweepProgress` is at most 32 KiB, with latest 32 stages/16 samples plus omissions and disjoint fixed-key `stageTotals`. Persist effect/stage boundaries; intermediate writes at most once per second, never per row; contenders cannot replace it. Native `retention-native-v1.json` is separate, atomic, no-follow, at most 8 KiB and a 1,000-character error, correlating run ID, native PID, source helper identity, times and returned/failure/timeout/cancel outcome. Interrupted checkpoints stay incomplete and started effects uncertain. Reports grant no disposal/lifecycle authority.

For comparative measurement use [`multi_resource_retention.py`](../tools/pivan-harness/tests/fixtures/multi_resource_retention.py) (`--source <checkout> --case <new-root>`). Defaults: 1,990 packets/78 scratch/seven worktrees/80 refs/32 noisy commits. Match semantic manifests, instrumentation and serial cold pairs (`--warm` primes both). Exclude setup/verification; count real Git/filesystem effects below wrappers and actual Python Git children, not grandchildren; label fake provider and hook-modeled rejection. Compare phases, catalog work, journals, effects/refusals/deferrals and useful work, not only total time. Source-native disposable fixtures exercise local/origin/orphan scheduler and parent transport. Narrowing scopes cannot mask competing claims or grant eligibility. Production stays unscoped; ignored live smoke needs separate explicit authority.

## Scratch closure diagnostics and explicit legacy resolution

Inspection reports missing/duplicate/malformed/future current closure, invalid status, conflicts and target errors. It never writes a guessed date or uses Git history. Restore actual owner-written proof or retain/seek authorized exact disposition.

```bash
pivan-harness task-finalize <absolute-task-path> --close-authorized --resolve-closure
```

Only this opt-in lifecycle writer may recover a provable historical close under its [target/writer/history contract](cli/task.md#attributed-task-completion), preserving attribution, status, provider, lock and tail history. Bounded committed owner provenance for the **current** lifecycle can include split writes, never creation/commit/mtime/observation/worker dates or ambiguous, truncated or pre-reopen evidence. Never stamp now, create grace, clean or bulk-adopt. Scheduled retention does not invoke it; inspection does not write a clock.

## Separately authorized incident adoption and exact-target recovery

Use [matching installed helpers](cli/runtime.md#installed-helper-compatibility). No live apply from implementation. Retain original run IDs, errors, reports/journals and necessary evidence. Before an authorized exact recovery, refresh status/clock, target/ancestor identities, category registration/marker and historical marker provenance; distinguish original survivor from replacement. An errno, name, size or earlier plan grants nothing. Missing/changed proof or independent ACL/immutable protection calls for retention or exact owner reconciliation, never broad chmod, hold clearing, guessed dates or accelerated retry.

[Remote CI Repair](monitoring-workflows.md#explicit-remote-ci-repair) creates its own task, worktree/scratch and closure; the original task's closure cannot expire active repair resources. Historical unowned sessions and nonexclusive receipts do not gain ownership from reuse. Old scratch disposition or compatible reconciliation remains separately gated.
