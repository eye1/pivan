---
name: rh-task
description: >
  Pivan task lifecycle and task-state operating guide. TRIGGER when: the user
  asks to list, activate, create, iterate, release, persist, verify, close, or
  switch Pivan tasks; a dispatcher/Kanban prompt provides a task path; a
  task-state sweep is required; checklist/trace/plan files need updating;
  repo-changing task execution needs branch/worktree/PR policy; or legacy
  Proposed-task inspection is requested. Keep this skill hot for the
  core task workflow and read helper refs only for the subflow in scope.
---

# rh-task — Pivan task workflow

Task truth is root `plan.md`, `trace.md`, `checklist.md`, applicable `tech-spec.md`, and `friction.md` when findings exist. Read to resume; write to persist. This replaces the former task commands.

## Reusing loaded guidance

Follow the runtime/AGENTS reuse rule: genuinely read required guidance on first use; reuse only usable unchanged content with known selected-workspace registry/ordered-plugin provenance. Replies, handoffs, replay and Resume alone do not require rereading; compaction proves neither retention nor loss. Read missing, truncated, summary-only, changed or freshness-uncertain guidance before use, including changed generations. Preserve conditional safety reads and actual read tracking. Reuse never skips fresh task/control reads or required sweeps.

## Helper refs — read on demand

- `kanban-stages.md` — read for Kanban-aware planning/Create/spec-writing, execution/Resume and review/readiness versus delivery; owns stage meaning, wire mapping and supported writer usage. Non-Kanban work does not load it or invent a record.
- `task-state.md` — mandatory state sweep, friction scan, checklist sync, optional terminal inspection, generated progress sync.
- `task-lifecycle.md` — read the **invoked flow's H2 section with children**, not unrelated flows: [list](task-lifecycle.md#list-tasks), [create](task-lifecycle.md#create-a-new-task), [iterate](task-lifecycle.md#start-a-new-iteration), [release lock](task-lifecycle.md#release-a-task-lock). Close reads both [judgment/preconditions](task-lifecycle.md#close-judgment-and-independent-obligations) and [ceremony](task-lifecycle.md#close-ceremony). Locate headings and use bounded read ranges; expand to other sections/full helper for overlapping or uncertain flows. Existing explicit full-file task prereads still bind.
- `e0001-proposals.md` — legacy-only Proposed inspection/recovery; never new publication.

## Task command choice

Run and inspect `pivan-harness --help` once per new working session, including creation/execution, before choosing operational commands. Turns, task switches, Resume and compaction alone do not repeat orientation. Listings grant no authority or preread/gate waiver. Retain help failures and route affected blockers; never guess commands or install/patch the runtime.

Choose the mode for the authorized action, not to evade a refusal:

- **Descriptive Kanban bookkeeping:** `pivan-harness kanban-transition <task-path> --bookkeeping --next-action "..." --evidence "..."` requires an existing valid record and preserves its lane/substate, scheduler and ownership. Optional lane/substate only reaffirm current values; no phase/run-state, execution, repository or PR controls. Agreeing already-Done/Complete task/checklist bookkeeping retains completion attribution; cancelled, pre-close or disagreeing lifecycle state is not repaired this way. Do not fabricate Kanban for non-Kanban work.
- **Already-authorized execution:** use `--phase <phase>` for stage or operational presets as documented in `kanban-stages.md`; operational presets preserve the saved stage, while preset substate/run-state win over manual state flags. Custom transitions instead require all of `--lane`, `--substate` and a supported `--run-state` (`pending` is not supported). Neither mode grants Start, merge or close authority; `--phase done` is a handoff, not lifecycle finalization.
- **Subsequent uncertain command name/syntax:** after initial session orientation, consult the catalog again only as needed and the relevant command's `--help` when syntax or behavior is uncertain, rather than guessing variants or enumerating every subcommand. Canonical stems are `kanban-remote-ci`, `task-pr` and `task-source-setup`; detailed lookup is conditional, not a repeated mandatory preflight.

Inspect each prerequisite result before dependent effects or success claims. A refusal stops dependent actions, not separately authorized safe analysis. Preserve partial effects and adverse outcomes; reconcile saved state before retrying setup, registration or finalization, never blindly replay or narrate success after a refused prerequisite. Existing lifecycle judgment and independent gates remain unchanged.

## Clean-code preread before implementation

Before the first source/test/script/schema/build/config/packaged-behavior implementation or refactoring edit, explicitly read `.agents/skills/clean-code/SKILL.md` with the read tool. Docs/research/bounded mechanical work is exempt until it grows into implementation.

## Task selection and activation

**Known task path fast path:** use an exact supplied `epics/E000N-<epic>/TNNNN-slug/` directly for locking/reads. Read `INDEX.md` only for listing/creation, ambiguous selectors, or progress sync/verification that requires it—not to rediscover a known task.

**Launch boundary:** readiness binds the canonical target and supported consumed files, not packet completeness or engineering adequacy. Missing/empty optional plan, trace, spec, navigation or stale INDEX/progress can be the authorized repair work; inspect available task truth and repair required gaps, never invent a spec exemption. Existing packet prerequisites and real scope/human gates still bind the session. Native request provenance, directory identity, active creation/worker exclusion, Stop/Pause and exact successor consent remain independent controls; readiness and ticket publication grant no Start consent. An older participant's refusal is an operation-specific compatibility limitation, not permission to patch it, rewrite historical records or launch another worker.

**Argument resolution:** bare number → zero-pad + `T` prefix. Full `TNNNN` is used as-is. Cross-epic forms like `E000N/TNNNN` or `TNNNN in epic N` first resolve the epic through the epic workflow.

Activation steps:

1. Resolve any explicit previous active task for this session. Before switching away, run the task-state sweep for that task and then delete that task's `.lock`. Do not infer the previous active task from same-owner locks alone.
2. Find `TNNNN-*/` within the active epic, unless the exact task path is already known.
3. Lock the task with `pivan-harness lock <task>/.lock`. Do not skip this even if the lock appears to be yours; the script refreshes timestamp state.
4. Read root task state. For repo-changing implementation tasks with an applicable `tech-spec.md`, read `checklist.md` plus `tech-spec.md` as the primary coder execution packet; on resume also read the latest relevant `trace.md` delta. Open `plan.md` and broader repo docs on demand when the packet references them or a decision requires omitted rationale/constraints. If no technical specification exists because the task is exempt or predates the procedure, read the existing `checklist.md`/`plan.md`/`trace.md` path.
5. If `epics/E000N-<epic>/repos.md` exists, read it in full. It is the per-epic repo router.
6. If the task references shared artifacts, inspect the epic-level `content/` folder for relevant references. New task-specific retained inputs/attachments/outputs (small text included) use selected-primary-workspace `artifacts/<epic>/<task>/`; never infer storage from a feature CWD. Guided Create submitted screenshots are temporary evidence instead: resolve EACH canonical ticket with `task-scratch path <absolute-new-task-path> --category evidence --create`, use the returned `input-images/` child, and follow lifecycle creation step 11 for verified copies, inspection/links and honest configured-expiry disclosure. Do not reuse inherited task context or treat inputs as generated smoke. Keep root contracts/control state in the packet. Legacy task content remains readable, not a new destination or close commit gate; `task-content` is retired. Follow source `docs/workspace-artifacts.md` for verified copies, local-only durability and optional backup.
7. Print a brief current-state summary, then execute the next unfinished checklist/plan item unless a real gate blocks.

### Ordinary intake and legacy Proposed safety

All new tasks, including explicit improvement/friction-scan intake in E0001, use the normal complete `🟡 Not started` creation workflow in `task-lifecycle.md`. No new Proposed status, mandatory layer/cost tables, calculator or joint approval ceremony applies. Implementation sweeps are record-only, not intake.

Existing `🔵 Proposed` tasks remain non-startable, including creating/finalized or apparently complete records. Do not activate/lock, approve, finalize or convert them automatically. For an explicitly requested legacy inspection/recovery, read `e0001-proposals.md` and preserve their saved approval requirements. Removal of new publication waives no historical gate.

## Active execution rhythm

Persist before the next major batch whenever files, validation, repo/PR/branch, scope/phase, risks, learning or operator corrections change the approach. Upkeep is execution, not session-end cleanup.

Obey AGENTS' filesystem boundary: exact task/catalog/tool-resolved roots only; ask rather than scan ancestors. Use bounded heading/symbol reads and count/file-list searches first. Cap output rows **and** width, retaining full logs in scratch; genuinely necessary full output must be intentional. Load `bash-cli` before broad/nontrivial shell/script construction or quoting retries; quote paths and use files/single-quoted here-docs for rich prose.

Keep current operational lane, state and handoff next action exclusively in an existing `kanban.json`, using the supported lane writer, including same-lane bookkeeping. Checklist holds lifecycle and task work, not duplicate operational declarations; absent Kanban is not a checklist fallback or a reason to create metadata. Trace may retain timestamped operational history. A lane grants no launch, merge, delete or close permission.

[task-state](task-state.md) owns the sweep: concise trace history, truthful checklist/current Notes, qualified record-only friction, verification and derived progress. Do not duplicate that bookkeeping procedure here. Complete/verify phase bodies before advancing; no unchecked work in a completed phase. Update applicable tech-spec before phase completion/handoff for a material technical-contract change; minor adaptations wait for the next ordinary update. Change plan only for material approach/scope changes.

Execute the sweep before task switches/session end/lock release, after significant plan/scope decisions, and first in close. Guidance reuse never skips it.

## Ticket boundary for operational actions

Apply AGENTS' task boundary **before** tracked changes, durable reports/research/evidence, release/tag, manual production/deploy, visibility/policy/approval/safety decisions or bypass requests. Bookkeeping needs no second task. Unchanged authorized mirroring, bounded read-only inspection or a mechanical runbook restart needs none only without new content/risk/gates/durable obligations. Establish an owner if scope grows. Harness improvements need approved E0001 work, never inline implementation.

## Unified run contract

The active run contract plus task/epic/repo policy controls execution. Record autonomy, selected HITL gates, forbidden actions, evidence and terminalization rules. HITL gates cover QA/manual smoke, Review/PR before merge, lifecycle close, deploy/release and custom gates. With none selected, execute end-to-end unless a real blocker/gate remains.

**Publication:** sufficient targeted local checks/current smoke permit push/PR while hosted CI is pending; no default full-local or completed-hosted prerequisite. See [validation and recovery](#diagnosis-and-bounded-necessary-repair).

**Checked merge:** under A3, a clean non-draft PR and configured push-triggered CI/CD may proceed only without applicable Review/PR/deploy HITL, task/repo prohibition or safe-auto-merge exclusion. Repository CI owns applicability/N/A. Reviewed selected-workspace epic repos.md saves explicit repository/base CI yes/no and, for yes, nonempty completion checks and trusted producers. Acquire setup from supported provider APIs or operator facts; refresh only on operator request, never per merge or TTL. CI=yes requires fresh **exact-current-head/current-attempt required success with trusted check/source identity**, without configuration rediscovery. Missing/unknown/contradictory setup refuses to the setup owner; pending/skipped/neutral is not success. Explicit CI=no means hosted CI not expected, not tests passed or local validation certified; live contradictions and known failed guardrails refuse. Use --task <absolute-task> (or admitted PIVAN_TASK_PATH) and committed clean primary/main catalog, never the feature checkout or an arbitrary catalog/no-CI override. Explicit acquisition/refresh uses task-ci-wait --discover-setup --repository <owner/name> --base <branch>: candidate output only, no write or inferred CI=no. See source docs/pivan-harness-cli.md#saved-repository-ci-setup. Never reconstruct applicability from installed classifiers/workflow inventories/fingerprints. Review CI definitions; history/alarm coverage remains independent. Real provider/review/protection refusals bind; remote settings need separate scoped approval. This grants no manual deployment or protection bypass.

**Foreground ownership:** retain it through feature CI, checked merge, provider confirmation and ordinary completion. Use observation-only `pivan-harness task-ci-wait --task <absolute-task> --repository <owner/name> --pr <n> --head <full-sha> --base <branch>` (default 300 seconds, 30-second cadence, final bounded observation). A progressing timeout permits another useful invocation, not an attempt cap, approval or session-end gate. Diagnose failures/stalls/auth/provider/unknown scope; never blindly loop. Post-merge main remains registered asynchronous monitoring, not a close wait.

Unattended merging is retired: no new handoff/grant, background executor or timeout fallback. `task-merge inspect` and genuinely authorized legacy `revoke` remain compatibility-only. Strict v1/v2 records/history stay readable and inert; marked/in-flight/unknown effects require provider observation, never replay or a rollback claim. An already-issued external request or old installed participant may still finish an effect; coordinated adoption is separate authority. Preserve actual refusals/ownership and never patch installed files. Changed head/base requires revalidation; base-tip advance alone does not. See source `docs/monitoring-workflows.md#exact-revocable-unattended-merge-t1230`.

Action-specific stops remain: saved legacy proposal approval requirements; selected HITL/hosted-CI gates and explicit no-deploy policy; out-of-scope manual deploy/rerun/release, production/database/SSH mutations or fleet rollout/reprovision; known failed required CI/guardrails before merge or under explicit hosted gating; independent failed guardrails; unregistered pending evidence; unregistered hosted failures; open PRs with real protection/review or stalled/unknown delivery gates; conflicts; protected-branch bypass/direct-push requests; unsafe branch state; missing credentials/network; failures requiring an operator scope/safety decision; and unclear scope. Apply each restriction to its affected action, not to all work. Failed tests, an open PR, absent merge approval and past worker failure do not prohibit explicitly authorized analysis, repair or exact-session Resume. No repair keyword, bypass flag or new consent ceremony is needed. Preserve adverse facts; never clear metadata or claim success to obtain continuation. Real target/write/worker exclusion, current Stop/Pause and external constraints still bind. Automatic launch limits do not become a lifetime attempt budget for explicit work. Refusals name the affected action, owner/reason, unaffected safe work and supported resolution.

Lifecycle judgment, engineering evidence, worker outcome and provider facts are independent. Follow [Delivery before agent completion](#delivery-before-agent-completion); optional reports' presence/validity/age/wording neither grants nor vetoes completion. Preserve failures, monitoring, open PRs and unfinished dispositions. Done grants no merge/start/successor/repair/deploy/cleanup or failed-check waiver. Start/Resume retains native exclusive claims and exact transcript identity: reconcile uncertain launches, never replay blindly. Refresh current controls on Resume; operator changes govern subsequent affected effects without rewriting prior observations. Source delivery is not installed adoption; report old-participant refusals, never patch them.

### Delivery before agent completion

Before ordinary agent close, confirm **every PR required for the agreed delivery is merged** from bounded current provider facts, not cached Kanban labels; finish remaining work under actual close authority/saved gates. One merged PR, local passes, publication or structural `close-eligible` does not finish multi-PR/repo delivery. Open/failed/refused/unknown/closed-unmerged work stays unfinished; never check off pending merges.

A session ending is not completion. Apply foreground ownership above; a progressing timeout alone grants neither abandonment nor an approval stop. A real interruption/stall/failure/gate retains an unfinished Review/PR task with exact PR/head/check facts, owner and next action. Resume refreshes controls; no automatic closer/background fallback.

**Only the operator may explicitly accept completion with this particular unfinished delivery.** Record the genuine decision/source, remaining obligations/disposition, adverse facts and monitoring. The agent cannot self-accept or infer acceptance from A3, Start/autostart, no HITL gates, end-to-end instructions, runner acknowledgment, actor-name attribution or silence. No magic phrase/schema/approval ceremony is required.

Legitimate no-PR docs/research/operational/local-only tasks assess agreed outputs without inventing a PR; tracked docs retain actual PR policy. Explicit release/deploy deliverables bind. Ordinary merge needs neither installed/released proof nor post-merge main CI completion.

This is agent policy, not runtime PR-state admission or a report certificate. Attributed finalization/operator capability is unchanged. Done certifies no test/worker/provider result and grants no subsequent action; Stop/Pause, native ownership and independent safety/human gates remain. There is no historical completion rewrite or automatic closer.

### Material scope changes require operator approval

At consequential choices/cumulative discoveries compare the **whole outcome** against plan/checklist/spec. Goal/acceptance, user workflow/burden, responsibility/architecture, background/lifecycle, safety/permissions or disproportionate review/reversal effort may be material. Individually reasonable steps can accumulate into expansion; finite batches do not justify many manual Continue cycles. Judge outcomes, not universal file/line/call/time thresholds or per-turn rituals.

Before implementing affected material expansion, stop and present baseline → delta, necessity, practical workflow/effort/risk, minimal in-scope versus expansion/deferral options, and exact approval needed. Use existing questionnaire/operator-input transport and Kanban needs-operator when applicable. Lane records no consent; separable in-scope work may continue.

Wait for genuine operator approval of that specific delta. Silence, denial, ambiguous consent, self-authored specs, A3/no HITL, Start/Resume or original-goal approval do not authorize expansion. Narrow permission covers only that named work; record actual source/scope in plan/spec/state/trace. Changed proposals need renewed scoped approval. Current Stop/Pause, ownership and independent safety/human gates still bind; no bypass/start/merge/deploy/release follows.

Small localized task-needed adaptations, validation and clear necessary repairs remain autonomous within approved intent/gates. Invisible paging/batch tuning, local file/function substitutions and required cancellation/data preservation are not automatically material; neither are unplanned files or ordinary test failures. They cannot smuggle ambiguous intent, public/API redesign, new burden or material architecture/permission changes into scope.

### Diagnosis and bounded necessary repair

Local validation/smoke failures gate delivery, not authorized diagnosis/eligible repair, standalone or chained. Before asking to begin routine debugging retain command/scenario, tested head, original logs and applicable inspected screenshot/DOM evidence. Isolate surface/environment, form a bounded hypothesis and use repo-supported focused diagnostics. Unknown root cause alone is not ambiguous intent. Use existing lane/state declarations under `kanban-stages.md` for Kanban work and keep failed evidence truthful.

Within an authorized task, directly necessary small/localized/reviewable corrections may include pre-existing adjacent bugs or deterministic test/fixture flakiness when intended behavior is clear and goal/acceptance/safety are preserved. Outside the initial file list alone is not an approval gate. This bounded exception to refactor preservation grants neither unrelated cleanup nor [material expansion](#material-scope-changes-require-operator-approval). Record diagnosis/necessity, bounded impact, regression coverage and revalidation. Logging stays targeted/bounded/non-secret; remove incidental instrumentation or justify maintained diagnostics.

Allow one same-content retry only with evidenced transient timing/infrastructure, no contrary gate, and recorded diagnosis/count/result. Repair deterministic failures. Changed hypotheses/useful experiments/content repairs are not unchanged retries. Continue while useful evidence and a safe hypothesis remain, respecting timeouts/explicit limits, not an invented task-wide budget. Stop blind loops; escalate when evidence/safe paths end or a gate requires it. Clarify ambiguous intent/public API redesign/material growth; no-touch and saved human gates win. Never skip/quarantine tests, weaken assertions/change expectations merely to pass, suppress failures, evade credentials, use unsafe branches or bypass guardrails.

Follow [delivery-engineering's sequencing owner](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation): cheap affected checks/necessary build, early actual smoke and bounded fixes, timely final base/impact review and affected refresh, then stable-head hosted validation/checked merge. Preserve its early-hosted/artifact exceptions, layer-specific refusals and retained-input limits; no stage machine, endless main-tip chase or native/platform/artifact/saved-gate waiver.

Before publication run all new/changed tests, relevant affected/adjacent regressions, selected type/lint/build guards and current smoke. Review whole-branch/incoming-base/local/environment inputs and justify sufficiency with source/results. Full local needs recorded necessity or an independent saved obligation; uncertain integration broadens relevant coverage, not automatically every suite. Read `delivery-engineering`; sync alone does not require full rerun, and a focused diagnostic pass alone is insufficient final evidence.

Unresolved substantive targeted failures or required smoke failures block publication/merge, not authorized diagnosis/repair or a separately accepted lifecycle judgment. Preserve a failed broad run's command, tested inputs, logs and actual result; diagnose its invariant/environment. A diagnosed contention/environmental failure may coexist with later sufficient targeted publication evidence, never a fabricated full-profile pass or mandatory full retry merely to erase red history. Required hosted checks must actually succeed before merge; pending/skipped/unavailable is not green. Retain exact foreground delivery ownership through useful supported bounded observation, never bypass or blind indefinite loops.

Saved explicit full-profile/local-only/platform/build/artifact/smoke obligations bind until a legitimate owner/operator scoped update is recorded before the affected next action. Record old/new validation scope, reason, authority/source basis and original failed-run disposition in ordinary task state. A task-specific operator instruction may explicitly update Pivan-authored guidance without a magic phrase, but cannot waive runtime/protection/failed-guardrail limits. No automatic historical packet migration. Linux cannot prove macOS behavior. Genuine handoffs state actual diagnosis/results, unresolved gates and concrete next actions; completion grants no merge or abandonment.

## Repo-changing execution

For repo-changing implementation work, load `rh-gh-git` before the first git/PR batch. Fleet-ops epics additionally load `rh-gh-git-fleet`.

Execution defaults:

- Use the repo's normal feature-branch workflow.
- Refresh from `origin` before creating or reusing a feature branch; branch from the correct remote-tracked base.
- Dirty working state or unexplained local branch drift is a stop-and-resolve condition before implementation begins.
- Open/update PRs by default; local-only prep must be explicit.
- State target/base branch before the first repo edit when branch selection is material.
- Prefer `pivan-harness task-source-setup <task-path>`; derive repo names from the active epic catalog and pass `--repo <catalog-repo>` when inference is unresolved. After partial setup/refusal, inspect returned worktree/path and saved registration facts before repeating; preserve retained source aliases rather than deleting or repointing them to force success.
- In dispatcher-managed Kanban runs, after creating or reusing a source worktree, upsert its schema-v1 `repositories[]` record before the first source edit. Prefer transition-helper scalar flags for the common one-repo path: `--repo <name> --base-branch <base> --feature-branch <branch> [--deploy-target <target>]`; for one PR, add `--pr-number`, `--pr-url`, `--pr-state`, `--pr-ci`, and `--pr-task-link`. When full JSON is required, repository objects use only `name`, `baseBranch`, `featureBranch`, `deployTarget`, and `pullRequests`; each PR uses only `number`, `url`, `state`, `ci`, and `taskLink`. Keep worktree paths, SHAs, check details, and helper logs in trace/checklist/PR/task-local artifacts, not ad-hoc `kanban.json` keys. Keep every PR under that repository's `pullRequests[]`; never delimiter-pack multiple repos, branches, or PRs into one value.
- In dispatcher-managed Kanban runs, promptly record PR metadata. Choose dominant work using `kanban-stages.md`: normal validated publication/review/CI/merge belongs in Delivery; an early-feedback PR alone does not force a stage move.
- PR metadata JSON used for `--pr-json` or intermediate `gh` evidence is scratch: write it under workspace-root `tmp/<epic-id>/<task-id>/`, never directly next to root task-state files. Summarize durable PR facts in checklist/trace/kanban instead.
- For Kanban validation/repair/readiness stage choices, apply `kanban-stages.md`; operational failure or a selected QA/manual-smoke gate alone does not select a stage.
- After implementation, report repos changed, branches, targets, PRs, and validation. In dispatcher-managed Kanban runs, after merge, update each affected `repositories[].pullRequests[]` record with its merged state and final CI/check summary.
- For harness/control repo or protocol-file changes, select sufficient relevant validation and report its actual source basis, results and limitations. Ordinary delivery still requires applicable guardrails; an attributed Done judgment is not a claim they passed.

### Bounded implementation deviation

For tasks with a technical specification, the coder may deviate from proposed files, functions, pseudocode, or local design when repository evidence shows a safer, simpler, or more correct implementation and the change stays within the task goal, scope, acceptance criteria, policy gates, and safety constraints. Record minor adaptations in the next normal task-state update. Update `tech-spec.md` and task state before phase completion or handoff for a material technical-contract change within approved scope; documenting a delta is not operator approval for it. Stop for clarification before changing scope, acceptance, public behavior not already authorized, policy/safety boundaries, deploy/release authority, or another explicit human gate; follow [material-scope approval](#material-scope-changes-require-operator-approval) before affected work.

### Shared smoke/resource placement

Ordinary smoke execution reads/uses the established applicable repository/task recipe. Before establishing or materially adjusting smoke coverage, tooling or strategy, including when a recipe is missing, explicitly read `.agents/skills/smoke-testing/SKILL.md` with the read tool. Reuse usable unchanged guidance under the runtime/AGENTS rule, including selected-workspace ordered plugins; this is not a full-design reread for every run and changes no current controls, task-truth refresh, sweep or safety gates.

For every epic, use worktrees for source and tooling-resolved `task-scratch path <task> --category evidence|disposable --create` for artifacts. Compact logs, inspected captures and reproduction inputs are evidence (default seven days); rebuildable app/binary/runtime bulk needs positive disposable registration (default six hours after canonical closure). Never infer category from a name or move/adopt old data. Installation-wide periods may differ in App Settings; sweeps capture one policy and shortening may expire already-closed resources sooner. Saving settings grants no cleanup.

The verified worktree's `src-tauri/target` is the concrete managed compiler-output exception, not evidence or run-owned cleanup. Cargo validates current inputs on every launch; profile/flags/toolchain changes may rebuild. Supported commands serialize same-worktree build/smoke; never share mutable targets. Other checkout-local exceptions need concrete documentation and isolation. Routine cache allocation is not friction; evidenced producer duplication/placement defects use Step0, without intake.

Before reuse verify source including local dirty/deleted/untracked inputs, config, locked dependencies, toolchain/mode and inventory. Missing/corrupt/uncertain identity rebuilds or refuses; existence/old smoke proves nothing current. Record reuse basis and final disposition. Before close select necessary non-reconstructable failed/unknown reproduction data into evidence with truthful purpose, not an entire runtime/cache. Failure/uncertain settlement never extends disposable lifetime or certifies success. Whole-allocation holds/preserve writers are retired; genuinely proven historical markers stay unchanged and have no retention effect. Root exports/aliases remain compatible. Source `docs/task-scratch.md` owns detailed placement/recovery and the explicit-request-only clean-scratches agreement; this grants no cleanup/install or close certificate.

### Scheduler-owned worktree disposal

Pivan's scheduler exclusively owns automatic task-worktree disposal. Do not initiate task-worktree deletion, worktree removal, retention apply/sweep or broad cleanup, including after Done. Preserve worktrees/aliases through validation/delivery and report source/CI facts plus independent process decisions. Completion deletes nothing by itself. Scheduler disposal requires current canonical terminal status/Closed at, exact task/target ownership and the configured period (default six hours); missing/invalid closure retains, never first-observed grace. CI, live sessions/processes, receipts, leases, open files, locks and disposable content do not protect overdue closed-task worktrees. Reopen before expiry; resources may disappear beneath live processes. Scratch protections and separately confirmed operator manual removal remain independent.

### Worktree topology

Keep the primary workspace checkout on `main` for operational task-state sync. This is mandatory for every repo-changing task, including changes to `pivan-workspace` itself. Do not perform feature-branch implementation or create feature branches in the primary checkout.

Create/reuse app-owned worktrees with `pivan-harness task-worktree --repo <repo-name> --branch <feature-branch>` or workspace `--repo-path <absolute-primary>`. Use returned paths, not a copied default-layout inventory; consult installed `--help` for overrides. Never feature-branch in primary. `--allow-dirty-primary` permits only classified operational/task-state dirt; unexplained dirt stops.

If primary is off `main`, stop before implementation/task-state commits there; move feature work to a separate worktree.

### Pre-PR feature-branch sync

Immediately before opening or pushing any repo-changing PR, sync the feature branch with its target/base branch:

```bash
git fetch origin <base>
git merge origin/<base> --no-edit
```

For this workspace repo's harness-infra PRs, use `origin/main`; task-state files are persisted to `main` by the operational sync lane, so stale feature branches can fail harness guardrails with missing task folders. After sync, run `pivan-harness validate-harness-core` before pushing.

### Manual commit boundary

Stage only reviewed deliverables for the feature branch/PR. Do not manually commit operational task-state files (`trace.md`, `checklist.md`, `.lock`, generated `INDEX.md`/`README.md`/`epic.md` progress updates, or `kanban.json`); those belong to the operational sync/direct-main lane.

## Lock management

Refresh with `pivan-harness lock <task>/.lock` on activation, even for your existing lock. Same-owner locks may be parallel/stale, never proof of this session's active task. Switching away sweeps before lock removal; successful finalization syncs before removal. Explicit release uses the [release-lock flow](task-lifecycle.md#release-a-task-lock); foreign-owner force release requires actual operator authority. Let the helper own lock serialization.

## Task status values

Use `🟡 Not started`, `🟡 In progress`, `✅ Done`, `🔴 Blocked` or `❌ Cancelled`. Done is the attributed judgment defined above, not certification; cancelled folders remain. Historical Proposed records retain the separate non-startable boundary.

## Checklist shape

Read the packaged schema via `pivan-harness docs path checklist-schema.md` + read tool (or `docs show`), not an assumed workspace copy. Direct edits are allowed, including mixed prose/status/checkbox updates. For checkbox batches:

```bash
pivan-harness checklist list <file>
pivan-harness checklist check <file> <phase-label>/<item> ...
pivan-harness checklist verify <file>
```

Use fresh `list` addresses: phase labels, 1-based checkbox positions including parents/nesting; a parent check never completes children. `check` changes selected pending items only, idempotently; inspect current file/list after failure before retry. It does not maintain Notes/status/trace/lanes/progress or authorize Done. Verification is required after every edit, read-only and structural, not engineering certification. Perform the [state sweep](task-state.md) for bookkeeping/close duties. Missing list/check supports direct edits + verify, not installed patches; full CLI mechanics live in source `docs/pivan-harness-cli.md`.

## Friction capture and task completion

Use task-state Step 0 for record-only friction qualification; it grants no ticket, improvement stop or unrelated work. Close only under actual lifecycle authority/selected gates and [delivery-before-completion policy](#delivery-before-agent-completion). Never fabricate success.

Read lifecycle [close judgment](task-lifecycle.md#close-judgment-and-independent-obligations) + [ceremony](task-lifecycle.md#close-ceremony). Sweep, then use `task-finalize --close-authorized` for the exact task; it owns attributed Done, not certification. Preserve target/write/ownership checks and report partial effects. Installed refusals are limitations, not permission to patch/bypass/manufacture evidence.
