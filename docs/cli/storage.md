# CLI — Artifacts, scratch and storage

← [Command index](../pivan-harness-cli.md)

Place or import task evidence, inspect cleanup candidates, and handle legacy content.

## Categorized task scratch

`task-scratch path <task> [--create] [--category evidence|disposable]` resolves
canonical scratch or its finite category children. [Scratch allocation and recovery](../task-scratch.md#explicit-recovery-and-disposable-categories)
owns private creation, proof/refusals, task-inode coordination, bounded contention
handling and mixed-version adoption; root exports/source aliases remain compatible.

`task-scratch import-input-images <absolute-task> --image <absolute-path> [--image …] [--json]`
imports the supplied images into that task's registered `evidence/input-images/`.
Pass literal manifest paths, once per image. The command refuses noncanonical,
symlinked or non-regular inputs, or destinations it cannot prove ignored and
untracked in the workspace Git index. It uses safe, exclusive filenames, reuses
an identical collision after readback and chooses a fresh name for different bytes.

Each verified copy reports its source, destination, link relative to the task
folder, byte count and SHA-256. The default output includes Markdown links; `--json`
outputs an array with `source`, `destination`, `link`, `size` and `sha256` fields.
Stop on a nonzero exit: stderr names the blocker, and output reports only earlier
verified copies, which remain in place. The command verifies bytes, not image
meaning; it does not edit task files or establish readiness. See
[submitting guided Create images](../task-scratch.md#explicit-recovery-and-disposable-categories).

`task-scratch preserve` is removed; select necessary failed/reproduction data into evidence with its purpose instead.

`task-scratch hygiene <task> [--json] [--recovery-justification <JSON>]` is bounded read-only exact-task inspection. Exit 0 allows warnings, 2 identifies positively proven substantial generated misplacement, and 3 reports unknown/incomplete scope or proof, not a blanket close veto. It never allocates, follows source aliases, clears historical markers or cleans data. See [warning-first hygiene](../task-scratch.md#warning-first-pre-close-hygiene) for advisory rebuildable-bulk placement warnings, Cargo/Node tree and corroborated Mach-O exact-member group proof, shared budgets, placement-separated accounting and invocation-scoped recovery bindings. Declared binary hashes are not independently verified byte equality; unsupported or incomplete proof remains nonblocking unknown.

## Storage cleanup report and removal

`storage-report [--json] [--top N]` is the read-only report behind the [Files storage cleanup wrench](../workspace-browsing.md#files-storage-estimates). It writes no files, stamps, locks or journals; it takes only the shared workspace admission that other inspectors use.

- **Scope.** The five categories match the Storage footer: Main repos (only ignored, untracked `target`, `node_modules`, `.next` and `dist` subtrees; a busy `target/` is split into its children), Worktrees, Artifacts, Disposable scratches and Other scratches. Task files (`epics/`) are excluded. Roots are the selected workspace plus the configured repositories and worktree roots.
- **Items.** Each has `path`, `category`, `kind` (`worktree`, `task-scratch`, `scratch-bulk`, `unowned-scratch`, `build-output`, `artifact`, `shared-tool`), `allocatedBytes`, `complete`, `owner` (epic, task, status, Closed at, age) or `unowned` (`no-epic`, `no-task`), `verdict` (`candidate` or `kept`), `reasons` and `inUse` (process IDs and commands from one `lsof` pass, or `unknown`). Each category lists the top N candidates and large kept items (default 5, at most 50).
- **Verdicts.** Worktrees need a terminal owner proven by their ownership receipt, a Closed at older than `effectivePolicy.worktreeSeconds`, a clean checkout, merged proof (the remote base contains HEAD, or a merged PR has that head) and no process use. Task scratch needs a terminal owner that passes [manual activity protections](../task-scratch.md#activity-coordination-and-manual-separation): rebuildable bulk inside it (`node_modules`, `.next`, `target`, `dist`, `build`, `DerivedData`, `*.app` bundles, Python venvs and Cargo homes with a registry directory and package-cache marker) qualifies immediately, `disposable/` after its expiry and the rest after the evidence expiry. Unowned entries of the workspace scratch root (`scratch.noindex/`) qualify when no process uses them; Pivan's own state there is always kept. Artifacts listed in `artifacts/README.md`, or containing a listed entry, are kept as shared resources. Children of the hidden `.tools/` root are reported under Artifacts with kind `shared-tool` and are always kept ("shared tool environment in .tools/").
- **Gain.** Per-category and overall `gainBytes` count each candidate inode once and exclude artifacts and inodes also held by kept items. Allocated bytes are not reclaimable bytes.
- **Bounds.** Traversal is no-follow and same-device with per-item and total time and entry caps. A capped item is `complete: false`, listed in `incomplete[]` and shown with `+`; its size is a lower bound, never a complete total.
- **Closed but untracked worktrees** lists Done or Cancelled owners' worktrees that scheduler retention does not track or will not remove, with its reason.

Exit 0 on a report, 1 when the report cannot be built, 2 on usage errors. JSON carries `schemaVersion: 1`.

`storage-remove <exact-path>... [--dry-run] [--json]` removes only the exact paths named, each checked fresh with the report's classifier. It is the narrow operator-named exception to [scheduler-owned disposal](../task-scratch.md#activity-coordination-and-manual-separation) and changes no retention period; there is no override flag.

- **Admission.** A path must be absolute and normalized (no globs, `..` or trailing slash), inside a resolved root, with no symlinked component and on its root's device. Roots and category roots, `epics/`, Git metadata, files tracked by the workspace, Main repos checkouts, epic scratch containers, Pivan's own scratch state, `artifacts/README.md`, listed shared artifacts and their ancestors, and everything in `.tools/` are kept. A target must still be a report candidate, contain no linked worktree (or, outside task scratch, nested repository) and be fully traversable within bounds.
- **Effects.** Under the workspace admission and the maintenance directory (a running retention sweep refuses), and for task scratch also the task's scratch lease, the command re-verifies the candidate, process use and the identities of the target and its ancestors. It then takes the [storage-change lease](../git-workflows.md#maintenance-and-shared-store-coordination): ancestors shared, the measured root exclusive (both nonblocking), a same-owner writable check, an mtime advance of at least 1 ns and `fsync`, held through the effect. When the target is itself a measured root, its container is stamped. Worktrees go through the confirmed worktree-only removal (non-forced `git worktree remove`; branches, refs and scratch stay); everything else through descriptor-relative no-follow removal from the pinned parent. Lease contention or a changed identity keeps the path with no effect.
- **Result.** Each path is `removed`, `kept` (with reason), `partial` (error and what survives) or `absent` (never counted as removed); removed paths name the stamped measured root. `df` free bytes before and after are reported for affected volumes. `--dry-run` runs every check up to the lease and reports `wouldRemove`, with no lease, stamp or effect. Exit 0 when everything was removed, absent or would be removed, 1 when anything was kept or partial, 2 on usage errors.

## Explicit local task-content commits

```bash
pivan-harness task-content status /absolute/workspace/epics/E0005-example/T0001-example
pivan-harness task-content commit /absolute/workspace/epics/E0005-example/T0001-example
```

Retired and handled inside the CLI dispatcher, not listed as a command;
this compatibility heading and both command spellings remain for old callers. Both return exit 3 with `RESULT: retired` and the canonical primary
workspace `artifacts/<epic>/<task>/` destination. They do not inspect attachments,
copy/migrate files, create directories, commit, reconcile staging or use the network.
A retirement response is not successful persistence. Invalid/aliased targets refuse.

Use [retained artifacts](../workspace-artifacts.md) for all new task attachments,
including small text and submitted images. Ordinary artifact writes and close need
no content commit, feature worktree or PR. Root operational state and deliberate
source/tracked migration delivery keep their existing policies. Legacy content stays
readable; no automatic migration/deletion or operational eligibility expansion occurs.

Existing local-ahead content commits are still real history, not operational state.
Use the [reviewed ancestry-preserving reconciliation recipe](../git-workflows.md#retained-content-publication-and-primary-reconciliation)
only under its explicit scope/ownership gates. No automatic reset, stash, push or
reclassification is introduced. Historical command results and partial effects remain
unchanged; an older installed runtime can still produce local commits until separately
authorized compatible adoption.

Matching installation is required. Source/package tests do not upgrade the app;
contributors can use `python3 <source>/tools/pivan-harness/cli.py --workspace
<workspace> task-content ...` on disposable fixtures. Do not patch installed bytes,
rewrite historical packets, or infer install/restart/release authority.
