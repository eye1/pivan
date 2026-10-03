---
name: rh-task
description: >
  Pivan task lifecycle and task-state operating guide. TRIGGER when: the user
  asks to list, activate, create, iterate, release, persist, verify, close, or
  switch Pivan tasks; a dispatcher/Kanban prompt provides a task path; a
  task-state sweep is required; checklist/trace/plan files need updating;
  repo-changing task execution needs branch/worktree/PR policy; or an E0001
  harness-improvement proposal gate is encountered. Keep this skill hot for the
  core task workflow and read helper refs only for the subflow in scope.
---

# rh-task — Pivan task workflow

Task truth is root `plan.md`, `trace.md`, `checklist.md`, applicable `tech-spec.md`, and `friction.md` when findings exist. Read to resume; write to persist. This replaces the former task commands.

## Helper refs — read on demand

- `task-state.md` — mandatory state sweep, friction scan, checklist sync, terminal verifier, generated progress sync.
- `task-lifecycle.md` — task creation, next iteration, close ceremony, release ceremony, and close preconditions.
- `e0001-proposals.md` — E0001 proposed-stub shape and cost-script rules when the task-state scan surfaces a harness-scope finding.

## Clean-code preread before implementation

Before the first source/test/script/schema/build/config/packaged-behavior implementation or refactoring edit, explicitly read `.agents/skills/clean-code/SKILL.md` with the read tool. Docs/research/bounded mechanical work is exempt until it grows into implementation.

## Task selection and activation

**Known task path fast path:** use an exact supplied `epics/E000N-<epic>/TNNNN-slug/` directly for locking/reads. Read `INDEX.md` only for listing/creation, ambiguous selectors, or progress sync/verification that requires it—not to rediscover a known task.

**Argument resolution:** bare number → zero-pad + `T` prefix. Full `TNNNN` is used as-is. Cross-epic forms like `E000N/TNNNN` or `TNNNN in epic N` first resolve the epic through the epic workflow.

Activation steps:

1. Resolve any explicit previous active task for this session. Before switching away, run the task-state sweep for that task and then delete that task's `.lock`. Do not infer the previous active task from same-owner locks alone.
2. Find `TNNNN-*/` within the active epic, unless the exact task path is already known.
3. Lock the task with `pivan-harness lock <task>/.lock`. Do not skip this even if the lock appears to be yours; the script refreshes timestamp state.
4. Read root task state. For repo-changing implementation tasks with an applicable `tech-spec.md`, read `checklist.md` plus `tech-spec.md` as the primary coder execution packet; on resume also read the latest relevant `trace.md` delta. Open `plan.md` and broader repo docs on demand when the packet references them or a decision requires omitted rationale/constraints. If no technical specification exists because the task is exempt or predates the procedure, read the existing `checklist.md`/`plan.md`/`trace.md` path.
5. If `epics/E000N-<epic>/repos.md` exists, read it in full. It is the per-epic repo router.
6. If the task references shared artifacts, inspect the epic-level `content/` folder for relevant references.
7. Print a brief current-state summary, then execute the next unfinished checklist/plan item unless a real gate blocks.

### E0001 activation gate

E0001 has two distinct creation paths:

- **Operator-initiated task** — the operator explicitly asks to create a harness-improvement task. The creation contract is the approval: `plan.md` must include a **Target layer** table and a best-effort preliminary **Cost estimate**. Once both are present, finalize as `🟡 Not started` (`**Task creation state:** finalized`). No separate `🔵 Proposed` activation gate remains. Implementation later recomputes the final script-backed cost from actual deltas with `pivan-harness calc-proposal-cost`.
- **Auto friction-scan proposal** — the task-state sweep surfaces a harness-scope finding. Create a `🔵 Proposed` stub and stop. Present the **Target layer** and **Cost estimate** from `plan.md` together. Treat `pivan-harness calc-proposal-cost` output as source of truth; do not recompute manually. If structured inputs are missing, say cost is unavailable pending script input. Do not lock or execute until the operator confirms both layer and cost in one response.

If an E0001 task status is `🟡 Not started`, it is operator-created/finalized rather than a proposed stub. No approval gate remains: lock it, update status to `🟡 In progress`, then continue.

## Active execution rhythm

Task-state upkeep is part of execution, not end-of-session cleanup.

After any meaningful change or discovery, update task state before the next major tool batch. Meaningful means durable state a later session needs:

**Filesystem search boundary:** obey AGENTS.md's Pi access boundary. Use only exact control-workspace/repo/worktree/scratch roots resolved from task state, `repos.md` or `task-worktree`. Ask rather than scanning ancestors; broad home/Library/privacy roots can prompt macOS access.

**Output budget:** scope searches; start with counts/file lists, locate sections/symbols, then use read offsets/limits. Load `bash-cli` for broad searches and cap rows **and** line width (`head` alone is insufficient). Save full validation/CI/debug logs in scratch/artifacts and show actionable excerpts. Full output is allowed when genuinely needed, intentionally bounded.

**Bash/CLI construction:** quote paths/arguments; use read, a single-quoted here-doc or scratch script for rich text. Load `bash-cli` before non-trivial pipelines, inline/generated scripts or composition retries.

- File, validation, repo/PR/branch, plan/scope or phase changes.
- Learning, risks/blockers/gotchas, or operator corrections that change the approach.

Minimum sync expectation:

- `trace.md` — concise deltas: outcome/decision, current state, validation, next step.
- `friction.md` — retrospective friction/learning findings only, created/updated when Step 0 finds something to record.
- `checklist.md` — current `## 👉 What's left`, phase rows, status, blockers and outputs. Progress derives from status and eligible phase leaves; never maintain percentage metadata or bars. `[-]` cancels that item only, with independently eligible children. Historical narrative belongs in `trace.md`.
- `tech-spec.md` — for applicable implementation tasks, update before phase completion or handoff when repository evidence materially changes the technical contract; minor local adaptations can wait for the next normal task-state update.
- `plan.md` — update only when the intended approach or scope materially changes.

After completing a named phase, mark all matching phase checklist items `[x]`, then run `pivan-harness checklist verify <path>`. Do not proceed with unchecked items from a completed phase.

Run the task-state sweep at natural breakpoints: before switching tasks, before ending a session, after significant plan/scope decisions, and as the first step of task close. Read `task-state.md` when executing the sweep.

## Ticket boundary for operational actions

Start with repository change: AGENTS.md requires an existing/new task for any tracked change, regardless of size; bookkeeping does not recursively require another. A new repository report or source edit needs a task, as do a release/tag, manual deploy or production mutation, public-visibility decision, protected-branch exception, failed-guardrail bypass or durable deliverable/evidence.

Mirroring an unchanged accepted RFC to an already authorized unlisted Gist needs no new task. Bounded read-only production inspection and a mechanical runbook restart need no new task when they add no content, policy/approval/safety gate or durable evidence requirement.

If inspection grows into tracked changes, a persistent report, multi-step implementation research or another durable deliverable, establish its owning task first. Harness improvements require approved E0001 work; do not implement them inline.

## Unified run contract

The active run contract plus task/epic/repo policy controls execution. Record autonomy, selected HITL gates, forbidden actions, evidence and terminalization rules. HITL gates cover QA/manual smoke, Review/PR before merge, lifecycle close, deploy/release and custom gates. With none selected, execute end-to-end unless a real blocker/gate remains.

Under A3, an ordinary clean/green PR merge and the repository's configured push-triggered CI/CD may proceed when no applicable Review/PR or deploy/release HITL gate, explicit task/repo prohibition, or safe-auto-merge exclusion exists. Local CI/build is the default LLM task-flow gate unless structured task/epic policy explicitly opts into hosted-CI gating. This narrow path is not a manual deploy/release operation or protected-branch bypass; record bounded PR/check evidence. Do not wait, sleep, watch, or repeatedly poll solely for hosted remote CI completion after local validation/smoke, PR state is known, and registered task-linked remote CI is Pivan asynchronous hygiene. If an ordinary protected merge is refused only because required hosted checks are still pending, route to runner-owned merge pending rather than `Needs operator` or a Pi wait loop.

Hard stops remain: E0001 proposal approval; selected HITL/hosted-CI gates and explicit no-deploy policy; out-of-scope manual deploy/rerun/release, production/database/SSH mutations or fleet rollout/reprovision; known failed required CI/guardrails; unregistered pending evidence; open PRs without runner ownership; conflicts; protected-branch bypass/direct-push requests; unsafe branch state; missing credentials/network; validation/CI/smoke failures outside authorized bounded local recovery; and unclear scope. Resolve only through applicable policy/explicit operator approval.

## Repo-changing execution

For repo-changing implementation work, load `rh-gh-git` before the first git/PR batch. Fleet-ops epics additionally load `rh-gh-git-fleet`.

Execution defaults:

- Use the repo's normal feature-branch workflow.
- Refresh from `origin` before creating or reusing a feature branch; branch from the correct remote-tracked base.
- Dirty working state or unexplained local branch drift is a stop-and-resolve condition before implementation begins.
- Open/update PRs by default; local-only prep must be explicit.
- State target/base branch before the first repo edit when branch selection is material.
- In dispatcher-managed Kanban runs, after creating or reusing a source worktree, upsert its schema-v1 `repositories[]` record before the first source edit. Prefer transition-helper scalar flags for the common one-repo path: `--repo <name> --base-branch <base> --feature-branch <branch> [--deploy-target <target>]`; for one PR, add `--pr-number`, `--pr-url`, `--pr-state`, `--pr-ci`, and `--pr-task-link`. When full JSON is required, repository objects use only `name`, `baseBranch`, `featureBranch`, `deployTarget`, and `pullRequests`; each PR uses only `number`, `url`, `state`, `ci`, and `taskLink`. Keep worktree paths, SHAs, check details, and helper logs in trace/checklist/PR/task-local artifacts, not ad-hoc `kanban.json` keys. Keep every PR under that repository's `pullRequests[]`; never delimiter-pack multiple repos, branches, or PRs into one value.
- In dispatcher-managed Kanban runs, after opening or updating a task PR, promptly transition Kanban to Review/PR with PR metadata recorded; do not leave an open PR in Implementation except transiently within the same tool batch.
- PR metadata JSON used for `--pr-json` or intermediate `gh` evidence is scratch: write it under workspace-root `tmp/<epic-id>/<task-id>/`, never directly next to root task-state files. Summarize durable PR facts in checklist/trace/kanban instead.
- Use QA when validation/smoke is the durable current state, a selected QA/manual-smoke gate exists, or validation/smoke fails and needs visible routing. Avoid artificial QA churn for instantaneous local validation with no durable wait, gate, or failure.
- After implementation, report repos changed, branches, targets, PRs, and validation. In dispatcher-managed Kanban runs, after merge, update each affected `repositories[].pullRequests[]` record with its merged state and final CI/check summary.
- For harness/control repo or protocol-file changes, completion evidence must include relevant harness CI/guardrails green on the PR head or merged commit unless an explicit operator-approved bypass is recorded.

### Bounded local validation recovery

Failed local validation blocks delivery, not authorized bounded diagnosis/repair. Preserve original command/repo/head/profile/log; use the repository-supported isolated focused path. 3 corrective attempts or 3600 seconds are advisory reassessment checkpoints for new progress-aware episodes, not automatic stops. At either checkpoint and every subsequent continuation, review original/current evidence, observable progress, necessity/bounded impact and a finite next action. A distinct necessary fourth repair or older progressing episode may continue under existing task authority. Explicit hard limits, narrower task restrictions and legacy saved budgets remain binding; never silently relabel them as advisory. The agent owns bounded repair judgment: interpret actual logs, explain diagnosis and necessary correction in normal trace/checklist state, and choose a credible finite next step with bounded impact and correct test coverage. There is no retry-permission ledger, failure-set elimination rule or checker verdict. Preserve actual failed/incomplete history; an interrupted run is incomplete, not a re-observed named failure or pass. Do not reset history for a new failure, head or Resume; renamed failures or unrelated green checks do not establish progress. Preserve finite per-command deadlines, interruption truth and owned cleanup; do not kill a progressing final profile merely for crossing an advisory checkpoint. Use supported resource controls without changing test selection/assertions.

Within task authority, necessary localized source/test/fixture repairs with clear intended behavior need no extra permission solely because unplanned; record necessity, bounded impact and regression proof. This prospective guidance does not retroactively override restricted task contracts. Never skip/quarantine tests, weaken assertions, change expected output merely to pass, pad test timeouts or retry blindly. Stop for exhausted explicit hard limits, no progress, no credible bounded next action, genuinely stuck work, ambiguous/unsafe causes, public/API redesign, material scope growth, another member's work, destructive cleanup, credentials/security/production decisions and selected human gates. Full required validation must pass on the final synchronized head after repairs; focused/stale/partial evidence never substitutes. No hosted-CI, deploy, native scheduler or lifecycle authority is added. Use existing task-evidence for truthful source/task/actor-bound outcomes and task-delivery for publication/merge/close gates, not a second diagnostic schema or replacement permission engine. Retained old ledgers/logs are history; do not convert, delete or reset them. An actually in-flight older worker keeps its installed profile and saved gates until supported adoption; never rewrite its restrictions, patch installed runtime or infer native authority from source/guidance delivery.

### Bounded implementation deviation

For tasks with a technical specification, the coder may deviate from proposed files, functions, pseudocode, or local design when repository evidence shows a safer, simpler, or more correct implementation and the change stays within the task goal, scope, acceptance criteria, policy gates, and safety constraints. Record minor adaptations in the next normal task-state update. Update `tech-spec.md` and task state before phase completion or handoff for a material technical-contract change. Stop for clarification before changing scope, acceptance, public behavior not already authorized, policy/safety boundaries, deploy/release authority, or another explicit human gate.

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

| Status           | Meaning                                                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------- |
| `🟡 Not started` | Created but not activated                                                                               |
| `🟡 In progress` | Actively being executed                                                                                 |
| `✅ Done`        | Operator-confirmed complete with evidence, or dispatcher-managed close-eligible autoclose with evidence |
| `🔴 Blocked`     | Cannot proceed because a dependency is unresolved                                                       |
| `❌ Cancelled`   | Explicitly cancelled; folder preserved                                                                  |

## Checklist shape

Checklists follow the packaged canonical reference. Run `pivan-harness docs path checklist-schema.md`, then read the returned absolute path with the read tool (or use `pivan-harness docs show checklist-schema.md`). Do not assume a workspace-local docs copy. Non-Kanban/creation bookkeeping may edit `checklist.md` directly; running Kanban updates use the checkpoint below. After every direct edit run:

```bash
pivan-harness checklist verify <path>
```

The verifier checks format/readiness only and never writes.

## Current execution contract

Use these mechanics only with a verified compatible installed bundle. Fresh creation uses schema3/journal2; historical schema1/2/journal1 artifacts remain readable, not executable in the current bundle. Actually in-flight older workers retain their installed-profile restrictions and saved gates. Never invent missing Kanban metadata, migrate live tasks, patch installed runtime, copy channels or start a replacement worker to simulate adoption. Creation/non-Kanban bookkeeping and read-only verification need no invented scheduler; unsupported execution/close is a limitation.

- **Routine update:** with verified `task-state update` support, use `task-state update <task-path> --complete <exact-item-text> [--section <exact-heading>]`, `--next-action <text>` or intended `--phase <phase> [--condition <condition>]`, optionally combined. Omitted fields stay unchanged; checklist-only bookkeeping needs no token/candidate, evidence or redundant phase. Explicit phase requires evidence; non-working conditions require a reason. Ambiguous targets and relevant field preconditions refuse precisely. Only exact-bound safe interrupted saves recover internally; newer facts refuse, and a recovered save plus failed new intent reports both outcomes. Read source `docs/task-state.md` → **Public API** before writing. Missing installed capability retains the guarded checkpoint path; source delivery alone does not enable this guidance live.
- **Guarded broad checkpoint:** `task-state read <task-path> --json` returns checklist/metadata/token; write a scratch candidate and use `task-state checkpoint --expected <token>` with explicit phase/condition for arbitrary document edits. Reread/rebuild on conflicts; no worker/evidence/gate/consent mutation. Stop/Pause allows observational non-working declarations only, never routine item completion. Read-only inspection never recovers; explicit reconcile remains for reviewed exact pairs and never overwrites newer facts. Digest wrappers remain supported. Read the packaged checklist reference → **Explicit execution checkpoints** for compatibility arguments before broad edits.
- **Evidence:** `task-evidence record|run|assess` owns reports, optional child execution and applicability. Reports are worker declarations, not native proof; final validation and smoke are distinct per repo, focused green replaces neither. Source/input changes and failures need fresh applicable evidence; legitimate Resume alone does not. Current writer ownership is separate from observation provenance. Read `docs/task-recovery.md` → **Durable script-owned evidence — explicit schema-v3 journal2** before recording.
- **Delivery:** `task-delivery record` binds inspected smoke/release/no-source decisions to revision; `assess --action publication|merge|close` composes independent gates. All recorded PRs need exact provider proof. Preserve registered source worktrees/aliases/logs through verifier/finalizer; cleanup follows durable close. Finalizer owns Done/Complete without succeeded-worker/Done-evidence ritual. Native acknowledgment and successor consent/settlement are separate. Read `docs/task-delivery.md` → **Public contract** before delivery.

Prefix commands with `pivan-harness`. Resolve source docs through the epic catalog, never a personal checkout. Offline structure/checkpoint/closure references: `pivan-harness docs path checklist-schema.md` / `kanban-json-schema.md`; read returned paths, not a workspace copy. Missing required references/capability blocks the dependent action. Failed checks need no task-continue or cosmetic phase repair; bounded recovery above still governs.

## E0001 proposal cost tiers

| Tier | Files                                                                                                                              | Turns | $/token    |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------- |
| T1   | `AGENTS.md`                                                                                                                        | 100   | $0.000030  |
| T2   | session-hot operational skills under `.agents/skills/`, especially `rh-task/SKILL.md`, `rh-task/task-state.md`, `rh-epic/SKILL.md` | ~80   | $0.000024  |
| T3   | on-demand helper refs under `.agents/skills/`                                                                                      | ~20   | $0.0000060 |

Use `pivan-harness calc-proposal-cost <input.json>` for deterministic cost. Do not do arithmetic manually when structured inputs exist.

## Friction capture and task completion

Read `task-state.md` Step 0 for mandatory friction/learning routing. One high-severity reusable T1/T2 harness event can justify an E0001 `🔵 Proposed` stub; ordinary task/transient noise should not.

Do not mark a task `✅ Done` until the active run contract authorizes lifecycle close and completion evidence appropriate to scope exists. For repo-code/harness tasks, evidence usually means a merged PR plus relevant guardrails/CI on the PR head or merged commit. Local-only implementation work remains `🟡 In progress`.

When completion is possible, read `task-lifecycle.md` and follow the close ceremony exactly: final task-state sweep first, then `pivan-harness task-finalize <task-path> --close-authorized [--pr-json <file>]` only on an authorized close-eligible path. Do not pre-mark the checklist Done; after validating the close gates, the finalizer owns the Done status transition; percentages remain derived.
