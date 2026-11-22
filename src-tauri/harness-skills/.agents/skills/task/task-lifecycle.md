# task helper — task lifecycle

Read only the section for the flow you are running. Closing reads both [close judgment](#close-judgment-and-independent-obligations) and [close ceremony](#close-ceremony).

## List tasks

Read only the active epic's `INDEX.md` and print its table as-is. No checklist reads, recalculation or writes.

## Create a new task

All intake, including harness improvements in E0001 from friction and learnings, uses the same ordinary flow and ends with a complete `🟡 Not started` task. Implementation-session sweeps only record friction; they never create tasks.

1. **Understand the request.** Establish the outcome from the request and the settled conversation; ask only for missing material context. For engineering work apply [intent-first formation](#intent-first-engineering-formation) first. Never publish a stub from ambiguous intent just because a title can be invented.
2. **Publish a stub:**

   ```bash
   pivan-harness create-task-stub epics/E000N-<epic-name> <slug> --title "<Task title>" --json --allow-pending
   ```

   It pulls `origin/main`, reserves the ID, writes stub `plan.md`, `checklist.md` and `trace.md` with `**Created by:**` from Git config, syncs summaries, then commits and pushes to `origin/main`. Exit codes:
   - **0 `published`** — done.
   - **2 `pending`** — local files are verified but publication is not. Continue preparing the packet, then run `pivan-harness create-task-stub --reconcile <absolute-requestPath> --json` to confirm publication.
   - **3 `uncertain`** — stop dependent steps and reconcile that exact request.
   - **1** — ordinary failure.

   Never reserve a second ID, renumber, or adopt a matching manual ticket. Do not Start a task whose publication is not verified. Details: source [task publication recovery](https://github.com/codexa-bh/pivan/blob/main/docs/pivan-harness-cli.md#task-publication-recovery).

3. **Write `plan.md`** before the checklist: goal/problem, desired outcome, scope and non-goals, acceptance criteria, analyzed context, constraints, risks, assumption resolutions and high-level strategy. Not the granular checklist, not the code-level spec. For Kanban tasks read [stage semantics](kanban-stages.md); stages describe purpose and grant no Start.
4. **Decide on `tech-spec.md`.** Required when the task changes tracked implementation: source, tests, scripts, configuration, workflows, schemas, build/install or packaged runtime behavior (mixed tasks included). Docs-only, research/audit/report and bounded mechanical tasks are exempt: write `Technical specification: not applicable — <reason>` in the checklist instead.
5. **Write the spec** (when required), linking back to checklist and plan, with sections: Execution outcome and guardrails; Current behavior and evidence; Target files and symbols; Required behavior; Interfaces and data shapes; Edge cases and rejected cases; Tests and validation; Compatibility, rollout, and observability; Open technical decisions; Coder deviation authority. Unused sections say `Not applicable — <reason>`. Don't invent unproven code details; material ambiguity is a clarification blocker. Tests and validation name task-specific tests, commands and smoke scenarios and point to standing defaults ([delivery-engineering](../delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation), [unified run contract](SKILL.md#unified-run-contract), [diagnosis and repair](SKILL.md#diagnosis-and-bounded-necessary-repair)) instead of restating them. State a genuinely stronger task obligation once, with its source.
6. **Status:** `🟡 Not started` by default; `🟡 In progress` only when the operator explicitly asks to start now and all gates pass.
7. **Write `checklist.md`** with the canonical heading, navigation, status block (keep the helper's `**Created by:**` line), goal and phases (see [phase authoring](#checklist-phase-authoring)). Do not duplicate the plan (see [nonredundant authoring](#nonredundant-packet-authoring)). Link the spec or record the exemption. Do [whole-packet reconciliation](#whole-packet-reconciliation) before setting `**Task creation state:** finalized`.
8. **Leave it unstarted.** If Kanban metadata is created, use Dispatcher-managed / A3 defaults, keep explicit choices and saved HITL gates, and leave scheduler/owner/run fields null. Then verify:

   ```bash
   pivan-harness kanban-json-validate "<absolute-task-path>" --creation-ready
   pivan-harness checklist verify <task>/checklist.md
   pivan-harness plan-checklist-lint <task-dir>
   ```

   These are structural checks only and grant no Start.

9. **Finish:** check navigation links in plan, checklist, trace and spec. Retain genuine accepted attachments (including text) in `artifacts/<epic>/<task>/`.
   - **Exception — screenshots submitted to guided Create are temporary evidence.** For each created ticket, run `pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create` and copy the images into the returned directory's `input-images/` (never an inherited or constructed path). Native code resolves only its trusted OS temporary base before creating app-owned files and supplies canonical component-safe sources. Use manifest paths literally; do not normalize arbitrary supplied paths or ask for a standard OS-alias exception. Unexpected unsafe sources still block readiness. Verify containment and no-follow source/destination paths, exclusive copies, source/readback size and SHA-256, that you actually inspected each image, that the storage is ignored and untracked, and that real task-relative links from the checklist and spec (plan for exempt tasks) resolve. Missing, unsafe or corrupt copies or broken links block readiness. Keep these inputs separate from smoke `screenshots/`; they are not smoke proof. Record the essential interpretation in durable text and disclose that the copies are local-only and expire with evidence retention, after which links break. No upload, commit, hold or historical migration.
   - Update `epic.md` only for new workstreams or motivations, then run `pivan-harness sync-progress <epic-slug> <task-id>`.

### Intent-first engineering formation

A proportionate reasoning sequence, not a form or approval ceremony:

1. Establish the intended user-visible change and the workflow that must stay the same. Keep operator requirements, observed constraints and your own proposals distinct.
2. Inspect the relevant current code, data and docs within your read boundaries. For nontrivial behavior, find its existing owner and module seam (inputs, outputs, dependencies, effects). Explain why a new owner is needed, if one is; new data alone does not need a new lifecycle or platform.
3. For consequential unresolved choices in workflow, automation, policy, data meaning or architecture, offer concrete options with a recommendation and wait for the operator before finalizing that scope. A default, silence or your own spec is not acceptance. Reuse settled decisions; ask again only for a newly evidenced material gap.
4. Then finalize scope and detail in their owning files. Trivial work can do this briefly; bounded technical choices can be delegated to the coder.

Use [pragmatic-engineering](../pragmatic-engineering/SKILL.md) for speculative mechanisms and hidden policy, [clean-code](../clean-code/SKILL.md#separation-of-concerns-first) for responsibility design, and [delivery-engineering](../delivery-engineering/SKILL.md#small-batch-planning-and-scope-alarms) for batch size and scope alarms.

### Nonredundant packet authoring

Each substantive fact or rule has one owner; link to it instead of restating it:

- `plan.md` — intent, scope, non-goals, acceptance and rationale.
- `tech-spec.md` — the task-specific technical contract.
- `checklist.md` — actionable steps and current work.
- `trace.md` — execution history and evidence.

A checklist Goal describes the task's intended outcome, not generic explanations of which document owns which information. Keep normal applicable document links in packet navigation, and retain task-specific references that help define the outcome.

Generic policy (validation sequence, publication/CI/merge, diagnosis and repair, resources, Start, completion) stays in its skill, doc or `repos.json`. Packets cite it and state only genuine task-specific deviations or stronger obligations, once, with their source. A task that changes that standing policy follows [changing a documented rule](SKILL.md#changing-a-documented-rule). Keep concrete examples, unique constraints and justified exceptions; never delete required content to save space. Repeated words and short links are not redundancy. This is authoring guidance, not a size limit or a reason to rewrite old packets.

### Whole-packet reconciliation

Before finalizing, compare the whole plan, spec and checklist with the accepted conversation, not just the latest summary. Carry over the intended change, unchanged behavior, scope and non-goals, settled choices, rejected proposals, operator corrections and bounded open decisions into their owning sections. Never resurrect a rejected proposal or drop a constraint while shortening. Resolve contradictions first. A coder should not need the original conversation to understand the agreed boundary. Structural verification checks representation, not semantic agreement.

### Checklist phase authoring

- Give each phase one coherent outcome and one intended dominant [Kanban stage](kanban-stages.md). Several phases may share a stage, and stages can be skipped or revisited. Do not mirror board columns mechanically.
- Checkboxes are meaningful work and observable acceptance outcomes, not every command or metadata write. Keep enough granularity to resume.
- Persist milestones, new evidence, failures and control changes; not repeated same-state writes. Current operational state belongs only in `kanban.json`.
- End with verifiable delivery, evidence and resource disposition, checked before finalization. Lifecycle finalization itself is not a checkbox.
- Docs-only and no-PR tasks use their actual destination; non-Kanban tasks gain no scheduler.

### Where improvements belong

When proposing a harness or guidance improvement, choose the cheapest suitable layer: universal workspace policy in `AGENTS.md`, frequent reusable guidance in the relevant skill, rare detail in an on-demand helper or doc, deterministic behavior in code and tests. Consumers get short pointers, not copies. Harness and process improvements are created as ordinary tasks in **E0001 (harness improvements)**, usually from friction findings and session learnings.

### Requested executable chains

For multi-ticket intake, keep dependency order, executable chain declarations and execution consent distinct; ask when a dependency-only request is ambiguous. Before writing chain metadata, read source [task successors](https://github.com/codexa-bh/pivan/blob/main/docs/task-successors.md) → **Guided creation recipe**; if unavailable, stop rather than guess.

- Give each chain member bounded repair authority once in its plan (per the recipe's **Bounded task-needed fixes in new chain contracts**): small, localized repairs directly needed for that member, with recorded diagnosis, impact, regression coverage and passing validation. It excludes unrelated cleanup, other members' work, ambiguous behavior, public API redesign, material expansion and test suppression.
- Publish all members first, then edit successors exactly as the recipe says and verify schema, order, count and root discovery. Declaring links never approves, registers or starts tasks.
- Report **Links declared**, **Chain validated**, **Approval granted** and **Execution started** separately with real evidence.

### Prepared change, bookkeeping delivery

An epic assistant or a Cockpit friction session sometimes analyzes a change so deeply that the content is as good as written. Re-deriving it in a new task wastes that work and can lose quality, so the session may offer to finish the change itself and hand it to a task whose only job is delivery. Any change qualifies when what remains is mechanical delivery; documentation, skills and prompts are typical. If material decisions or substantial discovery remain, use an ordinary task instead. Other session types do not use this route.

1. **Offer, then wait.** Name the change, why preparing it here beats delegating, and what the delivery task will do. Prepare it only after the operator confirms this route for this change. A generic request to create a task, approval of a ticket proposal, a friction entry, A3, Start or silence is not confirmation.
2. **Prepare in scratch only.** Work on an exported copy of the current base (for example `git archive origin/<base>`) in the session's resolved `tmp/` scratch. Never write to a primary checkout, a protected or base branch or another task's worktree, and do not commit, push or open a PR. Read-only source inspection is unchanged. Apply the engineering guidance and repository docs an implementation task would, and run the checks the change needs: skills and prompts are app-assembly inputs, not docs-only.
3. **Store the handoff** in the primary workspace's `artifacts/<epic-id>/<short-name>/`: `HANDOFF.md`, the whole change as one patch (`git diff --binary`) and the resulting files. `HANDOFF.md` states:
   - the repository, base commit and the patch's SHA-256;
   - the changed-file list, so each result can be checked byte for byte;
   - the exact steps, including dependency preparation in a fresh worktree (for pivan, `scripts/prepare_dev_checkout.sh`; focused mode installs nothing);
   - the validation commands with the results you observed and the revision they ran on;
   - the release-note fragment text, or the no-note reason;
   - the smoke evidence, or why a screenshot is not applicable;
   - content deliberately dropped, decisions left open, and any further delivery such as a selected-workspace alignment PR.
4. **Delegate creation** with `pivan-harness task-create-session`, passing the handoff path and a compact summary as idea data. The task packet links the handoff instead of copying it. App defaults apply unless the operator chooses models or autostart.
5. **The delivery task** checks the patch hash and base, applies the patch unchanged (`git apply --index --3way`) and compares every changed file with its prepared copy. On a conflict, a mismatch or a difference after a later base sync it stops and reports; it never resolves, retypes or re-derives the content, and the operator decides. It then adds the supplied release note, prepares dependencies, runs the named checks on its own head and delivers under the [unified run contract](SKILL.md#unified-run-contract). If a check shows the content needs correcting, it reports rather than editing. The preparer's results waive nothing: smoke, impact review, gates and [delivery before completion](SKILL.md#delivery-before-agent-completion) still apply.

## Start a new iteration

1. Read the task's current checklist, plan and trace.
2. Decide: new scope within the same goal stays in this task; materially different scope becomes a new task.
3. Lock the task with `pivan-harness lock <task>/.lock` and ask the operator what the iteration covers.
4. Update `plan.md` before touching code, then extend `checklist.md` with the new phases, repos or deliverables. Never create version folders.
5. Run `pivan-harness sync-progress <epic-slug> <task-id>`.

## Release a task lock

The lock must exist and be owned by `git config user.name`, unless the operator explicitly asks for a force release.

1. Run the task-state sweep.
2. Append a trace entry:

   ```bash
   pivan-harness trace append <task>/trace.md --note "released by {owner}" --bullet "Released lock — task available for pickup."
   ```

3. Delete `.lock`. Do not edit `INDEX.md` or `README.md`; releasing a lock does not change progress.
4. Report that the task is available.

## Close judgment and independent obligations

You need actual close authority from the operator or run contract; a selected close HITL gate still needs approval. Tests, merged PRs, a succeeded worker or a verifier supply no authority. Apply [delivery before agent completion](SKILL.md#delivery-before-agent-completion).

Record actual validation, failures, release-note decisions, monitoring and pending work. A real blocker leaves the task unfinished with its next action. Done changes no Stop/Pause, approvals or worker facts and grants no merge, deploy, start or cleanup.

Report source, worktree and CI facts, and whether any task-owned processes are kept or stopped (never broad `pkill`). Do not delete worktrees or scratch; [the scheduler owns disposal](SKILL.md#scheduler-owned-worktree-disposal).

## Close ceremony

1. Run the final task-state sweep, including Step 0 friction capture. Record the completion judgment, real validation/provider/worker facts and how remaining work is handled. Leave the status field to the finalizer.
2. Finalize:

   ```bash
   pivan-harness task-finalize --capabilities
   pivan-harness task-finalize <task-path> --close-authorized [--judgment "<concise completion judgment>"]
   ```

   `--close-authorized` states your actual authority; it does not bypass a selected close gate. `--judgment` is optional text. The finalizer runs a read-only scratch hygiene check; warnings don't block, but a proven large misplacement refuses until reviewed (`pivan-harness task-scratch hygiene <task> --json` explains).

3. Report the result:
   - `RESULT: finalized` — Done is recorded; state separately any unfinished delivery and adverse facts.
   - `RESULT: finalized-partial` — some state persisted but a later write, sync or tail failed. Inspect the files and printed effects, keep locks and resources as found, and do not claim rollback or retry blindly.
   - Refusal or error — name the requested action, the concrete problem and the supported next step. Never force-delete a foreign lock, pre-mark Done or erase evidence to get success.
