# Task execution details — read the applicable section

[Task entry](SKILL.md) owns the frequent workflow, unified run contract and delivery-before-completion policy. Read the section here when the entry routes your action to it; do not load unrelated procedures. These details preserve the entry's controls and grant no additional authority.

## Task command choice

Use the supplied catalog. On demand: `pivan-harness --help` or
`pivan-harness <command> --help`. Never guess commands, install or patch the runtime.
Unexpected behavior: `pivan-harness doctor --json` reports readiness.

Use `kanban-transition` for saved stage/state, following [stage semantics](kanban-stages.md).
Bookkeeping updates next action/evidence without moving a card. Check each result before dependent steps. After
a refusal, stop those steps, preserve partial effects and reconcile before retrying;
never retry blindly or report success after a refused prerequisite.

For Git index-lock failures, run `pivan-harness git-index-lock inspect --checkout <exact checkout root>`.
Only with `eligible: true`, immediately run `recover` with its confirmation and
`--confirm-remove-lock`, then retry the Git command once. Otherwise stop and report,
including refused or partial recovery. Never delete a lock manually or kill processes.

## Task selection and activation

Use a known task path directly; read `INDEX.md` only for listing, creation or an
ambiguous selector. A bare number becomes `TNNNN`; `E000N/TNNNN` resolves the epic
through `epic`. Readiness checks the target, not packet completeness, and is never
Start consent. Stop/Pause, worker ownership and successor consent remain separate.

1. Before switching from an active task, sweep it and release its lock under
   [lock management](#lock-management). Same-owner locks do not identify the active task.
2. Acquire or refresh the target with `pivan-harness lock <task>/.lock`, even if
   the lock looks like yours.
3. Read current task files and controls: plan holds intent/scope/acceptance,
   checklist current work, trace history, `tech-spec.md` the applicable technical contract,
   and friction qualified process findings. With a spec, checklist + spec are the
   execution packet; without one use checklist, plan and trace. On resume read the
   latest trace and every `Decision:` bullet (`rg -n '^- Decision:' <task>/trace.md`);
   each binds until a later one supersedes it. Open plan/wider docs for referenced
   rationale or a decision.
4. Read the epic's `repos.json` in full when present. Retained task inputs and
   outputs go in primary-workspace `artifacts/<epic>/<task>/`, not legacy `content/`.
   Guided Create screenshots instead follow the temporary-evidence rule in
   [task creation](task-create.md#create-a-new-task).
5. Summarize state briefly, then do the next unfinished item unless a real gate
   blocks it. Missing optional packet material may itself be the work.

## Explicit workspace maintenance

Genuine operator approval may authorize an exact-path workspace maintenance edit or supplied-package installation **and its publication** in the selected primary workspace without a new task, worktree or PR. Examples include an epic reference edit, a tracked `.gitkeep` removal or an existing custom skill installed unchanged, scripts included. Approval to edit or install alone is not publication approval. Judge suitability from the actual conversation and exact diff, not extensions, keywords, flags or a semantic tool classifier. Developing or changing source, scripts, configuration or workflows, policy/safety/visibility decisions and risky mutations retain ordinary task/PR/gates; this is not permission to label development as maintenance.

Before publication or recovery, read the [workspace-publish command contract](https://github.com/eye1/pivan/blob/main/docs/cli/managed-git.md#explicit-workspace-maintenance-publication)
and `pivan-harness workspace-publish --help`. That contract owns exact-file selection,
Git admission, result states and original-commit observation/resume. Review and
report the exact files and diff, then use only the managed command. Preserve partial
effects and reconcile them under that contract; a refusal grants no fallback.

This exception is managed operational persistence, not source delivery or a bypass
of protections, failed guardrails, credentials, controls or target/writer/resource
gates. It requires no task, worker or lock identity; do not create a ticket solely
to invoke it. Older runtimes need separately authorized compatible adoption, never
installed patching or a direct-main fallback. Preserve legacy copies/history and
retired task-content/artifact behavior.

## Ticket boundary for operational actions

A task is for development and risky delivery, not for operating the workspace. When the operator asks for it and it stays bounded, do it without a task:

- **Workspace administration**, including installing an existing custom skill or package as supplied, with its scripts and dependency metadata. A Git-tracked workspace or a script inside the package is not a task trigger.
- **App operations** from existing sources and runbooks: open, rebuild or restart, without editing maintained source. Ignored build output is not a tracked change.
- **Inspection, debugging and bounded RCA** that leave maintained source unchanged. A fix you find is development: stop there and use its owning task, or ask about one. Alternatively, eligible sessions can prepare a patch, a settled plan, or both for a task after the operator confirms the [prepared handoff](task-create.md#prepared-change-bookkeeping-delivery).
- Read-only inspection, rerunning validation and unchanged authorized mirroring.

Use a task before developing or changing maintained implementation (including authoring or modifying those scripts), a release or tag, a manual deploy or production change, a substantive policy/safety/visibility/approval decision or bypass request, or a separately scoped durable deliverable. Bookkeeping inside an existing task needs no second task. Harness improvements are never implemented inline; follow [Where improvements belong](task-create.md#where-improvements-belong) for their intake.

An epic assistant records such task-free operations and operator decisions in the epic trace (`epic` skill → Epic trace).

Task-free is not consent-free. A request authorizes that bounded action only: installing supplied scripts does not authorize running them, and a restart does not authorize unrelated installation, release or process termination. Publishing to `main` needs its own approval ([explicit workspace maintenance](#explicit-workspace-maintenance)).

## Material scope changes require operator approval

At consequential choices, and as discoveries accumulate, compare the **whole outcome** with the plan, checklist and spec. Changes to goal or acceptance, user workflow or burden, responsibility or architecture, background behavior, safety or permissions, or a large review/reversal effort can be material, even when each step looked reasonable.

1. Before implementing affected material expansion, stop and present: the baseline and the delta, why it is needed, its practical effect and risk, and the options (minimal in-scope, expansion, deferral), plus the exact approval needed. Use the operator-input transport and Kanban `needs-operator` when applicable; separable in-scope work may continue.
2. Wait for genuine operator approval of that specific delta. Silence, denial, ambiguous consent, a self-written spec, A3/no HITL, Start/Resume or approval of the original goal do not authorize expansion.
3. Narrow permission covers only that named work. Record its source and scope in plan/spec/trace. Changed proposals need renewed approval.

Small localized task-needed adaptations, validation and clearly necessary repairs remain autonomous; unplanned files or ordinary test failures are not material by themselves. Current Stop/Pause, ownership and independent safety/human gates still bind.

## Saved CI and foreground wait

Use the reviewed, committed primary/main epic `repos.json`, never a feature-branch
copy. It records hosted CI (`yes`/`no`) per repository and base, with required checks
and their trusted producer for `yes`. Missing, unknown or contradictory setup is a
gate for its owner. Refresh only on operator request under the
[saved CI setup contract](https://github.com/eye1/pivan/blob/main/docs/cli/source.md#saved-repository-ci-setup).

Own the wait in the foreground using [gh-git's wait procedure](../gh-git/SKILL.md#waiting-for-ci).
If a wait times out while checks are progressing, run it again: no approval or
session end is needed. Diagnose failures, stalls and auth or provider errors instead of looping.

## Checked PR merge

Under A3, merge a clean, non-draft PR with `pivan-harness task-pr-merge` only if
[action-specific stops](#action-specific-stops) (including Review/PR or deploy HITL)
and task/repo policy permit. Every required check must succeed for the **exact current
head**: pending, skipped or neutral is not success. `CI=no` means no hosted CI is
expected, not that tests passed. A changed head or base needs fresh results; the
base merely moving ahead does not. Real provider, review and protection refusals bind.

Repository-configured push-triggered CI/CD may run after merge; that is not a manual
deployment. Post-merge main CI is monitored asynchronously, not a close wait. An
ordinary merge needs no install proof.

## Action-specific stops

Stop only the affected action for selected HITL gates; explicit no-deploy policy;
out-of-scope manual deploys, reruns or releases, production changes or fleet
rollout/reprovision; known failed required checks or guardrails; unregistered hosted
failures or pending evidence; protected-branch bypass or direct-push requests;
conflicts; unsafe branch state; missing credentials or network; operator scope or
safety decisions; or unclear scope.

A failed test, open PR or past worker failure does not block authorized analysis,
repair or Resume. Never clear metadata or claim success to bypass a stop. Say which
action is blocked, why, what is still safe and how to resolve it. On Resume, re-read
current controls; operator changes apply from then on without rewriting earlier facts.

## Diagnosis and bounded necessary repair

A failing local check or smoke blocks delivery, not authorized diagnosis or repair.

- Reproduce a reported failure from the operator's data, logs, steps or account, using the same path the app uses and following [fixture limits](../smoke-testing/SKILL.md#isolate-fixtures-and-bind-artifact-identity). Confirm that exact case passes after the fix. If you cannot run it, say why and leave it unfinished unless the operator accepts it under the [completion policy](SKILL.md#delivery-before-agent-completion).
- If a bug returns after a fix, stop patching symptoms, not the work. Within existing authority, fix the root cause without waiting for approval, add a regression test that reproduces the reported case, and report what the earlier fix missed.
- Before asking the operator, keep the failing command or scenario, the tested head, the original logs and any inspected screenshot evidence. Isolate the surface, form a bounded hypothesis and use the repository's focused diagnostics. An unknown root cause is not ambiguous intent.
- You may make small, localized, reviewable corrections directly needed to implement or reliably validate the approved behavior, including pre-existing adjacent bugs and deterministic test or fixture flakiness, when the intended behavior is clear. Outside the initial file list alone is not an approval gate. This grants no unrelated cleanup or [material expansion](#material-scope-changes-require-operator-approval). Record diagnosis, necessity, impact, regression coverage and revalidation; remove temporary logging.
- Retry unchanged content once only for an evidenced transient timing or infrastructure cause, and record it. Repair deterministic failures. Keep going while you have useful new evidence and a safe next step; escalate when you don't.
- Never skip, quarantine or weaken tests, change expectations just to pass, suppress failures, work around credentials, use unsafe branches or bypass guardrails. Ask before ambiguous behavior, public API redesign or material growth.
- Before publishing, run new and changed tests, affected and adjacent regressions, selected guards and current smoke, review the whole branch against the base, and record why that is sufficient. A failed broad run stays failed in the record; a diagnosed environmental failure can coexist with later sufficient targeted evidence, but never with a claimed full pass.
- Saved stronger obligations (full profile, local-only, platform, artifact, smoke) bind until their owner or the operator records a scoped update before the affected action: old and new scope, reason, authority and the earlier failure. Linux cannot prove macOS behavior.

## Repo-changing execution

Load `gh-git` before the first git or PR step.

- Source and other non-exempt repository changes use the repo's feature-branch workflow and open or update PRs by default; local-only prep must be explicit. Branch from a freshly fetched remote base. Dirty state or unexplained branch drift is a stop before implementation.
- Set up the worktree with `pivan-harness task-source-setup <task-path>` (add `--repo <name>` when the epic has several repos). After a partial setup or refusal, inspect the returned paths and saved facts before repeating; never delete or repoint aliases to force success.
- In Kanban runs, record the repository before the first source edit (`kanban-transition --repo <name> --base-branch <base> --feature-branch <branch>`). Repository records use only `name`, `baseBranch`, `featureBranch`, `deployTarget`, `pullRequests`; each PR uses only `number`, `url`, `state`, `ci`, `taskLink`. Worktree paths, SHAs, check details and logs go in trace or the PR, never in `kanban.json`.
- `task-pr --task` records created or reused PRs; `task-pr-merge --task` records confirmed merges and checked CI. After checking the provider result, use `pivan-harness kanban-pr-record <task> --pr-url <url>` (optional `--pr-state`/`--pr-ci`) to record or correct a PR's metadata, including after a refused write; it never changes task execution state. Normal publication, CI and merge belong in Delivery; keep raw PR JSON in task scratch.
- Afterwards report repos changed, branches, targets, PRs and validation.

## Bounded implementation deviation

You may deviate from the files, functions or local design a packet proposes when the repository shows a safer, simpler or more correct way that stays within goal, scope, acceptance and gates. Record minor adaptations in the next update; for a material technical-contract change, update `tech-spec.md` (the plan when the task has no spec) before finishing the phase. Documenting a delta is not operator approval for it: changes to scope, acceptance, unapproved public behavior, policy/safety boundaries or deploy authority follow [material-scope approval](#material-scope-changes-require-operator-approval).

## Shared smoke and resource placement

- Use the repository's established smoke recipe. Before establishing or materially changing smoke coverage, tooling or strategy (or when no recipe exists), read `smoke-testing/SKILL.md`.
- Put task artifacts in task scratch via `pivan-harness task-scratch path <task> --category evidence|disposable --create`: compact logs, inspected captures and necessary reproduction inputs go in `evidence/`. Put rebuildable toolchain homes (`CARGO_HOME`, Python venvs, package caches), staged app or binary copies and temporary runtime bulk in `disposable/`. Never infer a category from a name.
- Never share mutable build output between worktrees. Before reusing a build, verify it matches the current source, config, dependencies and toolchain; otherwise rebuild. Before closing, keep only the failed or unknown reproduction data that cannot be rebuilt.
- Retention periods, cleanup and recovery are owned by [task scratch docs](https://github.com/eye1/pivan/blob/main/docs/task-scratch.md#automatic-terminal-task-retention); you never clean scratch yourself.

## Worktree topology

Keep the primary workspace checkout on `main` for task-state sync and the narrow [explicit maintenance exception](#explicit-workspace-maintenance), and never create or switch feature branches there, including for `pivan-workspace` itself. Use the paths from [source setup](#repo-changing-execution); for `pivan-workspace`, add `--repo pivan-workspace --repo-path <absolute-primary>`. `--allow-dirty-primary` only accepts classified task-state changes; unexplained dirt stops. If the primary is off `main`, stop before implementation.

## Pre-PR feature-branch sync

Run `pivan-harness task-base-sync <task>` (add `--branch <name>` for another allocation).

[Resolve conflicts](../resolve-conflicts/SKILL.md) before publishing.

For `pivan-workspace`, run `pivan-harness validate-harness` (`--scope <epic-or-task-dir>` narrows audits).

## Manual commit boundary

For source delivery, stage only reviewed deliverables; the managed [explicit maintenance command](#explicit-workspace-maintenance) owns its separate exact-path interval. Never commit operational task state (`trace.md`, `checklist.md`, `.lock`, `kanban.json`, generated `INDEX.md`/`README.md`/`epic.md` progress) to a feature branch; the operational sync on `main` owns those.

## Lock management

Refresh with `pivan-harness lock <task>/.lock` on activation. Same-owner locks may be parallel or stale and never prove which task is active. Sweep before releasing; finalization syncs before removing the lock. Force-releasing someone else's lock needs real operator authority; see [release lock](task-lifecycle.md#release-a-task-lock).

## Checklist shape

The format is in [checklist-schema.md](checklist-schema.md). Direct edits are fine. Tick the item or items you just finished with `checklist check`:

```bash
pivan-harness checklist list <file>
pivan-harness checklist check <file> <phase>/<item> ...
```

Use the phase and 1-based checkbox position from a fresh `list` (e.g. `2/3`).
Checking a parent never completes its children. Verify every edit per [task state](task-state.md#2-sync-checklistmd-to-reality).

## Compatibility

Older installed apps and runtimes may still behave differently (for example enforcing retired certificates or legacy merge controls, or lacking newer flags). Report such refusals as limitations; never patch installed files, bypass them, rewrite historical records or claim success. Source changes are not installed until a separately authorized install.
