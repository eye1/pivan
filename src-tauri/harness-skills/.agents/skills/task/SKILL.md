---
name: task
description: >
  Pivan task lifecycle and task-state operating guide. TRIGGER when: the user
  asks to list, activate, create, iterate, release, persist, verify, close, or
  switch Pivan tasks; a dispatcher/Kanban prompt provides a task path; a
  task-state sweep is required; checklist/trace/plan files need updating; or
  repo-changing task execution needs branch/worktree/PR policy. Keep this skill
  hot for the core task workflow and read helper refs only for the subflow in
  scope.
---

# task — Pivan task workflow

Task truth lives in the task folder: `plan.md` (intent, scope, acceptance), `checklist.md` (current state and work), `trace.md` (history), plus `tech-spec.md` when applicable and `friction.md` when findings exist. Read them to resume; write them to persist.

## Reusing loaded guidance

Read required guidance genuinely on first use. A previous read stays valid while that content is unchanged and still in context; replies, handoffs and Resume do not require rereading. Reread guidance that is missing, truncated, summarized, changed or uncertain (including a new bundled generation). Reuse never replaces fresh reads of task files and current controls, or the required sweeps.

## Helper refs — read on demand

- `task-state.md` — the task-state sweep: friction capture, trace, checklist, progress sync.
- `task-lifecycle.md` — read only the section for the flow you are running: [list](task-lifecycle.md#list-tasks), [create](task-lifecycle.md#create-a-new-task), [iterate](task-lifecycle.md#start-a-new-iteration), [release lock](task-lifecycle.md#release-a-task-lock), [prepared change](task-lifecycle.md#prepared-change-bookkeeping-delivery). Closing reads both [close judgment](task-lifecycle.md#close-judgment-and-independent-obligations) and [close ceremony](task-lifecycle.md#close-ceremony).
- `kanban-stages.md` — for Kanban tasks: what each board stage means and how to move a card.
- `checklist-schema.md` — the `checklist.md` format and what `checklist verify` checks.
- `kanban-json-schema.md` — `kanban.json` fields and validation rules; [`kanban.schema.json`](kanban.schema.json) is the machine-readable structure.

## Task command choice

At the start of each new working session, run and read `pivan-harness --help` once before choosing commands; later use `<command> --help` when syntax is uncertain. Never guess commands, and never install or patch the runtime. If a harness command behaves unexpectedly, `pivan-harness doctor --json` reports runtime and workspace readiness.

For Kanban state, use `pivan-harness kanban-transition <task-path>`:

- `--phase <phase>` for an authorized stage move or operational state (see `kanban-stages.md`).
- `--bookkeeping --next-action "..." --evidence "..."` to update the next action and evidence without moving the card.
- Manual `--lane/--substate` also needs `--run-state`.

No transition grants Start, merge or close authority.

**Stale Git index lock:** when your Git command fails because `index.lock` exists, run `pivan-harness git-index-lock inspect --checkout <exact checkout root>`. Only if it reports `eligible: true`, immediately run `recover` with its confirmation and `--confirm-remove-lock`, then retry your Git command once. Otherwise (not eligible, refused, partial) stop and report. Never `rm` a lock or kill processes.

Check each command's result before depending on it. After a refusal, stop the dependent steps, keep the partial effects visible and reconcile saved state before retrying. Never retry blindly or report success after a refused prerequisite.

## Clean-code preread before implementation

Before the first edit to source, tests, scripts, schemas, build/config or packaged behavior, read `clean-code/SKILL.md` with the read tool. Docs, research and bounded mechanical work are exempt until they become implementation.

## Task selection and activation

With a known task path (`epics/E000N-<epic>/TNNNN-slug/`), use it directly; read `INDEX.md` only for listing, creation or ambiguous selectors. A bare number becomes `TNNNN`; `E000N/TNNNN` first resolves the epic via `epic`.

Readiness checks confirm the target, not packet completeness: a missing plan, trace or spec can be the work itself. Readiness is never Start consent. Stop/Pause, worker ownership and successor consent are separate controls.

1. Before switching away from a previously active task, run its task-state sweep and delete its `.lock`. Do not infer "active" from same-owner locks.
2. Lock the task with `pivan-harness lock <task>/.lock`, even if the lock looks like yours; this refreshes it.
3. Read task state. For implementation tasks with `tech-spec.md`, the checklist plus spec are the execution packet; without a spec (exempt or older tasks) use checklist, plan and trace. On resume also read the latest trace entries. Open `plan.md` and wider docs when the packet points there or a decision needs them.
4. If `epics/<epic>/repos.json` exists, read it in full.
5. Retained task inputs, attachments and outputs go in the primary workspace's `artifacts/<epic>/<task>/` (see [workspace artifacts](https://github.com/codexa-bh/pivan/blob/main/docs/workspace-artifacts.md)); legacy task `content/` stays readable. Exception: screenshots submitted to guided Create are temporary evidence, not artifacts; see [create](task-lifecycle.md#create-a-new-task) step 9.
6. Summarize the current state briefly, then do the next unfinished checklist item unless a real gate blocks it.

### Ordinary intake and legacy Proposed safety

Every new task, including harness improvements, is created complete and `🟡 Not started` (see [create](task-lifecycle.md#create-a-new-task)). There is no Proposed stage; any historical `🔵 Proposed` record is closed history and is never started or converted.

## Active execution rhythm

Persist as you go, not at session end: update checklist and trace whenever files, validation, branches or PRs, scope, risks or operator corrections change the approach.

**Tick each checklist item as soon as that item is finished, before starting the next one.** Never save ticks for the end of a phase or the session: a checklist ticked in one batch at the end is wrong even when every tick is true.

- Stay within exact roots resolved from task state, `repos.json`, `PIVAN_*` variables or `task-source-setup` output; ask rather than scan parent directories.
- Keep reads and output bounded (heading/symbol reads, counts first, capped rows and width, full logs in scratch). Load `bash-cli` before non-trivial shell construction or after a quoting failure.
- Current lane, state and next action live only in `kanban.json`, written with `kanban-transition`. Checklist holds lifecycle status and work; trace may record history. A missing Kanban record is not a reason to create one.
- Complete a phase's items before moving on. Update `tech-spec.md` before finishing a phase when the technical contract changed materially; change `plan.md` only for material approach or scope changes.

Run the [task-state sweep](task-state.md) before switching tasks, ending a session or releasing a lock, after significant plan or scope decisions, and first when closing.

## Changing a documented rule

When your work changes a rule or contract that a standing document already states, rewrite the passage that states it so that it reads as the rule in force now. This covers repository documentation and epic `repos.json` catalogs as well as skills and other maintained guidance. Do not append a paragraph that describes what a task changed, such as "T0123 extends the above": the reader then has to work out the current rule from the old text plus every later delta.

- **Keep everything that still holds.** Carry over each constraint, reason, example and exception that remains true, and remove only what the change makes false. Fold in earlier amendments to the same rule while you are there; if they conflict, settle which one applies from the history or ask, and do not guess. The aim is one readable statement, not a shorter document, and a rule about a new subject still gets its own passage.
- **Record history where history is kept.** What changed, when and for which task belongs in `trace.md`, the PR or a changelog. Adding entries there is correct, and task IDs are fine in them.
- **Link the authority for an exception.** When an exception rests on a decision made elsewhere, state the exception as it applies now and link the decision (a task, PR or policy section) instead of retelling how it was reached.

Apply this to the passages your task changes, and check it when you review the branch before publishing. It governs how a change is written down, not whether the change is allowed. It is not a reason to rewrite other documents and it adds no approval step. Task packets follow [nonredundant packet authoring](task-lifecycle.md#nonredundant-packet-authoring).

## Explicit workspace maintenance

Genuine operator approval may authorize an exact-path workspace maintenance edit or supplied-package installation **and its publication** in the selected primary workspace without a new task, worktree or PR. Examples include an epic reference edit, a tracked `.gitkeep` removal or an existing custom skill installed unchanged, scripts included. Approval to edit or install alone is not publication approval. Judge suitability from the actual conversation and exact diff, not extensions, keywords, flags or a semantic tool classifier. Developing or changing source, scripts, configuration or workflows, policy/safety/visibility decisions and risky mutations retain ordinary task/PR/gates; this is not permission to label development as maintenance.

Review/report the exact files and diff, then use the named managed command only:

```bash
pivan-harness workspace-publish --message "Approved maintenance" --path epics/E0005-example/content/reference.md --path epics/E0005-example/content/.gitkeep
```

Selection means the **whole working file**, including partially staged selected files; both rename endpoints must be selected. Unrelated staging/bytes stay intact. The command refuses unpublished ancestors, unsafe paths/metadata, other writers and provider/hook refusals. Primary stays on `main`; no manual `git push main`, force push, reset/stash, lock deletion or protection bypass follows. Automatic sync eligibility/preferences stay unchanged, including Off.

Inspect structured results: `no-op`, `refused`, `local`, `pending`, `unknown`, `published`; only remote confirmation means published. Preserve the original SHA, operation IDs and failure. After interruption, inspect local history for its `Pivan-Workspace-Publish` marker and use `workspace-publish --observe <full-sha>` before any retry. An explicitly authorized `--resume <full-sha> --path <original-file>` pushes only that original commit, never recommits; changed ancestry requires normal reconciliation. Interrupted index reconciliation may remain unfinished even when remote publication is confirmed; inspect, never overwrite newer staging. Missing records prove nothing. See the [command contract](https://github.com/codexa-bh/pivan/blob/main/docs/pivan-harness-cli.md#explicit-workspace-maintenance-publication-t1740).

This exception is managed operational persistence, not source delivery or a bypass of protections, failed guardrails, credentials, controls or target/writer/resource gates. No task/worker/lock identity is required for this operation; do not create a ticket solely to invoke it. Older runtimes need separately authorized compatible adoption, never installed patching or a direct-main fallback. T1740, and T1767 for supplied packages, prospectively change only this boundary; preserve legacy copies/history and retired task-content/artifact behavior.

## Ticket boundary for operational actions

A task is for development and risky delivery, not for operating the workspace. When the operator asks for it and it stays bounded, do it without a task:

- **Workspace administration**, including installing an existing custom skill or package as supplied, with its scripts and dependency metadata. A Git-tracked workspace or a script inside the package is not a task trigger.
- **App operations** from existing sources and runbooks: open, rebuild or restart, without editing maintained source. Ignored build output is not a tracked change.
- **Inspection, debugging and bounded RCA** that leave maintained source unchanged. A fix you find is development: stop there and use its owning task, or ask about one. Alternatively, once the operator confirms, prepare it in scratch for a delivery-only task ([prepared change](task-lifecycle.md#prepared-change-bookkeeping-delivery)).
- Read-only inspection, rerunning validation and unchanged authorized mirroring.

Use a task before developing or changing maintained implementation (including authoring or modifying those scripts), a release or tag, a manual deploy or production change, a substantive policy/safety/visibility/approval decision or bypass request, or a separately scoped durable deliverable. Bookkeeping inside an existing task needs no second task. Harness improvements need their own approved E0001 task, never inline implementation.

Task-free is not consent-free. A request authorizes that bounded action only: installing supplied scripts does not authorize running them, and a restart does not authorize unrelated installation, release or process termination. Publishing to `main` needs its own approval ([explicit workspace maintenance](#explicit-workspace-maintenance)).

## Unified run contract

The run contract (autonomy, selected HITL gates, forbidden actions, evidence and terminal rules) plus task, epic and repo policy controls execution. HITL gates can cover QA/manual smoke, review before merge, close, deploy/release and custom gates. With none selected, work end to end and stop only for real blockers or gates.

**Validation sequence:** follow [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation). Before establishing or materially changing CI (including Optimize CI), read [ci-design](../ci-design/SKILL.md); ordinary runs use their established repository recipe, not a full-design reread or new targets questionnaire.

**Publication:** sufficient targeted local checks plus current smoke permit pushing and opening or updating the PR while hosted CI runs. A full local suite is needed only for a stated reason or an explicit saved obligation.

**CI setup:** the reviewed epic `repos.json` saves, per repository and base, whether hosted CI is expected (`yes`/`no`) and, for `yes`, the required checks and their trusted producer. Refresh it only on operator request (`pivan-harness task-ci-wait --discover-setup --repository <owner/name> --base <branch>` prints a candidate; see [saved CI setup](https://github.com/codexa-bh/pivan/blob/main/docs/pivan-harness-cli.md#saved-repository-ci-setup)). Use the committed primary/main catalog, never one from a feature branch. Missing, unknown or contradictory setup is a gate for its owner.

**Waiting for CI:** you own it in the foreground. Run `pivan-harness task-ci-wait --task <absolute-task> --repository <owner/name> --pr <n> --head <full-sha> --base <branch>` (300 seconds per call, polling every 30). A timeout while checks are still progressing means run it again; it is not an approval or session-end gate. Diagnose failures, stalls and auth or provider errors instead of looping.

**Merge:** under A3, with no applicable Review/PR or deploy HITL gate, no explicit no-deploy policy and no task or repo prohibition, merge a clean non-draft PR with `pivan-harness task-pr-merge` (its repository-configured push-triggered CI/CD may then run; that is not a manual deployment) once every required check has succeeded for the **exact current head**. Pending, skipped or neutral is not success. `CI=no` means hosted CI is not expected; it does not mean tests passed. A changed head or base needs fresh results; the base merely moving ahead does not. Real provider, review and protection refusals bind. Post-merge main CI is monitored asynchronously and is not a close wait.

**Stops apply to the affected action only:** selected HITL gates; an explicit no-deploy policy; out-of-scope manual deploys, reruns or releases, production changes, or fleet rollout/reprovision; known failed required checks or guardrails; unregistered hosted failures or pending evidence; protected-branch bypass or direct-push requests; conflicts; unsafe branch state; missing credentials or network; decisions needing operator scope or safety input; unclear scope. A failed test, an open PR or a past worker failure does not block authorized analysis, repair or Resume. Never clear metadata or claim success to get past a stop; say which action is blocked, why, what is still safe and how to resolve it.

Lifecycle judgment, test results, worker outcome and provider facts are independent. On Resume, re-read current controls; operator changes apply from then on without rewriting earlier observations.

### Delivery before agent completion

Before closing a task as Done:

1. Confirm from current provider facts (not cached Kanban labels) that **every PR required for the agreed delivery is merged**, and that the rest of the agreed work is finished. One merged PR does not finish a multi-PR task; local passes, an open PR or a structural "close-eligible" result are not merged delivery.
2. If something blocks delivery, leave the task unfinished in its delivery stage with the exact PR, head, check facts, owner and next action. A session ending is not completion, and a progressing CI timeout is not a reason to stop.
3. **Only the operator may explicitly accept completion with this particular unfinished delivery.** Record their decision, the remaining obligations and how they will be handled; `pivan-harness kanban-pr-disposition <task> --repo <name> --pr-number <n> --reason "..."` records an accepted unmerged PR. You cannot self-accept, and acceptance is never inferred from A3, Start, absent HITL gates, end-to-end instructions, runner acknowledgment, actor-name attribution or silence.

No-PR tasks (docs, research, operational) check their agreed outputs instead; explicit release or deploy deliverables still bind. An ordinary merge needs neither install proof nor post-merge main CI.

This is agent policy, not runtime PR-state admission or a report certificate. Done certifies no test, worker or provider result and grants no merge, start, deploy or cleanup. There is no historical completion rewrite or automatic closer.

### Material scope changes require operator approval

At consequential choices, and as discoveries accumulate, compare the **whole outcome** with the plan, checklist and spec. Changes to goal or acceptance, user workflow or burden, responsibility or architecture, background behavior, safety or permissions, or a large review/reversal effort can be material, even when each step looked reasonable.

1. Before implementing affected material expansion, stop and present: the baseline and the delta, why it is needed, its practical effect and risk, and the options (minimal in-scope, expansion, deferral), plus the exact approval needed. Use the operator-input transport and Kanban `needs-operator` when applicable; separable in-scope work may continue.
2. Wait for genuine operator approval of that specific delta. Silence, denial, ambiguous consent, a self-written spec, A3/no HITL, Start/Resume or approval of the original goal do not authorize expansion.
3. Narrow permission covers only that named work. Record its source and scope in plan/spec/trace. Changed proposals need renewed approval.

Small localized task-needed adaptations, validation and clearly necessary repairs remain autonomous; unplanned files or ordinary test failures are not material by themselves. Current Stop/Pause, ownership and independent safety/human gates still bind.

### Diagnosis and bounded necessary repair

A failing local check or smoke blocks delivery, not authorized diagnosis or repair.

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
- Record PR metadata promptly (`--pr-number`, `--pr-url`, `--pr-state`, `--pr-ci`, `--pr-task-link`); normal publication, CI and merge belong in the Delivery stage. Keep raw PR JSON in task scratch. After merge, update each PR's state and final CI summary.
- Afterwards report repos changed, branches, targets, PRs and validation.

### Bounded implementation deviation

With a tech spec, you may deviate from proposed files, functions or local design when the repository shows a safer, simpler or more correct way that stays within goal, scope, acceptance and gates. Record minor adaptations in the next update; update `tech-spec.md` before finishing a phase for a material technical-contract change. Documenting a delta is not operator approval for it: changes to scope, acceptance, unapproved public behavior, policy/safety boundaries or deploy authority follow [material-scope approval](#material-scope-changes-require-operator-approval).

### Shared smoke/resource placement

- Use the repository's established smoke recipe. Before establishing or materially changing smoke coverage, tooling or strategy (or when no recipe exists), read `smoke-testing/SKILL.md`.
- Put task artifacts in task scratch via `pivan-harness task-scratch path <task> --category evidence|disposable --create`: compact logs, inspected captures and reproduction inputs are `evidence`; rebuildable app/binary/runtime bulk is `disposable`. Never infer a category from a name.
- Never share mutable build output between worktrees. Before reusing a build, verify it matches the current source, config, dependencies and toolchain; otherwise rebuild. Before closing, keep only the failed or unknown reproduction data that cannot be rebuilt.
- Retention periods, cleanup and recovery are owned by [task scratch docs](https://github.com/codexa-bh/pivan/blob/main/docs/task-scratch.md#automatic-terminal-task-retention); you never clean scratch yourself.

### Scheduler-owned worktree disposal

Pivan's scheduler exclusively owns automatic task-worktree disposal. Do not initiate task-worktree deletion, worktree removal, retention apply/sweep or broad cleanup, including after Done. Keep worktrees and aliases through validation and delivery; completion deletes nothing by itself. Disposal happens a configured period after the canonical `Closed at` time; reopen the task before then to protect resources.

### Worktree topology

Keep the primary workspace checkout on `main` for task-state sync and the narrow [explicit maintenance exception](#explicit-workspace-maintenance), and never create or switch feature branches there, including for `pivan-workspace` itself. Create worktrees with `pivan-harness task-worktree --repo <name> --branch <branch>` (or `--repo-path <absolute-primary>` for the workspace repo) and use the paths it returns. `--allow-dirty-primary` only accepts classified task-state changes; unexplained dirt stops. If the primary is off `main`, stop before implementation.

### Pre-PR feature-branch sync

Right before pushing or opening a PR, sync the feature branch with its base:

```bash
git fetch origin <base>
git merge origin/<base> --no-edit
```

For `pivan-workspace` PRs, then run `pivan-harness validate-harness-core` (full workspace) or `pivan-harness validate-harness --scope <epic-or-task-dir>` (scoped INDEX/Kanban audits).

### Manual commit boundary

For source delivery, stage only reviewed deliverables; the managed [explicit maintenance command](#explicit-workspace-maintenance) owns its separate exact-path interval. Never commit operational task state (`trace.md`, `checklist.md`, `.lock`, `kanban.json`, generated `INDEX.md`/`README.md`/`epic.md` progress) to a feature branch; the operational sync on `main` owns those.

## Lock management

Refresh with `pivan-harness lock <task>/.lock` on activation. Same-owner locks may be parallel or stale and never prove which task is active. Sweep before releasing; finalization syncs before removing the lock. Force-releasing someone else's lock needs real operator authority; see [release lock](task-lifecycle.md#release-a-task-lock).

## Task status values

`🟡 Not started`, `🟡 In progress`, `✅ Done`, `🔴 Blocked`, `❌ Cancelled`. Done is an attributed judgment (see above), not certification; cancelled folders stay.

## Checklist shape

The format is in [checklist-schema.md](checklist-schema.md). Direct edits are fine. Tick the item or items you just finished with `checklist check`:

```bash
pivan-harness checklist list <file>
pivan-harness checklist check <file> <phase>/<item> ...
pivan-harness checklist verify <file>
```

Selectors use the phase number and the 1-based checkbox position from a fresh `list` (for example `2/3`). Checking a parent never completes its children. Run `verify` after every edit; it checks structure only and grants no Done.

## Friction capture and task completion

The task-state sweep records friction ([Step 0](task-state.md#0-friction--learning-scan-mandatory)); it never creates tickets or stops work. Close only with real authority under [delivery before completion](#delivery-before-agent-completion), following [close judgment](task-lifecycle.md#close-judgment-and-independent-obligations) and [close ceremony](task-lifecycle.md#close-ceremony): sweep, then `pivan-harness task-finalize <task> --close-authorized`.

## Compatibility

Older installed apps and runtimes may still behave differently (for example enforcing retired certificates or legacy merge controls, or lacking newer flags). Report such refusals as limitations; never patch installed files, bypass them, rewrite historical records or claim success. Source changes are not installed until a separately authorized install.
