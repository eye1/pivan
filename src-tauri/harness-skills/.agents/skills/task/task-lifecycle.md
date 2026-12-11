# task helper — task lifecycle

Read only the section for the flow you are running. Closing reads both [close judgment](#close-judgment-and-independent-obligations) and [close ceremony](#close-ceremony).

## List tasks

Read only the active epic's `INDEX.md` and print its table as-is. No checklist reads, recalculation or writes.

## Create a new task

Resolve [where improvements belong](#where-improvements-belong) before drafting a ticket from friction or session learnings. When a ticket is warranted, use ordinary intake and leave a complete `🟡 Not started` task. Implementation-session sweeps only record friction; they never create tasks.

1. **Understand the request.** Establish the outcome from the request and the settled conversation; ask only for missing material context. For engineering work apply [intent-first formation](#intent-first-engineering-formation) first. Never publish a stub from ambiguous intent just because a title can be invented.
2. **Classify and publish a stub.** Run `pivan-harness kanban-classification-values <epic-path>`. Choose one work type (kind of change) and one area (part of the project affected). Suggestions are optional; use free text when none fits.

   ```bash
   pivan-harness create-task-stub "<epic-path>" "<slug>" --title "<Task title>" \
     --work-type "<work type>" --area "<area>" --json --allow-pending
   ```

   It pulls `origin/main`, reserves the ID, writes the stub with `**Created by:**` from Git config and classification in `kanban.json`, syncs summaries, then commits and pushes to `origin/main`. Exit codes:
   - **0 `published`** — done.
   - **2 `pending`** — local files are verified but publication is not. Continue preparing the packet, then run `pivan-harness create-task-stub --reconcile <absolute-requestPath> --json` to confirm publication.
   - **3 `uncertain`** — stop dependent steps and reconcile that exact request.
   - **1** — ordinary failure.

   Never reserve a second ID, renumber, or adopt a matching manual ticket. Do not Start a task whose publication is not verified. Details: source [task publication recovery](https://github.com/eye1/pivan/blob/main/docs/pivan-harness-cli.md#task-publication-recovery).

3. **Write `plan.md`** before the checklist, sized to the change: [documentation → Task packet](../documentation/SKILL.md#task-packet) owns what each packet file holds, what to leave out and how large it should be. For Kanban tasks read [stage semantics](kanban-stages.md); stages describe purpose and grant no Start.
4. **Decide on `tech-spec.md`** with that guide. A small change gets a plan and a checklist only: write `Technical specification: not applicable — <reason>` in the checklist. Write a spec when the coder needs a technical contract the plan and the code do not give.
5. **Write the spec** (when needed), linking back to checklist and plan, with only the guide's sections that have task-specific content. A material ambiguity is a clarification blocker, not something to invent.
6. **Status:** `🟡 Not started` by default; `🟡 In progress` only when the operator explicitly asks to start now and all gates pass.
7. **Write `checklist.md`** with the canonical heading, navigation, status block (keep the helper's `**Created by:**` line), goal and phases (see [phase authoring](#checklist-phase-authoring)). Do not duplicate the plan. Link the spec or record that there is none. Do [whole-packet reconciliation](#whole-packet-reconciliation) before setting `**Task creation state:** finalized`.
8. **Leave it unstarted.** If Kanban metadata is created, use Dispatcher-managed / A3 defaults, keep explicit choices and saved HITL gates, and leave scheduler/owner/run fields null. Then verify:

   ```bash
   pivan-harness kanban-json-validate "<absolute-task-path>" --creation-ready
   pivan-harness checklist verify <task>/checklist.md
   pivan-harness plan-checklist-lint <task-dir>
   ```

   These are structural checks only and grant no Start.

9. **Finish:** check navigation links in plan, checklist, trace and spec. Retain genuine accepted attachments (including text) in `artifacts/<epic>/<task>/`.
   - **Exception — screenshots submitted to guided Create are temporary evidence.** For each created ticket, run `pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create` and copy the images into the returned directory's `input-images/` (never an inherited or constructed path). Native code resolves only its trusted OS temporary base before creating app-owned files and supplies canonical component-safe sources. Use manifest paths literally; do not normalize arbitrary supplied paths or ask for a standard OS-alias exception. Unexpected unsafe sources still block readiness. Verify containment and no-follow source/destination paths, exclusive copies, source/readback size and SHA-256, that you actually inspected each image, that the storage is ignored and untracked, and that real task-relative links resolve: in the checklist **Notes** (never the Goal, which is the brief) and in the spec (plan for exempt tasks). Missing, unsafe or corrupt copies or broken links block readiness. Keep these inputs separate from smoke `screenshots/`; they are not smoke proof. Record the essential interpretation in durable text and disclose that the copies are local-only and expire with evidence retention, after which links break. No upload, commit, hold or historical migration.
   - Update `epic.md` only for new workstreams or motivations, then run `pivan-harness sync-progress <epic-slug> <task-id>`.

### Intent-first engineering formation

A proportionate reasoning sequence, not a form or approval ceremony:

1. Establish the intended user-visible change and the workflow that must stay the same. Keep operator requirements, observed constraints and your own proposals distinct.
2. Inspect the relevant current code, data and docs within your read boundaries. For nontrivial behavior, find its existing owner and module seam (inputs, outputs, dependencies, effects). Explain why a new owner is needed, if one is; new data alone does not need a new lifecycle or platform.
3. For consequential unresolved choices in workflow, automation, policy, data meaning or architecture, offer concrete options with a recommendation and wait for the operator before finalizing that scope. A default, silence or your own spec is not acceptance. Reuse settled decisions; ask again only for a newly evidenced material gap.
4. Then finalize scope and detail in their owning files. Trivial work can do this briefly; bounded technical choices can be delegated to the coder.

Use [pragmatic-engineering](../pragmatic-engineering/SKILL.md) for speculative mechanisms and hidden policy, [clean-code](../clean-code/SKILL.md#separation-of-concerns-first) for responsibility design, and [delivery-engineering](../delivery-engineering/SKILL.md#small-batch-planning-and-scope-alarms) for batch size and scope alarms.

### Whole-packet reconciliation

Before finalizing, compare the whole plan, spec and checklist with the accepted conversation, not just the latest summary. Carry over the intended change, unchanged behavior, scope and non-goals, settled choices, rejected proposals, operator corrections and bounded open decisions into their owning sections. Never resurrect a rejected proposal or drop a constraint while shortening. Resolve contradictions first. A coder should not need the original conversation to understand the agreed boundary. Structural verification checks representation, not semantic agreement.

### Checklist phase authoring

- Give each phase one coherent outcome and one intended dominant [Kanban stage](kanban-stages.md). Several phases may share a stage, and stages can be skipped or revisited. Do not mirror board columns mechanically.
- Checkboxes are meaningful work and observable acceptance outcomes, not every command or metadata write. Keep enough granularity to resume.
- Persist milestones, new evidence, failures and control changes; not repeated same-state writes. Current operational state belongs only in `kanban.json`.
- End with verifiable delivery, evidence and resource disposition, checked before finalization. Lifecycle finalization itself is not a checkbox.
- Docs-only and no-PR tasks use their actual destination; non-Kanban tasks gain no scheduler.

### Where improvements belong

Choose the cheapest suitable remedy with [documentation → Choosing the layer](../documentation/SKILL.md#choosing-the-layer). A friction entry’s `Layer` describes where the remedy lives; the **type of change** determines intake. Check `echo "$PIVAN_SOURCE_AVAILABLE"`: `1` means Pivan source is available; `0` or unset means it is not.

| Change type | Source available (`1`) | Source unavailable (`0` or unset) |
| --- | --- | --- |
| Bundled skills/helpers or workspace scaffold | **E0001**; change Pivan source, then use the [scaffold-owned workspace file flow](https://github.com/eye1/pivan/blob/main/docs/bundled-harness-skills.md#scaffold-ownership-and-drift) for applicable workspace alignment | **E0001**; use a workspace plugin (`plugins.json` and plugin `SKILL.md`) or custom skill |
| Workspace AGENTS.md/conventions, custom skills/plugins or cross-epic instructions | **E0001** | **E0001** |
| Pivan prompt files | Product epic | **E0001**; use a workspace plugin or custom skill |
| Pivan app/UI, CLI/runtime, dev bridge or tool guard | Product epic | No ticket; draft an upstream report for the operator to file, and do not post it |
| Repository setup, validation/smoke recipes or domain docs | Source epic | Source epic |

Never edit installed bundled guidance. The **product epic** is the existing workspace epic whose `repos.json` lists the Pivan source repository (use the actual remote, including for a fork). If none or several match, ask; never guess an epic or path. An explicit operator choice of an existing epic takes precedence over default routing.

### Requested executable chains

For multi-ticket intake, keep dependency order, executable chain declarations and execution consent distinct; ask when a dependency-only request is ambiguous. Before writing chain metadata, read source [task successors](https://github.com/eye1/pivan/blob/main/docs/task-successors.md) → **Guided creation recipe**; if unavailable, stop rather than guess.

- Give each chain member bounded repair authority once in its plan (per the recipe's **Bounded task-needed fixes in new chain contracts**): small, localized repairs directly needed for that member, with recorded diagnosis, impact, regression coverage and passing validation. It excludes unrelated cleanup, other members' work, ambiguous behavior, public API redesign, material expansion and test suppression.
- Publish all members first, then edit successors exactly as the recipe says and verify schema, order, count and root discovery. Declaring links never approves, registers or starts tasks.
- Report **Links declared**, **Chain validated**, **Approval granted** and **Execution started** separately with real evidence.

### Prepared change, bookkeeping delivery

An epic assistant or a Cockpit friction session often already knows what a change should say: a small document, skill or prompt edit, a trivial code change, or analysis that already amounts to the finished content. Re-deriving it in a new task wastes that work and can lose quality, so the session may offer to write the content and hand it to a task that validates and delivers it. The session supplies content on a best-effort basis; the task owns quality assurance. If material decisions or substantial discovery remain, use an ordinary task instead. Other session types do not use this route.

1. **Offer, then wait.** Name the change, why preparing it here beats delegating, and what the delivery task will do. Prepare it only after the operator confirms this route for this change. A generic request to create a task, approval of a ticket proposal, a friction entry, A3, Start or silence is not confirmation.
2. **Write the content, nothing more.** Copy only the files you change from the current base (for example `git show origin/<base>:<path>`) into the session's resolved `scratch.noindex/` scratch and edit them there, including the tests and documents you can see the change affects. Do not install dependencies, build, run test suites or CI, or set up an environment: an untested patch is the expected result, and the delivery task validates it. Never write to a primary checkout, a protected or base branch or another task's worktree, and do not commit, push or open a PR. Read-only source inspection is unchanged.
3. **Store the handoff** in the primary workspace's `artifacts/<epic-id>/<short-name>/`: `HANDOFF.md`, the whole change as one patch (`git diff --binary`) and the task-creation request file. `HANDOFF.md` gives no validation commands or results, because the task chooses validation as it would for its own change. It states:
   - the repository, base commit, the patch's SHA-256 and the changed files;
   - the outcome the operator agreed and the reasons for it, so that a later fix can keep it;
   - what you did not check and what the change probably affects, such as tests that pin the old wording;
   - the release-note text, or the no-note reason;
   - content deliberately dropped, decisions left open, and any further delivery such as a selected-workspace alignment PR.
4. **Delegate creation, then delete the scratch.** Use `pivan-harness task-create-session`, passing the handoff path and a compact summary as idea data, plus a proposed `slug` when possible. The task packet links the handoff instead of copying it, and is a small one: a plan and a checklist, no spec. App defaults apply unless the operator chooses models or autostart. Scratch outside a task is never cleaned automatically, so remove what you created once the handoff is stored.
5. **The delivery task** checks the patch hash, applies the patch as its starting point (`git apply --index --3way`) and from there works as an ordinary implementation task. It prepares dependencies, chooses validation for the files changed (skills and prompts are app-assembly inputs, not docs-only) and fixes what validation finds, including an apply conflict, a test that pins replaced wording or a formatting failure. Fixes keep the agreed outcome and are recorded in the trace; a fix that would change that outcome is a question for the operator under [bounded implementation deviation](SKILL.md#bounded-implementation-deviation). It adds the release note and delivers under the [unified run contract](SKILL.md#unified-run-contract): smoke, impact review, gates and [delivery before completion](SKILL.md#delivery-before-agent-completion) apply as for any task.

## Start a new iteration

1. Read the task's current checklist, plan and trace.
2. Decide: new scope within the same goal stays in this task; materially different scope becomes a new task.
3. Lock the task with `pivan-harness lock <task>/.lock` and ask the operator what the iteration covers.
4. Update `plan.md` before touching code, then extend `checklist.md` with the new phases, repos or deliverables. Never create version folders.
5. Run `pivan-harness sync-progress <epic-slug> <task-id>`.

## Reopen a Done task

When the operator decides that follow-up still serves the same goal, reopen the
Done task. Use a new task for materially different scope; use the normal iteration
flow above for an unfinished task. Do not edit closure fields or reopen a Cancelled task.

```bash
pivan-harness task-reopen <task-path> --reason "Why it needs follow-up" --item "What remains"
```

Repeat `--item` for more work. The command records the follow-up in the checklist
and returns an existing Kanban card to Implementation. If an effect is partial,
inspect it and resolve the named failure before rerunning with the same reason and
items. See the [CLI contract](https://github.com/eye1/pivan/blob/main/docs/pivan-harness-cli.md#reopen-a-done-task)
for eligibility, `--dry-run` and recovery. Then use normal Start or Resume when
separately authorized; reopening never starts a worker or approves a successor.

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
   pivan-harness task-finalize <task-path> --close-authorized [--judgment "<concise completion judgment>"] [--next-action "<what remains>"]
   ```

   For a Kanban task, when `--capabilities` advertises `nextAction`, pass what genuinely remains: `--next-action "Nothing remains."` or the specific obligation the operator accepted as unfinished. Omit the option for non-Kanban tasks. For later corrections, use `kanban-transition --bookkeeping`.

   `--close-authorized` states your actual authority; it does not bypass a selected close gate. `--judgment` is optional text. The finalizer runs a read-only scratch hygiene check; warnings don't block, but a proven large misplacement refuses until reviewed (`pivan-harness task-scratch hygiene <task> --json` explains).

3. Report the result:
   - `RESULT: finalized` — Done is recorded; state separately any unfinished delivery and adverse facts.
   - `RESULT: finalized-partial` — some state persisted but a later write, sync or tail failed. Inspect the files and printed effects, keep locks and resources as found, and do not claim rollback or retry blindly.
   - Refusal or error — name the requested action, the concrete problem and the supported next step. Never force-delete a foreign lock, pre-mark Done or erase evidence to get success.
