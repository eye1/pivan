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

A genuine prior read can satisfy skill/helper prereads while the applicable content remains usable and unchanged in current context. Ordinary replies, handoffs, replay and actual Resume are not themselves reread triggers. Compaction/restoration alone establishes neither retention nor loss; read required missing, truncated, summary-only, changed or freshness-uncertain guidance before its next use. Follow the runtime/AGENTS reuse rule, including changed generation and selected-workspace registry/ordered plugin provenance. Preserve first-use and conditional safety reads; do not fabricate read events. This applies to helper-read instructions below, not mutable task truth: activation/Resume still refreshes current task/control state, and reusing sweep instructions never skips executing the sweep.

## Helper refs — read on demand

- `kanban-stages.md` — read for Kanban-aware planning/Create/spec-writing, execution/Resume and review/readiness versus delivery; owns stage meaning, wire mapping and supported writer usage. Non-Kanban work does not load it or invent a record.
- `task-state.md` — mandatory state sweep, friction scan, checklist sync, optional terminal inspection, generated progress sync.
- `task-lifecycle.md` — task creation, next iteration, close ceremony, release ceremony, and close preconditions.
- `e0001-proposals.md` — legacy-only Proposed inspection/recovery; never new publication.

## Task command choice

Once at the beginning of each new Pivan LLM working session (including guided creation and task execution), run and inspect `pivan-harness --help` before selecting operational harness commands. Do not repeat initial orientation for ordinary turns, task switches or Resume of that session; compaction alone is not a rerun trigger. Command listing grants no execution authority and replaces no guidance reads or gates. Failed/unavailable help must retain its actual error and use existing affected-action blocker routing, not guessed commands or runtime installation/patching.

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
6. If the task references shared artifacts, inspect the epic-level `content/` folder for relevant references.
7. Print a brief current-state summary, then execute the next unfinished checklist/plan item unless a real gate blocks.

### Ordinary intake and legacy Proposed safety

All new tasks, including explicit improvement/friction-scan intake in E0001, use the normal complete `🟡 Not started` creation workflow in `task-lifecycle.md`. No new Proposed status, mandatory layer/cost tables, calculator or joint approval ceremony applies. Implementation sweeps are record-only, not intake.

Existing `🔵 Proposed` tasks remain non-startable, including creating/finalized or apparently complete records. Do not activate/lock, approve, finalize or convert them automatically. For an explicitly requested legacy inspection/recovery, read `e0001-proposals.md` and preserve their saved approval requirements. Removal of new publication waives no historical gate.

## Active execution rhythm

Task-state upkeep is part of execution, not end-of-session cleanup.

After any meaningful change or discovery, update task state before the next major tool batch. Meaningful means durable state a later session needs:

**Filesystem search boundary:** obey AGENTS.md's Pi access boundary. Use only exact control-workspace/repo/worktree/scratch roots resolved from task state, `repos.md` or `task-worktree`. Ask rather than scanning ancestors; broad home/Library/privacy roots can prompt macOS access.

**Output budget:** scope searches; start with counts/file lists, locate sections/symbols, then use read offsets/limits. Load `bash-cli` for broad searches and cap rows **and** line width (`head` alone is insufficient). Save full validation/CI/debug logs in scratch/artifacts and show actionable excerpts. Full output is allowed when genuinely needed, intentionally bounded.

**Bash/CLI construction:** quote paths/arguments; use read, a single-quoted here-doc or scratch script for rich text. Load `bash-cli` before non-trivial pipelines, inline/generated scripts or composition retries.

- File, validation, repo/PR/branch, plan/scope or phase changes.
- Learning, risks/blockers/gotchas, or operator corrections that change the approach.

Whenever editing `checklist.md` or `kanban.json`, explicitly declare or reaffirm `Lane/state: <lane> / <state>. Next action: <action>` in checklist Notes and the trace delta. Use the existing lane writer for an actual Kanban record, including same-lane reaffirmation. Keep declarations frequent after meaningful work; no percentage or worker status may replace an explicit lane. A lane grants no launch, merge, delete or close permission. Missing declarations need an actionable warning, not a checkpoint/evidence/recovery protocol. Non-Kanban bookkeeping must not create scheduler metadata.

Minimum sync expectation:

- `trace.md` — concise deltas: outcome/decision, current state, validation, next step.
- `friction.md` — only evidenced avoidable harness/process drag with a plausible reusable remedy, qualified under Step 0; ordinary task events stay in trace/checklist.
- `checklist.md` — current phase work, status, blockers, outputs and Notes next action. Legacy What's left sections are inert; do not create or synchronize them. Progress derives from status and eligible phase leaves; never maintain percentage metadata or bars. `[-]` cancels that item only, with independently eligible children. Historical narrative belongs in `trace.md`.
- `tech-spec.md` — for applicable implementation tasks, update before phase completion or handoff when repository evidence materially changes the technical contract; minor local adaptations can wait for the next normal task-state update.
- `plan.md` — update only when the intended approach or scope materially changes.

After completing a named phase, mark its completed body items `[x]`, then run `pivan-harness checklist verify <path>`. Do not proceed with unchecked items from a completed phase.

Run the task-state sweep at natural breakpoints: before switching tasks, before ending a session, after significant plan/scope decisions, and as the first step of task close. Read `task-state.md` when executing the sweep.

## Ticket boundary for operational actions

Start with repository change: AGENTS.md requires an existing/new task for any tracked change, regardless of size; bookkeeping does not recursively require another. A new repository report or source edit needs a task, as do a release/tag, manual deploy or production mutation, public-visibility decision, protected-branch exception, failed-guardrail bypass or durable deliverable/evidence.

Mirroring an unchanged accepted RFC to an already authorized unlisted Gist needs no new task. Bounded read-only production inspection and a mechanical runbook restart need no new task when they add no content, policy/approval/safety gate or durable evidence requirement.

If inspection grows into tracked changes, a persistent report, multi-step implementation research or another durable deliverable, establish its owning task first. Harness improvements require approved E0001 work; do not implement them inline.

## Unified run contract

The active run contract plus task/epic/repo policy controls execution. Record autonomy, selected HITL gates, forbidden actions, evidence and terminalization rules. HITL gates cover QA/manual smoke, Review/PR before merge, lifecycle close, deploy/release and custom gates. With none selected, execute end-to-end unless a real blocker/gate remains.

Under A3, an ordinary clean/green PR merge and the repository's configured push-triggered CI/CD may proceed when no applicable Review/PR or deploy/release HITL gate, explicit task/repo prohibition, or safe-auto-merge exclusion exists. Sufficient targeted local validation/current smoke gates PR publication, not completed hosted CI or a default full local suite. Repository CI owns job applicability and conditional N/A; authoritative target-branch protection/inherited requirements own required contexts and producing apps. Pivan observes actual exact-current-head/current-attempt required results and check/source identity before checked foreground merge. It does not reconstruct applicability with a packaged classifier, workflow inventory or content fingerprints. Empty, unavailable, incomplete or unknown requirements refuse with the repository protection owner/setup action; pending/skipped/neutral required results are not success. Configure remote requirements only under actual scoped approval. CI-definition review remains essential; independent history/alarm coverage policy stays separate. This narrow path is not a manual deploy/release operation or protected-branch bypass; record bounded PR/check evidence. Keep authorized foreground ownership through feature CI, checked merge, provider confirmation and ordinary completion. Use `pivan-harness task-ci-wait --repository <owner/name> --pr <n> --head <full-sha> --base <branch>`: observation-only, default 300-second bound and 30-second cadence with a final bounded observation. A progressing pending timeout permits another useful bounded invocation, not a task-wide attempt cap, operator-action requirement or mandatory session end. Diagnose failures, stalls and provider/auth/unknown-scope errors rather than blindly looping. Post-merge main CI stays registered asynchronous monitoring, not an ordinary close wait.

Unattended merging is retired: no new handoff/grant, background executor or timeout fallback. `task-merge inspect` and genuinely authorized legacy `revoke` remain compatibility-only. Strict v1/v2 records/history stay readable and inert; marked/in-flight/unknown effects require provider observation, never replay or a rollback claim. An already-issued external request or old installed participant may still finish an effect; coordinated adoption is separate authority. Preserve actual refusals/ownership and never patch installed files. Changed head/base requires revalidation; base-tip advance alone does not. See source `docs/monitoring-workflows.md#exact-revocable-unattended-merge-t1230`.

Action-specific stops remain: saved legacy proposal approval requirements; selected HITL/hosted-CI gates and explicit no-deploy policy; out-of-scope manual deploy/rerun/release, production/database/SSH mutations or fleet rollout/reprovision; known failed required CI/guardrails before merge or under explicit hosted gating; independent failed guardrails; unregistered pending evidence; unregistered hosted failures; open PRs with real protection/review or stalled/unknown delivery gates; conflicts; protected-branch bypass/direct-push requests; unsafe branch state; missing credentials/network; failures requiring an operator scope/safety decision; and unclear scope. Apply each restriction to its affected action, not to all work. Failed tests, an open PR, absent merge approval and past worker failure do not prohibit explicitly authorized analysis, repair or exact-session Resume. No repair keyword, bypass flag or new consent ceremony is needed. Preserve adverse facts; never clear metadata or claim success to obtain continuation. Real target/write/worker exclusion, current Stop/Pause and external constraints still bind. Automatic launch limits do not become a lifetime attempt budget for explicit work. Refusals name the affected action, owner/reason, unaffected safe work and supported resolution.

Task lifecycle, engineering judgment, worker outcome and provider facts are independent. Completion capability belongs to the operator or authorized session, not a terminal verifier; agent use must follow [Delivery before agent completion](#delivery-before-agent-completion). Preserve actual failures, monitoring enrollment, open PRs and unfinished work with their disposition; Done never certifies or rewrites them. Optional evidence/readiness reports may aid judgment but neither their presence, validity, age nor wording grants or vetoes completion. The delivery/start restrictions above still govern those actions, not a second lifecycle trial. A failed required check before merge is not waived; completion grants no merge, successor, repair, deploy or cleanup authority. Unattended merging is retired; legacy controls convey history only. Start/Resume retains native exclusive claims and exact transcript identity; uncertain launches require reconciliation, never blind replay. Resume rereads current controls rather than restoring old prompt choices. Current operator changes apply to subsequent affected effects; unchanged controls and original worker/provider observations remain retained. Source delivery does not install these capabilities; report an older participant's refusal without patching it.

### Delivery before agent completion

Before ordinary agent completion of repository work, confirm **every PR required for the agreed delivery is merged**, using bounded current provider facts rather than cached Kanban labels, and finish remaining agreed work under actual close authority and saved gates. One merged PR does not finish a multi-PR/repository task. Open, failed, refused, unknown or closed-unmerged delivery remains unfinished. Local passes, publication and structural `close-eligible` are not delivery confirmation. Do not check off pending merge work.

A session ending is not task completion. Retain foreground ownership through progressing bounded feature-CI waits, checked merge and provider confirmation, then finish agreed work and ordinary finalization. Pending timeout alone is not a session-end or approval gate. Real interruption, stall, failure or action gate retains an unfinished Review/PR task with exact PR/head/check facts, owner and next action. No automatic closer or background fallback is introduced; later exact-task Resume refreshes current controls.

**Only the operator may explicitly accept completion with this particular unfinished delivery.** Record the genuine decision/source, remaining obligations and their disposition in ordinary task state; preserve adverse observations and monitoring. The agent cannot self-accept this exception or infer it from A3, Start/autostart, no HITL gates, end-to-end instructions, runner acknowledgment, actor-name attribution or silence. No magic consent phrase, schema, rationale parser or new approval ceremony is required.

Legitimate docs/research/operational/local-only tasks with no PR-bearing deliverable assess their agreed outputs without inventing a PR; tracked docs changes still follow their actual PR policy. Explicit release/deploy deliverables remain binding. For ordinary repository engineering, merge is the milestone, not installed/released proof or a requirement to wait for post-merge main CI. Publication still permits pending hosted CI on sufficient local evidence; exact-head required hosted success still gates merge. Post-merge monitoring remains asynchronous.

This is agent policy, not runtime PR-state admission: attributed finalization capability, optional structural reports and operator authority remain unchanged. Done certifies no test/worker/provider result and grants no merge/start/deploy/cleanup authority. Preserve Stop/Pause, native ownership and independent safety/human gates; no historical completion rewrite or automatic closer follows.

### Material scope changes require operator approval

At consequential design choices or cumulative discoveries, compare the whole proposed outcome with the approved baseline in plan/checklist/spec—not each local step in isolation. Material changes include goal/acceptance, user workflow or operator burden, architecture/responsibility boundaries, background/lifecycle behavior, safety/permissions, or disproportionate effort and review/reversal risk. Several individually reasonable choices can cumulatively cross that boundary: finite internal batches do not justify turning simple setup into many manual Continue cycles. Judge the outcome, not universal file/line/call/time thresholds; no per-turn reread or approval ritual is required.

Before implementing affected material expansion, stop that work and present a proportionate operator-facing decision: approved baseline → proposed delta, why it is needed, practical workflow/effort/risk implications, the minimal in-scope option versus expansion or deferral, and exactly which delta needs approval. Use existing operator-input/questionnaire transport and, for Kanban, the existing needs-operator transition. A lane records the stop, not consent. Safe separable work inside the original contract may continue.

Wait for genuine operator approval of that specific delta. Silence, denial, ambiguous consent, a self-authored plan/spec update, A3/no selected HITL gates, Start/Resume or approval of the original goal do not authorize expansion. Narrow permission (for example, extending a smoke bridge) covers only that named work, not a broader product/architecture change. Record accepted scope and its actual consent in existing plan/spec/state/trace as applicable; proceed only within that approved delta. A changed proposal or later material expansion needs a new scoped decision. Current Stop/Pause, ownership and independent safety/human gates still bind; no approval here grants a bypass, launch, merge or deploy/release effect.

Small localized task-needed adaptations, supporting validation and clear necessary repairs remain autonomous under the sections below when approved intent/outcome and gates are preserved. Internal paging/batch tuning invisible to users, local file/function substitutions and already-required cancellation/data preservation are not automatically material changes. Neither an unplanned file nor an ordinary failing test is itself an approval gate. Repair authority cannot smuggle ambiguous product intent, public/API redesign, new user burden or material architecture/permission changes into scope.

### Diagnosis and bounded necessary repair

Local validation/smoke failures are delivery gates, not automatic stops to authorized diagnosis or eligible repair, in standalone tasks as well as chains. Before asking the operator to begin routine debugging, retain command/scenario, tested head, original logs and applicable inspected screenshot/DOM evidence. Isolate the failing surface/environment, form a bounded hypothesis and gather useful diagnostics through the repo-supported focused path. Unknown root cause alone is not ambiguous product intent. Use existing lane/state declarations under `kanban-stages.md` for Kanban work and keep failed evidence truthful.

For an already authorized task, permit small, localized, reviewable corrections directly necessary to implement or reliably validate its approved behavior, including pre-existing adjacent bugs or deterministic test/fixture flakiness, when intended behavior is clear and task goal/acceptance and safety boundaries are preserved. Outside the initial file list alone is not an approval gate. This is a bounded exception to generic refactor behavior preservation, not unrelated cleanup or an exception to [material-scope approval](#material-scope-changes-require-operator-approval). Record diagnosis, necessity rationale, bounded impact, regression coverage and revalidation. Logging must be targeted, bounded and non-secret; remove incidental instrumentation or justify maintained diagnostics before delivery.

One same-content retry requires evidence of a transient timing/infrastructure condition, no contrary gate, and recorded diagnosis/retry count/result. Repair deterministic failures instead of rerunning to green. Changed hypotheses, useful diagnostic experiments and changed-content repairs are not unchanged retries. Continue while useful new evidence and a safe next hypothesis remain; preserve technical timeouts and explicit limits, without a new task-wide attempt budget. Stop unchanged rerun loops; escalate when no useful new evidence or safe path remains or a real gate requires it. Ask before ambiguous intended behavior, public/API redesign or material scope growth. Explicit no-touch exclusions and saved task/epic/repo human gates still win. Never skip/quarantine tests, weaken assertions or change expectations merely to pass, suppress failure, work around credentials, use unsafe branches or bypass failed guardrails.

During iteration prefer cheap affected checks plus necessary build → early actual risk-selected behavior smoke → bounded fixes and affected checks/smoke until stable. At the timely final delivery point integrate/review base impact and refresh affected evidence; aim for final required hosted validation on the stable current PR head. Follow [delivery-engineering's sequencing owner](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation), including legitimate early-hosted/artifact exceptions, layer-specific refusals, retained-input limits and no endless main-tip chase. This is a preference, not a stage machine or waiver of native/platform/artifact/saved gates.

Before PR publication, run all new/changed tests, relevant affected/adjacent regressions, impact-selected type/lint/build guards and current applicable smoke. Review whole-branch/incoming-base/local/environment inputs; justify sufficiency with actual source/results. Sufficient targeted local evidence permits push/PR creation/update while hosted CI is pending; no default full local or completed hosted replacement barrier. Full local needs a concrete recorded necessity or an independently applicable saved obligation. Uncertain integration broadens relevant coverage, not automatically every suite. Read `delivery-engineering`; synchronization alone does not require a full rerun, and focused diagnostic success alone is not sufficient final evidence.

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

All epics, including Pivan itself, use the same contract: keep source/edits in worktrees; let compatible tooling resolve `task-scratch path <task> --category evidence|disposable --create`. Root exports/source aliases stay compatible. Compact logs, inspected captures and reproduction inputs belong in evidence (default seven days); rebuildable app/binary/staging/runtime bulk belongs in positively registered disposable storage (default six hours after canonical closure). App Settings may configure these installation-wide periods independently; each ordinary sweep captures one policy. Shortening can expire already-closed resources sooner; saving is not cleanup authority. Never infer classification from a name or move/adopt old data. Toolchain-required checkout-local caches need a concrete documented exception and isolated worktree ownership, not a blanket exemption.

Pivan's managed validation/build/smoke shares the verified source worktree's `src-tauri/target`: a concrete compiler-output exception, not scratch evidence or run-owned cleanup. Cargo must validate current inputs on every launch; different flags/profiles/toolchains may rebuild. Supported commands serialize against a running same-worktree smoke; use another worktree rather than sharing mutable targets. Runtime fixtures and compact evidence keep their existing scratch categories. Capture evidenced avoidable producer duplication/recompilation or placement failures through task-state Step 0, not routine cache allocation or automatic intake.

Inspect existing artifact identity/source (including dirty/untracked/deleted inputs), config/locked dependencies/toolchain/mode and inventory before reuse. Missing, corrupt or uncertain identity rebuilds/refuses; existence and an old smoke pass are not current evidence. Record reuse/rebuild basis and final resource disposition without weakening coverage. Deliberately select necessary failed/unknown non-reconstructable reproduction data into evidence with truthful purpose before closure; do not copy a whole runtime/cache. Failure or uncertain settlement never changes the allocation's configured disposable lifetime (default six hours) or certifies success. Whole-allocation recovery holds/preserve writers are retired; exact historical markers under full genuine disposable proof have no retention effect and remain unchanged on reads. Original errors and settlement facts remain truthful; no new close certificate or preservation state is implied. Details and temporary explicit-request-only clean-scratches agreement: source `docs/task-scratch.md`; no live cleanup/install authority is implied.

### Scheduler-owned worktree disposal

Pivan's scheduler exclusively owns automatic task-worktree disposal. Do not initiate task-worktree deletion: never invoke worktree removal, retention apply/sweep or broad filesystem deletion for cleanup, including after Done. Create/use worktrees and report source/worktree/CI facts and independent process keep/stop decisions only. Preserve recorded worktrees/aliases while validation/delivery remains. Completion itself does not delete them; the scheduler revalidates current canonical terminal status/Closed at and exact task/target ownership before disposal after the configured worktree period (default six hours), independent of CI and activity. Missing or invalid closure evidence retains resources; no first-observed grace supplies age. Retained/live sessions, receipts, shared participant leases, cwd/open files, task/Git locks and disposable content do not protect an overdue closed-task worktree; it may disappear beneath live processes. Reopen before the boundary to protect it. Scratch and confirmed manual removal retain their independent protections. The separate confirmed operator manual-removal UI remains independent.

### Worktree topology

Keep the primary workspace checkout on `main` for operational task-state sync. This is mandatory for every repo-changing task, including changes to `pivan-workspace` itself. Do not perform feature-branch implementation or create feature branches in the primary checkout.

Create/reuse app-owned worktrees with `pivan-harness task-worktree --repo <repo-name> --branch <feature-branch>` (catalog clone), or `--repo-path <absolute-primary-workspace-checkout>` for workspace implementation. Default: `~/Library/Application Support/com.pivan.app/worktrees/<repo>/<task-or-branch>`; overrides: `PIVAN_WORKTREE_ROOT`/`--root`. The helper normalizes segments collision-safely, creates markers before content and passes absolute paths to Git. Never create a branch in the primary workspace. `--allow-dirty-primary` permits only classified operational/task-state dirt; unexplained dirt stops.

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

Lock path: `epics/E000N-<epic>/TNNNN-slug/.lock`

Use:

```bash
pivan-harness lock <path> [--force]
```

`.lock` format:

```json
{
  "owner": "<git config user.name>",
  "started": "2026-04-14T12:00:00Z"
}
```

Events:

| Event                                 | Action                                                |
| ------------------------------------- | ----------------------------------------------------- |
| Activate task                         | Run `pivan-harness lock <task>/.lock`                 |
| Switch away from explicit active task | Run task-state sweep, then delete that task's `.lock` |
| Task finalized done                   | Finalizer removes `.lock` after successful sync       |

Same-owner locks may be parallel/stale; they do not identify this session's active task.

## Task status values

| Status           | Meaning                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| `🟡 Not started` | Created but not activated                                                                            |
| `🟡 In progress` | Actively being executed                                                                              |
| `✅ Done`        | Explicit operator/authorized-session completion judgment; not a test, worker or provider certificate |
| `🔴 Blocked`     | Cannot proceed because a dependency is unresolved                                                    |
| `❌ Cancelled`   | Explicitly cancelled; folder preserved                                                               |

## Checklist shape

Checklists follow the packaged canonical reference. Run `pivan-harness docs path checklist-schema.md`, then read the returned absolute path with the read tool (or use `pivan-harness docs show checklist-schema.md`). Do not assume a workspace-local docs copy. For straightforward checkbox-only completion, inspect current addresses with `list`, then complete a batch with `check`:

```bash
pivan-harness checklist list <file>
pivan-harness checklist check <file> 2/2 2/3
```

Phase tokens are heading labels, not ordinals; item positions are 1-based checkbox positions within that phase, including nested items and parents. Addresses belong to the current snapshot: inspect `list` before selecting. Checking a parent does not complete its children. `check` changes only selected pending states; already-completed selections are idempotent. On failure, inspect the file/list before retrying. See the packaged checklist reference for shape and the source `docs/pivan-harness-cli.md` for the full CLI contract.

Direct edits remain allowed, including mixed prose/status/checkbox updates when simpler. If installed tooling lacks list/check, use direct edits plus verification; do not patch the installation. `check` does not update Notes/status, append trace, declare lanes, sync progress or authorize Done; checkbox completion alone never replaces existing state-sweep and close obligations. After every checklist change, including `check`, run:

```bash
pivan-harness checklist verify <path>
```

The verifier checks format/readiness only and never writes.

## Friction capture and task completion

Read `task-state.md` Step 0 to qualify candidate signals before record-only capture in task-local `friction.md`. Operator input, retries and historical labels alone are not friction. Severity and recurrence never turn a sweep into ticket publication or an improvement-approval stop; continue the authorized task. Explicit intake is separate.

Complete only on explicit operator judgment or lifecycle-close authority in the active session contract, subject to [Delivery before agent completion](#delivery-before-agent-completion). Finish agreed delivery and assess sufficient validation; only explicit operator acceptance permits unfinished delivery, with its genuine decision/source, remaining work and disposition recorded. Never mark those facts successful to obtain Done. A selected lifecycle-close human gate still needs its actual approval; merge/deploy/start gates govern their own actions.

Read `task-lifecycle.md`: sweep first, then use the canonical `task-finalize --close-authorized` operation for the exact task. It attributes the judgment and owns Done; no mandatory report, verifier verdict, merged PR or `succeeded` worker is its certificate. Target/write ownership and supported-state checks remain, and partial effects must be reported. Use matching runtime/guidance; an older installed refusal is a limitation to report, not permission to patch installed files, manufacture evidence or bypass it.
