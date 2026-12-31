# Task execution details — read the applicable section

Read only the section the [task entry](SKILL.md) routes you to. Its run and completion rules still apply; this helper grants no authority.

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
   latest trace and every `Decision:` and `Correction:` bullet (`rg -n '^- (Decision|Correction):' <task>/trace.md`);
   each binds until a later one supersedes it. Open plan/wider docs for referenced
   rationale or a decision.
4. Read the epic's `repos.json` in full when present. Retained task inputs and
   outputs go in primary-workspace `artifacts/<epic>/<task>/`, not legacy `content/`.
   Guided Create screenshots instead follow the temporary-evidence rule in
   [task creation](task-create.md#create-a-new-task).
5. Summarize state briefly, then do the next unfinished item unless a real gate
   blocks it. Missing optional packet material may itself be the work.

## Explicit workspace maintenance

Apply the selected workspace's `AGENTS.md` ticket and Git boundaries. Judge eligibility from the conversation and exact diff, not file extensions, keywords, flags or a classifier. Examples: a reference edit, removal of a tracked `.gitkeep`, or installation of an unchanged skill with its scripts. Edit or install approval does not grant publication.

Before publishing or recovering, read the [workspace-publish contract](https://github.com/eye1/pivan/blob/main/docs/cli/managed-git.md#explicit-workspace-maintenance-publication) and `pivan-harness workspace-publish --help`. Review and report the exact files and diff. Use only the managed command, without a ticket just to invoke it. Reconcile partial effects under that contract; a refusal grants no fallback. Protections, credentials, guardrails and target, writer and resource controls still apply. Preserve legacy copies and history.

## Ticket boundary for operational actions

Use the selected workspace's `AGENTS.md` ticket boundary. Ignored build output, rerunning validation and mirroring unchanged material with approval do not in themselves need a task. For a repair discovered during diagnosis, stop at that boundary and use or ask for its owning task, or, in eligible sessions, offer a [prepared handoff](task-create.md#prepared-change-bookkeeping-delivery) for operator confirmation. Route harness improvements through [intake](task-create.md#where-improvements-belong), not inline. A task does not authorize bypassing a gate.

A task-free request authorizes only the bounded action: installing supplied scripts does not authorize running them, and a restart does not authorize unrelated installation, release or process termination. Publishing to `main` needs [separate approval](#explicit-workspace-maintenance). See [Decision log](../epic/assistant.md#decision-log) for what epic assistants log.

## Material scope changes require operator approval

At consequential choices, and as discoveries accumulate, compare the **whole outcome** with the plan, checklist and spec. Changes to goal or acceptance, user workflow or burden, responsibility or architecture, background behavior, safety or permissions, or costly assessment or reversal can be material, even when each step looked reasonable.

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
[action-specific stops](#action-specific-stops) (including `reviewPr` or deploy HITL)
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
- You may make small, localized, inspectable corrections needed to implement or reliably validate the approved behavior, including pre-existing adjacent bugs and deterministic test or fixture flakiness, when the intended behavior is clear. Outside the initial file list alone is not an approval gate. This grants no unrelated cleanup or [material expansion](#material-scope-changes-require-operator-approval). Record diagnosis, necessity, impact, regression coverage and revalidation; remove temporary logging.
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

You may deviate from proposed files, functions or local design when the repo shows a safer, simpler or more correct way within goal, scope, acceptance and gates; sweeps and migrations follow [exhaustive area-scoped execution](SKILL.md#exhaustive-area-scoped-execution). Record minor adaptations in trace; update `tech-spec.md` (`plan.md` if exempt) before phase end for material contract changes. Documenting a delta is not approval: scope, acceptance, unapproved public behavior, policy/safety or deploy changes follow [material-scope approval](#material-scope-changes-require-operator-approval).

## Shared smoke and resource placement

- Use the repository's established smoke recipe. Before establishing or materially changing smoke coverage, tooling or strategy (or when no recipe exists), read `smoke-testing/SKILL.md`.
- Put task artifacts in task scratch via `pivan-harness task-scratch path <task> --category evidence|disposable --create`: compact logs, inspected captures and necessary reproduction inputs go in `evidence/`. Put rebuildable toolchain homes (`CARGO_HOME`, Python venvs, package caches), staged app or binary copies and temporary runtime bulk in `disposable/`. Never infer a category from a name.
- Never share mutable build output between worktrees. Before reusing a build, verify it matches the current source, config, dependencies and toolchain; otherwise rebuild. Before closing, keep only the failed or unknown reproduction data that cannot be rebuilt.
- Retention periods, cleanup and recovery are owned by [task scratch docs](https://github.com/eye1/pivan/blob/main/docs/task-scratch.md#automatic-terminal-task-retention); you never clean scratch yourself.

## Worktree topology

Follow the selected workspace's `AGENTS.md` Git rules: primary on `main`, feature work in the [allocated worktree](#repo-changing-execution). Stop before implementation if the primary is off `main` or has unexplained changes.

## Pre-PR feature-branch sync

Run `pivan-harness task-base-sync <task>` (`--branch <name>` for another allocation).
[Resolve conflicts](../resolve-conflicts/SKILL.md) before publishing.

In `pivan-workspace`, sync base updates in place. Run `pivan-harness validate-harness`
(`--scope <epic-or-task-dir>` narrows audits).

## Manual commit boundary

Stage only reviewed deliverables. [Explicit maintenance](#explicit-workspace-maintenance) owns its exact paths. Operational sync on `main` owns task state and generated progress. Never commit these on a feature branch or push feature commits that introduce them, even if later reverted.

## Lock management

Refresh with `pivan-harness lock <task>/.lock` on activation. Same-owner locks may be parallel or stale and never prove which task is active. Sweep before releasing; finalization syncs before removing the lock. Force-releasing someone else's lock needs real operator authority; see [release lock](task-lifecycle.md#release-a-task-lock).

## Checklist shape

Use the [checklist schema and commands](checklist-schema.md#notes-optional--free-form). Use `pivan-harness checklist check <file> <phase>/<item>` with 1-based addresses (e.g. `2/3`) from a fresh `checklist list`; ticking a parent does not tick its children. [Verify every edit](task-state.md#2-sync-checklistmd-to-reality).

## Compatibility

Follow [installed-helper compatibility](https://github.com/eye1/pivan/blob/main/docs/cli/runtime.md#installed-helper-compatibility). Report older-runtime refusals; do not patch installed files, bypass controls, rewrite history or claim success. Installation needs separate authority.
