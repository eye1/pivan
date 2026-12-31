# CLI — Source, PR and CI delivery

← [Command index](../pivan-harness-cli.md)

Allocate and sync a worktree, publish a PR, wait for required CI and merge safely.

## Source setup and worktree contracts

These optional managed-workflow helpers are not prerequisites for ordinary source
contribution. Workspace AGENTS and advertised skills own task procedure; the active
task/epic/run contract owns authority. The helper contracts below grant none.

Read this setup core and [allocation/primary safety](#worktree-allocation-and-primary-safety)
for setup changes; add [recovery/selection](#recovering-and-selecting-allocations)
for disposal recovery or multiple allocations. Shared allocation changes read all three.

`task-source-setup <task-path> [--repo <name>]` resolves catalog/`--repo` source, delegates worktrees, upserts `kanban.json.repositories[]`, appends trace and prints the next command. Aliases are `scratch.noindex/<epic-id>/<task-id>/source-worktree` (first/one repo) and `source-worktrees/<repo>` (explicit selection). Pass `--repo <name>` for ambiguous catalogs. Use quoted `$PIVAN_SOURCE_WORKTREE` when set; otherwise select and name a concrete indexed `PIVAN_SOURCE_REPO_<N>_NAME`/`_WORKTREE`, never guess an unset default.

Without `--repo`, inference reads logical `name` fields from the validated `repos.json`
`repositories` array. Paths and remote guidance remain inert: setup neither evaluates
them nor infers identity from paths. Missing catalogs or empty arrays require
`--repo <name>`; multiple names are ambiguous. Malformed catalogs and duplicate or
unsafe names refuse before worktree/state writes. Explicit `--repo` takes precedence.

Successful setup also checks the selected checkout's GitHub origin and base against
[saved CI setup](#saved-repository-ci-setup) in the task epic's committed primary/main
catalog. An exact usable entry (including explicit no-CI) is quiet. Otherwise stderr
identifies the target and catalog and points to explicit discovery and review. If the
origin cannot be identified, the warning starts with how to resolve it. Setup does not
run discovery or write the catalog; the warning does not change setup output on stdout,
allocation or success status.

For an explicitly authorized primary outside the application clone catalog, pass both the logical name and absolute primary path:

```bash
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan-workspace --repo-path /authorized/selected/workspace
```

`--repo-path <absolute-primary>` requires an explicit nonempty `--repo <name>`; the name stays the alias/metadata identity and the path, passed as one argument to the canonical worktree helper, overrides the default application clone. Identity is never inferred from the path or a catalog declaration, so it works for a selected-workspace primary with no application clone or a same-named decoy clone. The worktree helper validates the primary and keeps all safety refusals, never falling back to another clone. Existing ownership, aliases and repository metadata behavior are kept; a conflicting named alias is never repointed. Missing names, empty/relative paths and missing/non-Git/unsafe primaries fail. Calls without the flag keep catalog/name-only behavior.

New default branches use verified canonical epic/task identity: `epics/E0001-tools/T0208-example` produces `e0001-t0208-example`, independent of selected epic or repository name. Source setup passes the full task path to allocation and ownership binding. An explicit `--branch` selects its literal branch; established current feature records, exclusively owned registered worktrees and repository-verified source aliases are reused unchanged. Missing PR-associated branch identity, duplicate same-branch allocations, ambiguous defaults and unknown/nonexclusive reuse refuse rather than adopting ownership. Multiple distinct branches for the same task/repository are supported with explicit selection below. Repeat source setup also preserves the saved repository base unless `--base` is supplied; PR/CI metadata and aliases are not renamed or repointed. Use a full task path when the same short selector exists across epics.

## Recovering and selecting allocations

Use the same supported command after managed worktree disposal:

```bash
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan
# Explicitly create or reuse another allocation; this does not switch the default:
pivan-harness task-source-setup "$PIVAN_TASK_PATH" --repo pivan --branch repair/alternative
```

The literal `--branch` identifies one allocation. Each branch has its own canonical
physical path, exclusive receipt and ordinary `repositories[]` row keyed by
`(name, featureBranch)`, including its own base and PR history. Existing rows and
opaque data survive setup; a secondary allocation never renames a repository or
replaces another branch's PRs. The returned concrete **Worktree** and branch-qualified
`source-allocations/<repo>/<collision-safe-branch>` alias select the secondary.
Use the quoted `git -C` path from setup output or trace for that allocation.
The original `source-worktrees/<repo>` and root alias remain unchanged. Default and
indexed `PIVAN_SOURCE_*` exports describe each logical repository's corroborated
**default**, not the most recently selected allocation. Multiple allocations do not
create extra indexed repository exports or a new GUI allocation-selection workflow.

No-selector calls reuse the existing repository default or a sole established
identity. If scratch aliases have expired and several allocations remain, setup
refuses to guess: select a literal branch and use its returned path. Selection in
this ambiguous case does not promote it to default. Normal legacy single-allocation
and multiple-logical-repository behavior is unchanged.

Recovery leaves exact dangling aliases in place and recreates only the recorded
branch's configured canonical target after safe ancestor/identity checks. A surviving
local feature head is reused without reset. If only origin retains the feature,
setup verifies its singular matching fetch/push identity, obtains the exact observed
feature commit with bounded transport and restores that history—not main. Unknown
transport/authentication and ambiguous evidence are not missing refs; an established
branch absent both locally and remotely refuses rather than substituting the base.
Divergent local/origin heads refuse non-destructively; differing ancestor-related
heads preserve the local head with a diagnostic, leaving integration separate.

An absent target with a surviving Git registration requires exact supported-owner
reconciliation; setup reports it and does not prune registrations, remove aliases,
adopt old receipts or force a duplicate checkout. Foreign/replaced/redirected targets
and conflicting ownership remain refusals. Partial failures print retained allocation
facts: inspect those facts and retry the same selection, never blindly allocate another.
Task-inode transactions serialize compatible setup/scratch effects; ordinary Git and
owner checks still bind. Scheduled retention discovers every receipt-owned allocation
independently and includes branch-qualified aliases in exact competing claims, with
unchanged closure clocks/proofs. No live cleanup is part of setup.

For branch-specific PR bookkeeping use `kanban-transition --repo <name>
--feature-branch <literal-branch>` with the PR flags. Full `--repository-json` selects
by name/featureBranch; `--pull-request-json` additionally supplies `featureBranch`
when a name has several allocations. Unselected scalar/PR patches refuse ambiguity.
`task-pr --repo <concrete-worktree>` continues selecting the actual repository/head;
merged predecessors still permit normal follow-up PRs.

Older allocators reject multiplicity; older source-context readers do not understand
repeated repository identities. Apply [installed-helper compatibility](runtime.md#installed-helper-compatibility),
preserving metadata/receipts and coordinating writers rather than removing safety
evidence. Live recovery remains separately authorized.

## Worktree allocation and primary safety

Read with the [setup core](#source-setup-and-worktree-contracts); recovery and
multiplicity also require [recovery/selection](#recovering-and-selecting-allocations).

Worktree names alone cannot claim task ownership. Existing branches, worktree paths and receipts are never migrated automatically.

The internal worktree helper behind `task-source-setup` creates/verifies app-owned `<worktrees-root>/<normalized-repo>/<task-or-branch>` from `origin/main`, using canonical catalog clones under `${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}`. It refuses unsafe primaries, normalizes segments collision-safely, writes no Spotlight marker (older roots may hold a `.metadata_never_index` file, which readers skip and Spotlight ignores), honors `PIVAN_WORKTREE_ROOT`, and prints branch/base/path.

Primary dirt is classified without staging, cleanup or content inheritance. Unrelated untracked files (including task inputs/outputs) proceed automatically; exact root checklist/plan/trace/tech-spec/friction/Kanban/lock files under existing committed task packets, regular added or modified decision logs of committed epics (`epics/E…/decisions.md`) and files at `epics/E…/briefs/<feature>.md`, and generated-only README/epic INDEX rows or epic status changes also proceed. Both staged and unstaged summary boundaries must be generated-only; human prose, deletes/renames and arbitrary tracked source/config/docs remain explicit classification gates. Diagnostics show category counts and at most ten escaped, width-bounded path entries; source setup preserves these diagnostics, including on success. The feature checkout starts from the requested committed base, never primary dirt.

`--allow-dirty-primary` remains an explicit, policy-bound acceptance of explained unrelated tracked changes, not automatic recovery. It cannot bypass unmerged indexes, ongoing merge/rebase/cherry-pick/revert operations, wrong/detached primary branches, missing bases, repository/branch/target collisions, ownership or canonical write-root/marker safety. Overrides resolving inside the primary are refused before marker/worktree allocation, including symlink aliases. Existing dirty feature content remains untouched on reuse. [Installed-helper compatibility](runtime.md#installed-helper-compatibility) applies.

See [checkout preparation](../contributor-setup.md#prepare-a-checkout) for the separate
repository development step, [starts/chains](../task-successors.md) and
[scheduler resource ownership](../task-scratch.md#automatic-terminal-task-retention).

## Pre-PR task base sync

```bash
pivan-harness task-base-sync <task> [--repo <name>] [--branch <name>] [--json] [--dry-run]
```

Without `--branch`, sync uses the recorded default feature worktree. Pass
`--branch` with the literal name of a saved allocation to sync that worktree
against its own saved base. It checks the canonical worktree and its alias when
present, and refuses an unknown branch before fetching. It does not change the
default allocation. Use `--repo` for an ambiguous catalog or an explicitly
configured source such as `pivan-workspace`. The command reports the selected
branch and worktree in text and JSON. It refuses missing or contradictory
ownership/base records, primary or base checkouts, detached HEAD, dirty worktrees,
active Git operations, and repositories without a single `origin` fetch URL.
Commit reviewed changes before running it.

Under the [managed Git mutation lock](../git-workflows.md#managed-git-mutation-locking),
it fetches only the exact base branch into `refs/remotes/origin/<base>` and merges
that commit without editing the message. There is no push, rebase or automatic
conflict resolution. A refusal after fetch can leave the tracking ref updated.

For `pivan-workspace`, ordinary base updates (including task state) integrate in
place. Sync checks **every commit reachable only from the feature**, even when
already up to date. A task file or generated summary change there refuses with
`workspace-task-state`, even if later undone. Human prose can change in the same
summary. Each merge is compared with its own latest common ancestor with the
saved base, not its first parent; all feature-side parents are checked too.
Shallow, grafted, unrelated or ambiguous workspace ancestry refuses. A preview
uses only local tracking data, which may be stale; without a local workspace base
it refuses rather than clearing history.

After a workspace merge, sync checks the parents, operational content and feature
patch against the fetched base. A changed patch (even overlapping work already
on the base) needs review. A failed verification leaves the result in place:
inspect the reported heads, history and base-relative diff before proceeding.
Do not push feature-authored task state. This check is not a push hook or a
substitute for reviewing later changes. See
[task-state refusals](#recover-a-workspace-task-state-refusal).

| Status           | Exit | Meaning                                                                                                                                                                      |
| ---------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `up-to-date`     | 0    | The feature already contains the fetched base.                                                                                                                               |
| `fast-forwarded` | 0    | The feature now points to the fetched base.                                                                                                                                  |
| `merged`         | 0    | A merge commit was created.                                                                                                                                                  |
| `dry-run`        | 0    | Checks passed locally; no fetch or merge. The local tracking ref may be stale or missing.                                                                                    |
| `refused`        | 1    | No successful sync; inspect the reason and any recorded effects.                                                                                                             |
| `conflicted`     | 3    | The unresolved merge stays in place. Follow the [conflict skill](../../src-tauri/harness-skills/.agents/skills/resolve-conflicts/SKILL.md) before validation or publication. |

`--json` emits one result on stdout (invalid argument syntax exits 2 with usage
on stderr). `status`, `reason`, and `message` give the outcome, refusal code, and
diagnostic. `repo`, `worktree`, `branch`, `base`, `beforeHead`, `head`, and
`baseHead` identify observed inputs and commits, or are `null` when not established.
`dryRun` is the requested mode; `fetched` confirms an observed tracking update, not
that the ref moved (`null` means the fetch outcome is unknown). `mergeAttempted`
reports whether sync tried to merge, not whether it succeeded. `incomingPaths` lists base changes since the common ancestor;
`conflictPaths` and `operationalPaths` list paths requiring attention. `diffCheck`
reports `git diff --check` findings in the feature diff (committed changes only,
using the original feature head if conflicted). Findings are informational; review
the incoming paths and decide which validation to repeat before publishing.

## Recover a workspace task-state refusal

If an older helper refused **incoming** task state, run [base sync](#pre-pr-task-base-sync)
on the original allocation with a compatible runtime. If the current helper
refuses **feature-authored** task state, review the listed paths and reconcile the
feature commits before delivery. Do not copy task state onto another feature branch.

## Task PR selection and remote-CI outcomes

`task-pr --repo <worktree>` scopes publication to that worktree's GitHub repository,
head and base. It reuses one matching **OPEN** PR. If only **MERGED** predecessors
exist, creation mode can create a follow-up and queries its returned URL rather
than the historical branch selector. Closed-unmerged history without an open
follow-up, ambiguous/truncated metadata, and authentication/query failures stop
before mutation. Creation failures are never blindly retried.

To inspect or save a PR snapshot, including a historical PR:

```bash
pivan-harness task-pr --repo <source-worktree> --view-only [--head <branch> [--base <branch>] | --pr <n>] [--save --task <path>]
```

Without `--pr`, lookup uses the selected worktree's branch (or `--head`) and
`--base` (default `main`). `--pr <n>` selects by positive number in that repository,
regardless of local branch, and cannot be combined with `--head` or `--base`.
The command prints the PR JSON and a compact number/state/head SHA/base line,
with merge commit and time when merged. The JSON includes the check rollup;
viewing it does not judge CI or authorize a merge.

`--save` requires an explicit canonical `--task` in the selected workspace.
It also saves the JSON as `pr-<number>-<state>-<unique>.json` in the task's
[local evidence scratch](storage.md#categorized-task-scratch) without overwriting existing
files, and prints its path. Viewing never writes Kanban metadata or enrolls CI.

On creation, a usable task brief (the finalized checklist `## Goal` as plain prose,
with Markdown links reduced to their labels) goes above the body unless already there.
With an explicit canonical `--task`, the helper adds `Task: TNNNN — <slug>` as the
final paragraph of the inline, file or default body, even when there is no usable brief.
A matching authored reference is left alone. A conflicting reference is preserved with
a warning, not replaced or followed by a competing reference. Body files are not changed.
Without explicit `--task`, legacy body-based task lookup is unchanged and no reference
is added. Reusing or viewing a PR never edits it. Creation `--dry-run` previews the
brief and reference without GitHub calls or evidence writes. Relative task/body paths
remain relative to the invocation directory; `--task` accepts the task folder or its `kanban.json`.
After a reported PR, an In-progress Kanban task gets the advisory
[checklist progress reminder](../kanban-workflows.md#checklist-progress-reminders); it never changes the exit code.

Base registration and provider-confirmed merged-feature reconciliation share the
[compatible enrollment owner](../monitoring-workflows.md#equivalent-post-merge-enrollment).
Equivalent base registration accumulates required checks without replacing the
original ID, observations or control provenance. Sparse workflow identity requires
unambiguous binding; ambiguous or unavailable discovery cannot coalesce contracts.
The optional original-hash identity extension is not a passing coverage receipt;
older digest-only readers may conservatively refuse enriched requests. Existing
legacy duplicate IDs/history are retained, not migrated or dismissed.

Authoritative PR metadata is printed first. For a created or reused PR with a Kanban
task, the canonical PR upsert matches the existing repository allocation by exact
head branch, then GitHub repository name (including a qualified name), then a sole
row. Missing or ambiguous allocations refuse without inventing a row. The record
links to the absolute task path and defaults CI to `pending` only if no CI value is
saved. Exit **3** means the PR exists, Kanban recording was not confirmed, and this
invocation stopped before registration. Check the saved row before using the printed
`kanban-pr-record` correction. It changes metadata only: it neither registers
monitoring nor proves registration absent. A failed verification is not a rollback.
Remote-CI registration follows recording. Non-Kanban tasks retain warning-success.
For Kanban tasks, only the structured skip
`workflow identity unavailable and repository is not enrolled` for the intended
repository/task is warning-success, provided no existing enrollment/workflow
contract or explicit structured hosted-CI gate requires registration. This means
**PR operation succeeded; remote CI not enrolled/unavailable**, not CI passed.
Other skips, malformed/mixed results, missing persisted request evidence, or a
nonzero registrar exit remain hard failures. Registrar `register`/`register-pr-json`
exit 2 with `{ "outcome": "busy", "reason": "remote-ci-lock-held", "kanban":
"<canonical path>", "lock": "<operation/control lock name>" }` reports only actual
flock contention, without a traceback or success receipt. Do not remove the lock
or loop. A registrar failure and an unverified receipt are distinct. A durable
[monitoring association](../monitoring-workflows.md#enrollment-and-canonical-identity)
can survive a failed hosted-CI request. Verify both applicable records against the
task and PR, including the request's head SHA. Null `remoteCi` or an exit code
alone proves neither effect. Registration is not a CI pass and waives no gate.

After partial or uncertain publication, don't repeat creation. Once the PR is
identified, inspect with `task-pr --repo <worktree> --view-only --pr <n>`. Verify
repository, URL/number, open state, expected head branch and SHA, and base. Check
saved effects and resolve the cause first. For a unique, current open match, run
`task-pr --repo <worktree> --task <task> --head <branch> --base <base>` **without
`--title`**. This cannot create or edit a PR. It selects by repository/head/base,
not number, and can write both records. Verify the returned PR and saved effects.
Stop on changed or ambiguous identity or unresolved write uncertainty.
[Contributor validation](../development-testing.md#validation)
owns local publication evidence; managed work additionally follows [task's run
contract](../../src-tauri/harness-skills/.agents/skills/task/SKILL.md#unified-run-contract).

## Saved repository CI setup

Repository setup is saved in the selected epic `repos.json`, not rediscovered during
normal waits/merges. Refresh only on operator request. The catalog's `ciExpectations`
subtree contains one inert document; each repository/base occurs once. Its compact
schema v2 is distinct from the outer catalog schemaVersion 1:

```json
{
  "schemaVersion": 2,
  "repositories": [
    {
      "repository": "example/project",
      "base": "main",
      "hostedCi": true,
      "checks": [{ "context": "Required CI", "appId": 15368 }],
      "origin": "operator-declared"
    }
  ]
}
```

`hostedCi` is strictly boolean. Yes requires nonempty unique completion contexts and
producer bindings: positive `appId`, or positive `statusCreatorId` for legacy REST
statuses. Provider-discovered any-source requirements retain `appId: null`; operator
declarations must pin a producer. No optional-CI mode. Explicit no uses `hostedCi: false`
and `checks: []` with the actual operator decision, never inferred workflow
absence, an empty rollup or HTTP 403. Only v2 is accepted, with exactly the five fields
shown; v1 records are refused. Unknown/duplicate fields, malformed provenance or
conflicting/wrong targets refuse. Monitoring compares full records and cannot establish
a no-CI omission from a rejected v1 catalog or conflicting v2 records.

For explicit initial setup or an **operator-requested refresh**, run:

```bash
pivan-harness task-ci-wait --discover-setup --repository owner/name --base main
```

This separately reads classic protection/active inherited requirements and prints a
candidate labeled with schemaVersion 2, never persists or changes remote settings. Empty/unsupported/inaccessible
configuration returns its actual limitation and asks for operator facts; generic
403 never identifies account tier. Merge provider-discovered requirements without
weakening existing contexts/producer/inherited obligations. Use the normal owning
task/feature PR to review/save the catalog. No automatic enrollment or migration.

Normal wait/merge requires `--task <absolute-task>` or admitted `PIVAN_TASK_PATH`,
plus the CLI-selected workspace (`--workspace` when needed). Only the exact primary
workspace on main and its **committed clean catalog** are admitted. Feature worktree
catalogs, symlink escapes, dirty/untracked catalogs and arbitrary catalog/no-CI flags
are not trusted. Missing standalone context refuses with setup instructions, never
ancestor scanning. Content is rebound around observation and immediately before the
sole merge request; changed setup requires revalidation, not silent rebinding.

With CI=yes, actual checks/statuses/Actions are read fresh at every observation and
again independently at merge; a wait result is not a merge certificate. No recurring
branch/protection/rules configuration endpoints are called. With CI=no, live results
are still inspected for contradiction/known failure: unexpected hosted results
refuse and ask the setup owner to reconcile, never auto-switch mode. Readiness means
**hosted CI not expected**, not successful tests or certified local validation.
Actual provider review/protection/merge refusals, task controls, Stop/Pause, ownership,
local validation/smoke and failed guardrails remain binding. Saved setup may lag remote
changes; GitHub's ordinary merge gate remains authoritative. Before adopting a v2-only
runtime, migrate every affected workspace catalog using a runtime that reads both v1
and v2; never use unreviewed merge code for bootstrap. To downgrade to a v1-only runtime,
first use a dual-reader runtime and restore v1 catalogs. No automatic conversion occurs.

## Bounded foreground CI observation

```bash
pivan-harness task-ci-wait --task /workspace/epics/E0005-example/T0042-example \
  --repository owner/name --pr 42 \
  --head <full-lowercase-sha> --base main
```

Bounded observation uses the same saved-setup/fresh-results evaluator as checked
foreground merge, never rollup-green guessing or installed path classification.
Repository CI owns applicability and conditional N/A; absent/unknown/contradictory
[saved setup](#saved-repository-ci-setup) refuses with the repository setup owner.
Explicit CI=no readiness is hosted N/A, not a test pass. Defaults: `--max-seconds 300`
and `--interval-seconds 30`; explicit values must be finite in (0, 3600]. Observe
immediately and at the cadence, reserving up to 15 seconds for a final bounded
observation. Every provider request/pagination/identity read shares the monotonic
budget and has a 30-second maximum; so do the saved-setup Git reads, whose exhaustion
is a pending timeout, not a refusal. Incomplete deadline evidence cannot be green.
SIGINT/SIGTERM requests cancellation without interrupting subprocess startup or
reaping. Cancellation stops the owned provider process group, not unrelated
processes, and reaps the provider before reporting the result.

JSON stdout binds repository/PR/head/base and reports `outcome`, elapsed/budget,
observation count/final flag, applicable checks, pending/failures, job/run/attempt
identities/URLs and incomplete-observation diagnostics. Flushed stderr progress is
compact. Exit codes: `ready` 0, terminal failed/cancelled CI 1, `pending-timeout`
or `reobserve-eligible` 2 (call again with the same arguments), `changed-target` 3,
`unknown-scope` 4, provider/auth/network error or other budget exhaustion 5,
user cancellation 130. If the final read is incomplete only because its budget
ran out and the last complete observation was pending, the command returns
`pending-timeout`. The report retains that pending snapshot in `checks`, records
the timeout in `incompleteObservation`, and does not count the incomplete read as
a final observation. The budget limits provider observation; process cleanup and
reporting can add a small amount to the measured elapsed time.
A bound provider-required failure remains primary if later discovery fails.
Other workflow-job failures stay raw diagnostics; a pending repository verdict
cannot be replaced by the installed app's guess about upstream applicability.
Changed head/base never silently rebinds; revalidate the new delivery target.
A missing required check is pending; a check that exists but cannot be bound to
its latest run is unverified. For lookup refusals use the stage and comparison
facts in `checks.observationError` and [merge check identity](#merge-check-identity).

When a saved required GitHub Actions check is missing, a bounded, best-effort
lookup can flag a completed failed run on the same PR head that created no jobs
for its observed attempt. Progress still reports the missing check and points to
the run as a likely workflow file error: inspect it rather than retrying unchanged.
The run need not be the one that produces the missing check. The hint never
changes the verdict, ends the wait early or uses the `failure` block. A
`pending-timeout` report includes `missingCheckWorkflowHint` only when its pending
snapshot has a hint: `runId` (integer), `workflowPath`, `conclusion` and `message`
(strings). Unavailable diagnostic reads do not invalidate the observation or
extend its deadline. A newer complete observation replaces the previous hint.

Only `failed` includes a `failure` block. `jobs` contains up to eight completed
failed jobs from the bound observation (required checks first), with ID, name,
URL, conclusion, run and attempt when known, and up to five check-run annotations
per job (path, starting line, level and message; text is clipped). Truncation and
annotation refusals are reported separately from empty annotations. `logs` reports
one entry per represented Actions attempt: a private failed-step log path in the
selected task's [evidence scratch](../task-scratch.md#explicit-recovery-and-disposable-categories)
or an `unavailable` reason, such as an active run, no task evidence directory, a
provider refusal or the 1 MiB per-log limit. It does not wait for an active run to
finish or disable GitHub CLI escape-sequence protection. These optional reads use
the remaining budget and stop on cancellation without changing the failed outcome
or exit code. This evidence does not grant rerun or merge authority.

When complete Actions identity is verified and only pending/success result snapshots
straddle a transition, the foreground wait may reobserve within the same deadline.
Once per invocation, an unambiguous pending-to-success transition can bring forward
one full verification without the cadence pause, if time remains before the reserved
final observation. Other eligible transitions use the normal cadence. The original
bounded result differences remain in `resultTransitionHistory` (with
`transitionHistoryTruncated` when capped). A changed run, attempt, source or target,
known required failure, unverified identity or other unknown is not retried away. If the final observation still shows only an eligible
result transition with verified, unchanged identity, it returns `reobserve-eligible`,
not success or a pending timeout. Other unknowns remain `unknown-scope`. Only a
fresh internally consistent observation can become ready; checked merge independently
reads fresh provider evidence.

A progressing timeout permits another useful bounded invocation with no task-wide
attempt cap, compulsory operator action, session end or background fallback.
Diagnose failures, stalls, repeated `reobserve-eligible` results and repeated
infrastructure/auth/unknown-scope refusals instead of looping blindly. Waiting never
merges, mutates task lifecycle, registers delegation or reruns workflows. Retain
foreground ownership through checked merge, provider confirmation and normal completion;
post-merge main CI remains registered asynchronous monitoring, not this command's default target.

## Foreground PR merge and primary sync

```bash
pivan-harness task-pr-merge --repo /path/to/source-worktree --pr 42 \
  --head <full-expected-head-sha> --base main --squash
# Intentional opt-out, with no deferred/background sync:
pivan-harness task-pr-merge --repo /path/to/source-worktree --pr 42 \
  --head <full-expected-head-sha> --squash --skip-main-sync
```

This additive **foreground** command does not grant merge authority. Apply current
caller/task/repository gates first. Unattended merging is retired. This command does not change historical
controls, scheduler state, task lifecycle or CI enrollment. [Installed-helper
compatibility](runtime.md#installed-helper-compatibility) applies.

`--repo` requires an exact source checkout root, `--pr` an exact positive number or
same-repository GitHub URL, and `--head` the full lowercase expected SHA. `--base`
defaults to `main`; a different base is checked explicitly and never mapped into
main. Exactly one of `--squash`, `--merge`, or `--rebase` is required. Origin must
identify a single github.com repository; inherited Git/gh routing is cleared.
Draft, closed-unmerged, conflict, adverse/required review, unknown metadata and
failed required-check states refuse mutation. Foreground merge and bounded observation share `required_hosted_checks.py` and `repo_ci_expectations.py`: load validated reviewed [saved setup](#saved-repository-ci-setup), then observe actual current results without recurring configuration discovery. Repository CI owns job applicability and conditional N/A; installed Pivan does not inventory/hash workflow contents, classify the feature delta or decode repository topology. Missing/contradictory setup refuses; explicit CI=no is truthful hosted N/A, never a test pass. Unauthorized, malformed, truncated, unavailable or unsupported evidence refuses actionably. Required results must actually succeed; pending/skipped/neutral/cancelled are not success. `merge.hostedChecks` retains state/reason, provider source facts, exact target, job/run/attempt diagnostics, pending/failures and incomplete-observation errors; known bound failures remain primary. Ordinary GitHub protection still applies. No admin, auto, deletion or passthrough flags
are accepted. Identity/gates are freshly checked immediately before the sole
head-bound merge request, and the exact PR is queried afterwards without polling.
GitHub's head match protects the mutation; the base is freshly checked, not an
atomic lock against an unrelated concurrent retarget.

See [merged-result check](#merged-result-check), [required check identity](#merge-check-identity) and [primary sync and outcomes](#primary-sync-and-merge-outcomes).

## Merged-result check

Two PRs can each pass CI and still break `main` together, for example through a size limit they both add to. So after the hosted gate and before the final PR re-read, `task-pr-merge` checks the merged result whenever the base tip is not an ancestor of the PR head. It applies to all three merge methods; an already merged PR is skipped.

A repository opts in with a committed executable, `.pivan/merge-checks`. The command merges base and head in a temporary shared clone, leaving refs, index, working files and worktree lists of the source and primary checkouts unchanged, and runs the merged tree's entry from its root:

- No arguments. `PIVAN_MERGE_SOURCE` names the `--repo` checkout, for reading installed dependencies.
- `origin/<base>` is the base tip and `HEAD` a merge commit of base and head.
- Exit 0: every check ran and passed. Exit 3: nothing failed but something could not run; print one line per such check with its reason on stdout. Any other status is a finding, except 126, 127 or death by signal, which count as could not run.
- The entry gets 60 seconds; its whole process group is then stopped.
- It runs branch code on this machine, like a pre-push hook.

The base tip comes from the GitHub API. A commit is fetched, without updating any ref, only when it is not local, with a 30-second limit. When neither the head nor the base tip has the entry, nothing is fetched; GitHub is asked for the file of a commit that is not local.

`merge.resultCheck` reports `status`, `base` (the base tip), `notRun`, `seconds` and bounded `output`:

| `status` | Meaning | Merge |
| --- | --- | --- |
| `not-needed` | The head already contains the base | Continues |
| `not-configured` | No entry in the merged tree | Continues |
| `passed` | All checks passed | Continues |
| `incomplete` | A check, a GitHub query, a fetch or the merged tree could not run | Continues with a `WARNING:` on stderr |
| `failed`, `conflict` | A finding, or base and head conflict | Refused: exit 1, `not-merged`, no merge request |

After a refusal, sync with the base ([`task-base-sync`](#pre-pr-task-base-sync)), fix, push, wait for CI and merge the new head. While `main` itself is red, other moved PRs are refused until it is repaired; the repair passes because its merged result is clean.

Remaining gaps: the base can still move between this check and the merge request (no lock is taken), and merges made outside `task-pr-merge` are not checked. A process killed with `SIGKILL` can leave a `pivan-merge-check-*` directory in the system temporary folder. [Installed-helper compatibility](runtime.md#installed-helper-compatibility) applies: the step needs a release that contains it.

## Merge check identity

All repositories, including `codexa-bh/ai-garmin-trainer`, use the same configured
provider contract, without repository-name decoders or automatic settings changes.
REST PR/source repository/head/base and saved catalog content are rebound around fresh
check discovery. Check runs bind actual app, suite, details and current result;
GitHub Actions additionally bind consistent workflow ID/path, exact same-repository
source head/branch, supported push/PR event, latest run and complete current-attempt
job identity. No prior-attempt pass transfers. Fork/synthetic-head ambiguity,
unsupported ruleset workflows and inconsistent sources refuse with limitations.
Legacy status contexts use the latest authenticated exact-head REST
status/creator, with an explicit saved creator pin when operator-declared; a status/check collision is ambiguous, not best-green selection.
Other required-check producers bind exact check/suite/app identity. Requirements
without app pinning intentionally retain the provider's any-source contract;
ambiguous or changing sources still refuse.

Use the reported lookup stage to reconcile evidence. A failed provider read is
not a complete empty list; zero rows do not prove a run is absent or delayed.
Compare the observed workflow and event, exact head and branch, list counts,
check/suite IDs and run/attempt where known. Competing check sources can refuse
before the event is known. An identity difference is not necessarily a newer
run. Incomplete pages, conflicting scope and unverified freshness still refuse;
never choose a passing result from competing or prior attempts.

CI-definition review remains essential: provider status requirements identify
contexts/apps, not semantic workflow contents. Pivan checks consistent actual
workflow identity rather than enforcing filenames or bytes. Optional workflow/job
failures remain diagnostics, not a second applicability engine; the repository's
required completion verdict decides its upstream obligations. Independent historical
alarm/coverage policy stays separate. [Installed-helper compatibility](runtime.md#installed-helper-compatibility)
applies to older evaluators; this contract grants no other-repository onboarding.

## Primary sync and merge outcomes

After a provider-confirmed merge, the default sync identifies the original primary
checkout through shared Git worktree metadata, verifies its origin/base and clean
staged/unstaged/untracked state, and refuses in-progress operations or locks. It
fetches only the explicit base without force-updating tracking refs, pins the fetch
receipt and verifies it contains the provider merge commit. An equal primary is a
no-op; an ancestor is fast-forwarded. Ahead/diverged, detached/off-base, missing,
dirty or unsafe primaries are preserved. No branch switching, stash/reset/rebase,
push, workspace sync or worktree/branch cleanup occurs. The task feature checkout
may be dirty and is never updated. A cooperative sync lock and repeated local-state
checks reduce races; arbitrary Git/editor processes need not honor that lock.

`--skip-main-sync` suppresses primary resolution, sync fetch and update even if the
primary is dirty/unavailable; it does not waive remote checks. Already-merged PRs
skip the remote mutation and can reconcile safe sync for the same head/base.

With `--task` (or `PIVAN_TASK_PATH`), a confirmed merge records `MERGED` in the same
allocation as [`task-pr`](#task-pr-selection-and-remote-ci-outcomes), creating the
PR record if needed. The CI field records `success` for successful required checks
on the exact head or `not expected (hostedCi false)` for saved CI=no. On already-merged
reconciliation without fresh check evidence, CI is preserved or left unrecorded.
Unconfirmed merges do not write PR metadata.

Output is one JSON object with `repository`, `pr`, `url`, independent `merge`
(`status`, provider `state`, `commit`, optional `reason`/`requestError`, and gate evidence) and `sync`
(`status`, `reason`, `primary`, `base`, `before`, `after`, `fetched`, optional
`paths` and `recovery`). Unknown fields/revisions are null or omitted, never fabricated.

A refusal at a merge gate includes `merge.mergeGate` with `mergeStateStatus`
(the observed GitHub state, or null if missing or unrecognized), the refusing
`check` (`initial`, `recheck`, or `final`), the bound `pr`, `base`, and `head`,
and `observedAt` (when the provider read completed, in UTC RFC 3339).
This is the observation at the refused check, not a diagnosis of why GitHub
reported the state. `merge.reason` still carries the refusal message.

- Exit **0**: confirmed `merged`/`already-merged` plus `updated`, `already-current`
  or intentional `skipped-by-option` sync.
- Exit **1**: refused/unconfirmed `not-merged` or `unknown` merge; sync
  `not-attempted`. Parser errors exit **2** before any provider effect.
- Exit **2** after a valid invocation: confirmed remote merge but
  `awaiting-operational-sync`, `blocked` or `failed` sync. The remote success
  remains real; it was not rolled back.
- Exit **3**: confirmed merge but Kanban PR recording failed. The JSON retains the
  separate `merge` and `sync` outcomes, even if sync also failed. Follow the
  `kanban-pr-record` recovery command on stderr; do not retry the merge mutation.

`awaiting-operational-sync` means a check before the local update found only
classified task-state changes. `sync.paths` lists the repository-relative dirty
paths. This result is immediate and does not change `HEAD`, the index or the
working files. Let [automatic workspace Git sync](../watcher-native-sync.md#native-git-sync)
persist the changes if it can; otherwise
persist or resolve them through the normal workflow. Untracked files (including
locks), mixed or other changes still refuse, and dirt detected after an update
attempt is not reported as a wait.

For partial sync, preserve local work and reinvoke for the same provider-confirmed
already-merged PR once the reported primary issue is resolved. For an unknown
remote outcome, inspect that exact PR first; never blindly replay the mutation.
This command performs at most one merge request and no scheduled follow-up.

## PR change-size breakdown

Every confirmed merge gets an informational, AI-free breakdown of what it changed;
it gates nothing. The Kanban schema describes the measured output. The CLI and
native reader keep unavailable or unrecognized size data without rejecting the
record. Details omits an unusable breakdown, not the surrounding PR and CI evidence.

`pr_change_size.py` measures the base and merge commits with
plain Git (`-M -w -U0`, an isolated Git directory, no user or repository diff
config, and an empty attribute source), so a commit pair measured with the same
rules yields the same numbers. Whitespace-only edits count nothing, renames are listed once instead
of as delete plus add, binaries and submodules count as files only, and non-whitespace
characters sit beside lines. Rows are categories (production, tests, supporting,
docs, release notes, shipped skills/prompts/scaffold, lockfiles/generated), each
split by language; lockfiles/generated stay visible but are left out of the headline
total. Default rules `default-2` count Rust `test_support.rs` and `test_support/`
as tests in new PR and release measurements. Existing PR records and comments are
not reclassified. A diff over 20 000 files or 64 MiB is marked `truncated`, never silently cut.

The PR comment and app show character deltas like `+7.5k / −1.1k`. Counts below
1,000 are integers; larger counts use thousands to one decimal. Saved counts stay
exact. Task Details and [Done handoffs](../kanban-workflows.md#plain-language-stop-explanations)
show expandable language rows in the chart.

A repository may override the built-in rules with `.pivan/change-size.json` in the
**merged commit**: `schemaVersion: 1`, ordered `rules` (`glob`, `category`, optional
`language`), `exclude` globs and an optional repo-relative `script` (`.py` or `.sh`).
The script receives the base and head SHAs, runs in a checkout of the merge tree with
a minimal environment, a 20 s limit, a 1 MiB output cap and (on macOS) no network, and
prints `{"schemaVersion": 1, "files": [{"path", "category", "language"}]}` for the
paths it reclassifies. An invalid rules file or a failing, slow, oversized or
malformed script falls back to the defaults and the result records
`fallback: {used: true, reason}`.

`task-pr-merge` (recording outcome in its JSON `changeSize` field), the remote-CI
observation (one provider lookup per poll, which also covers GitHub auto-merge)
and the `task-finalize` backstop each call `pr_change_size_record.py`. It stores
the result as the optional `changeSize`
field of the PR entry in `kanban.json` once per base/merge pair, then creates or updates
the single PR comment carrying `<!-- pivan-change-size:v1 -->`; the PR description is
never edited. The base is the merge commit's first parent, or `merge~N` for a rebase
merge that replayed N commits. A missing local checkout, an unfetchable commit or a
comment failure becomes a warning and leaves the record or comment for the next event;
it never changes the merge, finalize or monitoring result.

## PR CI time

Confirmed task PR merges record GitHub Actions timing independently of change
size. The checked merge reports the recording outcome as `ciTime` in its JSON;
remote CI can also discover provider-confirmed merges, with `task-finalize` as a
backstop. The recorder needs GitHub access, not a local source checkout. It writes
only timing metadata, not a PR comment or a CI verdict.

The measurement includes completed attempts for runs created on the PR's head
branch and repository through merge, including replaced commits, push-triggered
runs and reruns. If an earlier PR reused that branch, only runs created after its
close count. Skipped and merge-queue runs are excluded, as are post-merge runs on
`main`. Each rerun is a separate row; jobs carried over from an earlier attempt do
not count again.

Details shows CI minutes used (the sum of job time, not billed minutes) and the
slowest success or failure response. The response runs from run creation, or
attempt start for a rerun, to the last executed job's completion. Cancelled runs
can use machine time but do not give a result. Expand CI time to see each attempt
and its runner breakdown.

The optional Kanban `ciTime` field is written once per merge commit. If a data
request fails or a run is incomplete, the writer warns and stores nothing rather
than inventing a total; a later merge observation can retry. No runs is a complete
empty record. Missing or empty records show no timing line. There is no sweep of
closed tasks or reread of timings already saved.

## Exact delayed merge handoff

There is no unattended merge CLI command. See
[merge compatibility](../monitoring-workflows.md#exact-revocable-unattended-merge)
for historical records, supported reconciliation and checked foreground delivery.
