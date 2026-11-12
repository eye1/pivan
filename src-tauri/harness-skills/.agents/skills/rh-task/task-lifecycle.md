# rh-task helper — task lifecycle

Read the invoked flow's H2 section with children. Close requires both [judgment/preconditions](#close-judgment-and-independent-obligations) and [ceremony](#close-ceremony), not creation/chain/list/iteration/release-lock instructions. Use bounded read ranges, expanding for overlapping/uncertain flows; explicit full-file task prereads still bind.

## List tasks

Read only the active epic's `INDEX.md`. Print its table as-is. No checklist reads, no recalculation, no writes.

## Create a new task

Explicit task intake, including E0001 improvement and operator-invoked friction scans, uses the ordinary remote-visible stub helper. Implementation-session friction sweeps only record evidence; they never invoke creation. No new Proposed-ticket lifecycle exists.

1. Establish the requested outcome from the supplied intent and settled conversation; ask only for missing material context. For engineering work, apply [intent-first formation](#intent-first-engineering-formation) before committing to scope or technical specification. Do not publish a stub from ambiguous intent merely because a title and slug can be invented.
2. Create a minimal stub with bounded prompt publication:

   ```bash
   pivan-harness create-task-stub epics/E000N-<epic-name> <slug> --title "<Task title>" --json --allow-pending
   ```

   The helper fetches/pulls `origin/main`, reserves the ID, writes only root `plan.md`, `checklist.md` and `trace.md` stubs (no terminal report or selector), records `**Created by:** <git config user.name>` from the workspace Git config (failing instead of guessing when unavailable), verifies the checklist, syncs generated summaries, commits only the stub/generated summary paths, and pushes to `origin/main`.

   Interpret the typed `publication` result separately from local preparation: exit 0 / `published` has fresh remote proof; exit 2 / `pending` has independently verified local files/identity and permits the expansion below, not publication success or Start. Preserve ID/path/requestPath, creator/time, exact commit and original failure; never rerun reservation, renumber or discard safe planning. Exit 3 / `uncertain` stops affected effects for exact reconciliation; ordinary pre-creation failures remain exit 1. A precommit `attemptId`/`requestPath` retains the original allocation, not a commit or publication receipt. Reconcile that exact request in this same originating session without asking for another operator turn solely to begin safe recovery. The helper may prove the original externally committed stub and return known-commit pending or published; otherwise retain uncertainty, foreign state and the original failure, never reserve again or adopt a matching manual ticket. Only independently verified local preparation permits expansion; absent directory/content proof is not a safe-preparation certificate. Unsupported flags/capabilities require matching app/runtime/guidance, never installed patches or another writer.

   Native handoff is one exact pinned effect through the existing admitted workspace Git owner, not a watcher hint or sync enablement. Submission/unknown is creator-owned until actual acknowledgment; Off/unavailable/refused remains creator-owned. Use `pivan-harness create-task-stub --reconcile <absolute-requestPath> --json` after safe preparation to obtain fresh remote proof and the original same-origin publication receipt. Unknown claims only observe; never replay their push. Persistent failure, divergence, collision, replaced identity or protection/auth/network refusal must stay visible with the exact retained request and owner. Finalize safe preparation without claiming published/created-success or invoking task-start until publication is genuinely verified; a pending ticket has no publication-v1 receipt or premature Start authority.

   Terminal report capture/storage/history tools remain optional. No record/validate/assess, selector activation or report-capability handshake is a creation, Start or completion prerequisite. Preserve historical report/selector bytes and adverse facts; do not manufacture certificates for older consumers. Actual identity/publication/Start/transport compatibility and target/write/worker controls remain operation-specific; source delivery does not install matching participants.

3. For Kanban-aware planning/Create and technical-spec writing, read [stage semantics](kanban-stages.md); keep creation unstarted and treat stage as descriptive purpose, not a new planning workflow or Start consent. Expand `plan.md` before checklist expansion or execution. Include the durable task contract: goal/problem, desired outcome, scope/non-goals, acceptance criteria, analyzed context, constraints, risks, assumption resolutions, and high-level implementation strategy. Plan phase names/sequence may align with the checklist, but do not put the granular per-item execution checklist or the code-level technical specification in `plan.md`.
4. Decide whether the finalized task needs a standalone technical specification. Create `tech-spec.md` when the task's primary execution changes tracked application or harness implementation: source code, tests, scripts, configuration, workflows, schemas, build/install behavior, or packaged runtime behavior. Mixed tasks with implementation work are applicable. Docs-only tasks, durable research/audit/report deliverables, and bounded mechanical/operational actions with no implementation component are exempt; record `Technical specification: not applicable — <reason>` instead of creating an empty artifact.
5. For applicable tasks, write `tech-spec.md` with navigation back to `checklist.md` and `plan.md`, a task heading, and these compact sections: Execution outcome and guardrails; Current behavior and evidence; Target files and symbols; Required behavior; Interfaces and data shapes; Edge cases and rejected cases; Tests and validation; Compatibility, rollout, and observability; Open technical decisions; Coder deviation authority. Inapplicable sections may say `Not applicable — <reason>`. Do not invent unproven code details; unresolved material ambiguity remains a creation-time clarification blocker, while a bounded delegated decision belongs under open technical decisions with constraints.
   Tests and validation names task-specific tests, guards, fixtures, commands and actual smoke scenarios. Reference standing defaults rather than restating them: sequencing under [delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation) (early actual smoke, not a stage machine); publication-versus-merge, saved CI setup and foreground CI under [unified run contract](SKILL.md#unified-run-contract) (targeted local evidence permits publication; exact-current-head applicable required hosted success gates merge); failures and stronger saved obligations under [diagnosis and bounded repair](SKILL.md#diagnosis-and-bounded-necessary-repair). Do not regenerate default full-local/prepublication-hosted barriers. State a genuinely stronger task obligation once with its source; deliberate scoped updates are prospective, never automatic packet migrations.
6. Decide status before rewriting `checklist.md`:
   - `🟡 Not started` — default for ordinary newly-created tasks.
   - `🟡 In progress` — only when the operator explicitly asks to start immediately and all gates pass.
   - Never produce a new `🔵 Proposed` task. E0001 uses the same complete ordinary contract as other epics, without mandatory layer/cost tables, calculator or joint approval. Historical Proposed records retain their saved gates; explicit legacy inspection uses `e0001-proposals.md`.
7. Rewrite `checklist.md` with canonical H1/nav/status/progress/goal/phase sections. Preserve the stub's `**Created by:**` metadata line in the status metadata block. The checklist owns current execution state and granular actionable checkbox items; it should not duplicate the plan's acceptance criteria, analyzed context, risk narrative, assumption-resolution narrative, or technical specification (see [nonredundant packet authoring](#nonredundant-packet-authoring)). Before setting `**Task creation state:** finalized`, perform [whole-packet reconciliation](#whole-packet-reconciliation) after full expansion; link `tech-spec.md` when applicable or record the exemption reason.
8. Leave implementation unstarted with Not started status and no Start invocation without captured consent, not null workflow/autonomy. If ordinary new Kanban metadata is materialized, use Dispatcher-managed / A3 defaults, preserve explicit supported choices and saved HITL gates, and leave scheduler/owner/run identity absent or null under schema-v1; do not fabricate a record for descriptive bookkeeping. Before verification success or any handoff, run `pivan-harness kanban-json-validate "<absolute-new-task-path>" --creation-ready` for each finalized ticket. This read-only configuration check supports missing Kanban and dependency-blocked tickets without rewriting lifecycle; it grants no Start eligibility, consent or installed readiness. Correct configuration without clearing execution controls. An unavailable flag requires a compatible app/runtime update, never an installed patch or claimed pass. Finish all creator writes/checks/sweeps before handoff submission.

   Run `pivan-harness checklist verify <path>`. The verifier rejects `creating` task checklists without non-empty `**Created by:**`; do not remove the helper-written creator metadata before verification.

9. For finalized new tasks, run `pivan-harness plan-checklist-lint <task-dir>` to catch duplicated checklist-style action steps in `plan.md` while allowing shared phase names/high-level sequencing. It is a narrow structural check, not semantic deduplication; [nonredundant packet authoring](#nonredundant-packet-authoring) remains an authoring judgment.
10. Keep `trace.md` as the standard nav/heading unless there is real trace activity to append.
11. Verify `plan.md`, `checklist.md`, `trace.md`, and any applicable `tech-spec.md` have nav links. Retain genuine accepted attachments/inputs, including text, in selected-primary-workspace `artifacts/<epic>/<task>/` with verified exclusive copies and task links, following source `docs/workspace-artifacts.md`; not task content. Exception: guided Create submitted screenshots are temporary evidence. For EACH canonical ticket independently call `pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create`, then use only the returned directory's `input-images/`, never inherited scratch context or constructed/fallback roots. Verify membership/containment/no-follow paths, exclusive safe copies, source/readback size and SHA-256, actual accepted-image inspection, ignored/untracked storage and real task-relative checklist/spec links (plan for exempt tasks). Missing/unsafe/corrupt copies or broken pre-expiry links block readiness. Keep inputs separate from generated evidence `screenshots/`; they are not smoke proof. Preserve essential interpretation/provenance/verification in durable text and disclose local-only/no-Git-transfer access, survival of composer/session cleanup and handoff only until configured evidence/default expiry, and eventual broken links. No image-specific hold/clock, upload/commit, historical migration or model cleanup follows. This ordinary retention creates no Git commit/PR. Preserve legacy content and temporary native staging ownership.
12. Update `epic.md` only if the new task introduces workstreams or motivations not already described.
13. Run `pivan-harness sync-progress <epic-slug> <task-id>`.

### Intent-first engineering formation

Use a proportionate reasoning sequence, not a new form or approval ceremony:

- Establish the intended user-visible change and preserved workflow before design.
  Distinguish operator requirements, observed constraints and planner proposals.
- Inspect bounded relevant current code/data/docs within authorized read boundaries.
  For nontrivial behavior, identify its legitimate existing owner and actual module
  seam, inputs/outputs, important dependencies and effects. Explain why a new owner
  is necessary, if any; new data alone does not imply a new lifecycle or platform.
- Examine consequential unresolved choices in workflow, automation, policy, data
  meaning and architecture. Offer concrete options with a recommendation through
  the existing clarification transport and wait before finalizing affected scope.
  A proposal/default, silence or a self-authored spec is not operator acceptance
  of an ambiguous material addition. Reuse settled advisory decisions; ask again
  only for a newly evidenced material gap, not to reconfirm the whole handoff.
- Then finalize scope and implementation detail in their existing owning artifacts.
  Clear/trivial work can satisfy this briefly; delegate bounded technical choices
  rather than requiring universal architecture reports, classes per noun or signoff.

Use [pragmatic-engineering](../pragmatic-engineering/SKILL.md) for speculative
mechanisms/hidden policy and [clean-code](../clean-code/SKILL.md#separation-of-concerns-first)
for responsibility design when those concerns arise. Keep domain judgment distinct
from orchestration, structural validation, storage, transport and rendering where
actual change pressure warrants it. Cross-period/revision identity, shared machinery
and transaction boundaries need demonstrated requirements, not hypothetical generality.
[delivery-engineering](../delivery-engineering/SKILL.md#small-batch-planning-and-scope-alarms)
retains batch/scope alarms. Existing safety, scope and bounded-repair authority stay
unchanged; this adds no runtime admission or universal full-skill reread.

### Nonredundant packet authoring

Avoid **non-trivial redundancy** across the packet. Each substantive fact or rule
has one owner: `plan.md` owns intent, scope, acceptance, non-goals and rationale;
`tech-spec.md` owns the task-specific technical contract; `checklist.md` owns
actionable steps and current task work; `trace.md` owns execution deltas and
evidence. One-line summaries and links to the owning section are welcome; a second
narrative is not. The spec does not re-express acceptance, and the plan does not
mirror checklist steps.

Generic delivery, validation sequencing, publication/CI/merge, diagnosis/repair,
resource/retention, consent/Start and completion policy stays with its authoritative
skill, document or epic `repos.md` section; packets cite it instead of copying it.
Write only genuine task-specific deviations or stronger obligations explicitly,
once, with their source and a resolvable pointer, so required guardrails remain
discoverable and binding. Selected template/type guidance is creation input: carry
forward its task-specific obligations and provenance, not its full text.

Preserve concrete technical examples, unique constraints and justified exceptions;
never delete required content or guess a pointer to save bytes. Repeated words and
short navigation are not redundancy. This is authoring guidance, not a size limit,
validator or reason to rewrite historical packets.

### Whole-packet reconciliation

Before finalization, compare the whole plan/spec/checklist with the accepted
conversation, not just the latest summary. Preserve intended change, unchanged
behavior, included scope/non-goals, settled choices, rejected proposals and bounded
open technical decisions in their existing owning sections. Carry meaningful
operator corrections and their implications into plan/spec; never resurrect a
rejected earlier proposal or drop a constraint while shortening the summary.
Resolve contradictions before marking finalized. Keep plan why/what and spec how
separate with concise pointers under [nonredundant packet authoring](#nonredundant-packet-authoring), no new ledger or chat dump: a coder should not need
the original conversation to understand the agreed boundary. Structural verification
checks representation, not semantic agreement or future model compliance.

### Checklist phase authoring

Give each phase one coherent outcome and one intended dominant Kanban stage under
[the stage guide](kanban-stages.md). This is planning intent, not a required heading
suffix, new field or execution lock. Several phases may share a stage; stages can
be skipped/revisited and iterative checks/repairs can stay with implementation.
Separate materially different purposes: prepare/review release metadata separately
from delivering its PR, then return to Implementation for build/sign if needed.
Do not mechanically mirror board columns or the runbook's headings. Docs-only and
no-PR work use their actual acceptance/destination; non-Kanban tasks gain no scheduler.

Checkboxes express meaningful work and observable acceptance outcomes, not every
command or metadata write. Batch contiguous safe operations while retaining enough
granularity to resume and assess real unfinished work. Persist meaningful milestones,
new evidence/failures/controls and required sweeps, not repeated same-state writes or
narration without changed facts. Current operational state belongs only in existing
Kanban metadata; do not duplicate it in checklist Notes or fallback summaries.
Trace remains history, including same-stage milestones with new PR/head/result facts.
Inspect actual helper contracts and output, preserve failure/unknown/partial effects
and do only residual bookkeeping: PR creation, CI waiting and merging do not each
synchronize every task field. Do not omit helper-unowned obligations, real acceptance
checks or current-control sweeps.

End checkbox work with verifiable agreed delivery, evidence and resource disposition;
finish and check it before authorized lifecycle finalization. Describe that ceremony
outside the unfinished work list, never as a checkbox requiring the task to have
already closed. Preserve close HITL and unfinished-delivery gates without inventing
another close approval. This is forward authoring guidance, not a validator or a
reason to migrate/reject historical phase prose, checklists or traces.

### Qualitative improvement layer choice

Choose the least expensive appropriate responsibility layer, not the most visible file. Universal workspace policy belongs in `AGENTS.md`; genuinely frequent reusable execution guidance belongs in the relevant skill; detailed/rare procedures belong in on-demand helpers; deterministic behavior belongs in code/tests. Keep consumers to short pointers rather than duplicating hot instructions. Consider read frequency, context cost, clarity and maintenance qualitatively. This is design guidance, not a mandatory table, numeric estimate, calculator invocation or extra approval gate. An existing cost utility may serve optional read-only historical/manual diagnostics, never a new-task prerequisite.

### Requested executable chains

During multi-ticket intake, distinguish dependency ordering, executable declarations and execution consent; clarify ambiguous dependency-only requests. Explicit chain requests need no extra approval merely to declare links. Before metadata mutation, resolve the Pivan source repository through the active epic repo catalog and read `docs/task-successors.md` → **Guided creation recipe**; unavailable documentation/validation is a blocker, not permission to guess.

For future chain members, follow that recipe's **Bounded task-needed fixes in new chain contracts** guidance regardless of autostart opt-in. Put authority once in each applicable member's plan (or clearly linked shared contract), with a pointer from its technical execution packet: small, localized, reviewable repairs directly necessary for that member's implementation or reliable validation may include pre-existing bugs and test flakiness when intended behavior is clear. Preserve goal, acceptance, safety boundaries, specific operator exclusions and saved gates; clarify conflicts during planning. Make eligible corrective repairs an explicit exception to refactor behavior preservation, not a blanket approval stop for every discovered bugfix. Require traceable diagnosis/necessity, bounded impact, regression coverage and passing relevant validation; record material technical-contract changes before phase completion/handoff. Unrelated cleanup, another member's work, ambiguous behavior, public/API redesign, material expansion and test suppression are outside this authority. Once execution is authorized, eligible repairs need no fresh HITL turn solely because they were unplanned. This creation-only rule does not retrofit existing tickets, broaden standalone authority, grant start/merge/deploy/release permission or bypass protections/failed guardrails.

Finish publication and contracts for all intended members, then follow that recipe for full-record successor edits, agreeing canonical predecessor blockers, terminal omission and exact schema/order/count/root-discovery verification. Preserve unrelated metadata and saved gates; do not silently truncate unexpected existing edges. Prose order or blockers alone cannot pass executable-chain verification. Complete all creator-owned verification/sweeps before any separately authorized opt-in handoff; declaration-only creation must not approve, register or start tasks.

Report **Links declared**, **Chain validated**, **Approval granted** and **Execution started** separately, with actual evidence and installed-runtime/UI limitations. Manual Start remains the approval point unless independently authorized through the supported opt-in contract.

## Start a new iteration

1. Find `TNNNN-*/` within the active epic.
2. Read current checklist and root task state to understand what was done.
3. Determine whether the next iteration is new scope within the same root task state or should be a new task.
4. Claim the lock with `pivan-harness lock <task>/.lock`.
5. Do not create a version folder; update root `plan.md`/`trace.md`/`checklist.md` or create a new task when scope changed materially.
6. Ask the user what the new iteration covers.
7. Write `plan.md` before touching code.
8. Update the checklist nav block to link the new version.
9. Leave trace empty until real execution begins.
10. Update checklist if scope now covers new repos/files/deliverables.
11. Sync generated progress with `pivan-harness sync-progress <epic-slug> <task-id>`.

## Release a task lock

Preconditions:

1. Lock must exist; if not, report that the task is already available.
2. Lock owner must match `git config user.name`, unless the operator explicitly requests force release.

Release ceremony:

1. Run the task-state sweep.
2. Append a concise trace entry with the installed helper (for shell-sensitive Markdown, follow `task-state.md` Step 1 safe stdin/quoting and installed-compatibility guidance):

   ```bash
   pivan-harness trace append <task>/trace.md \
     --note "released by {owner}" \
     --bullet "Released lock — task available for pickup."
   ```

   Add another safely quoted `--bullet` for a simple optional note; prefer supported quoted-heredoc stdin for rich body text, without a duplicate scratch narrative.

3. Delete `.lock`.
4. Do not edit `INDEX.md` or `README.md`; lock release does not change progress.
5. Report that the task is available for pickup.

## Close judgment and independent obligations

Obtain actual close authority from the operator/run contract; selected close HITL still needs approval. Tests, merged PRs, worker `succeeded` and verifiers supply none. Apply [Delivery before agent completion](SKILL.md#delivery-before-agent-completion): every agreed PR provider-confirmed merged and remaining work complete, unless the operator explicitly accepts this particular unfinished delivery. The runtime does not enforce PR state or authorize self-acceptance.

Follow that owner for exception provenance, obligations/disposition and foreground CI/merge ownership. Preserve actual validation, failures, release-note decisions, monitoring and pending work; no mandatory report, magic prose, receipt freshness or checkbox certificate. Real blockers leave an unfinished task/next action, not an unattended fallback. Done changes no Stop/Pause, approvals or worker facts and grants no merge/deploy/start/cleanup. Successor acknowledgment still requires native settlement and exact consent/link/ownership; never fabricate worker success.

Report source/worktree/CI facts and independent process keep/stop decisions. Stop only separately authorized owned disposable processes, never broad `pkill`. Pivan's scheduler exclusively owns automatic task-worktree disposal. Preserve worktrees/aliases through delivery and finalization. Do not initiate task-worktree deletion, worktree removal, retention apply/sweep or broad filesystem cleanup, including after Done. [Scheduler-owned disposal](SKILL.md#scheduler-owned-worktree-disposal) and source `docs/task-scratch.md#automatic-terminal-task-retention` own closure-clock/ownership, independent scratch/manual protections and disposal effects, not this close ceremony. Completion itself deletes nothing.

## Close ceremony

1. Run the final task-state sweep, including Step 0 record-only learning/friction capture. Record the completion judgment, actual validation/provider/worker facts and disposition of remaining work without manufacturing success. Leave status for the finalizer; pending checkbox facts need not be changed or cancelled to obtain Done.
2. Use the exact task and a compatible attributed-completion runtime:

   ```bash
   pivan-harness task-finalize --capabilities
   pivan-harness task-finalize <task-path> --close-authorized [--judgment "<concise completion judgment>"]
   ```

   `--close-authorized` expresses actual authority, not a bypass of a selected close gate. `--judgment` is optional attributed text, not a required evidence format. Legacy `--pr-json` remains accepted but is not lifecycle admission; retain any observation JSON in task scratch, not root task state. Neither terminal verification nor optional report assessment is a prerequisite.

3. New close attempts run bounded read-only scratch hygiene once inside the finalizer; optional `task-scratch hygiene <task-path> --json` explains findings and exact recovery bindings. Warnings/unknowns do not veto completion; only positively proven substantial generated misplacement without justified recovery refuses. Review exact necessary data under separate authority, never blindly delete/move data or clear holds to close. Already-Done tails and legacy closure resolution skip the diagnostic. See source `docs/task-scratch.md#warning-first-pre-close-hygiene`; no duplicate pre-close scan is required.
4. The finalizer checks canonical target, supported input shape, actor/lock ownership and competing/stale writes, then persists attributed Done and generated summaries. It preserves worker/provider/report facts, unchecked work and pending next action. Each replacement is atomic; the whole close is not a multi-file transaction. Successful sync precedes lock removal; native tails retain their own controls.
5. Report the actual effect:
   - `RESULT: finalized` — confirm the attributed lifecycle change, separately stating unfinished delivery and retained adverse facts.
   - `RESULT: finalized-partial` — some lifecycle state persisted but another write, durability step, summary sync or native tail failed. Inspect actual files and printed effects; preserve locks/receipts/resources as found. Do not claim rollback, worker success or a completed successor, recode Done as engineering failure, or retry blindly.
   - Other refusal/error — identify the requested action, concrete target/ownership/format problem and supported next action. Do not force-delete a foreign lock, manually pre-mark Done or erase evidence to obtain success.

Old installed participants may still enforce the retired certificate contract. Report that limitation; source tests/PRs do not prove installed adoption and do not authorize patching installed bytes or bypassing their refusal. Roll out matching app/runtime/guidance only with separate install authority. Review existing attributed state before rollback; preserve historical reports and prefer a compatible reader/forward-fix rather than falsifying state for old consumers.
