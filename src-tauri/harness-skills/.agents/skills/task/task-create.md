# task helper — task creation

Read only your flow: creation, [improvements](#where-improvements-belong), [chains](#requested-executable-chains) or [prepared changes](#prepared-change-bookkeeping-delivery).

## Create a new task

[Route improvements](#where-improvements-belong) before drafting from friction or learnings. Use ordinary intake for warranted work; leave a complete `🟡 Not started` task and [mark source friction](task-state.md#mark-a-friction-entry-processed) after publication.

1. **Understand the request.** Use the request and settled conversation to establish the outcome; ask only for missing material context. Check [whether the fix belongs](#question-the-rule-before-fixing) before designing. For engineering, use [intent-first formation](#intent-first-engineering-formation). Never publish a stub from ambiguous intent.
2. **Classify and publish a stub.** Run `pivan-harness kanban-classification-values <epic-path>`. Choose one work type (kind of change) and area (part affected); use free text if no suggestion fits.

   ```bash
   pivan-harness create-task-stub "<epic-path>" "<slug>" --title "<Task title>" \
     --work-type "<work type>" --area "<area>" --brief "<one-sentence outcome>" --json --allow-pending
   ```

   It pulls `origin/main`, reserves the ID, writes the stub with `**Created by:**` from Git config and classification in `kanban.json`, syncs summaries, then commits and pushes to `origin/main`. Exit codes:
   - **0 `published`** — done.
   - **2 `pending`** — local files are verified but publication is not. Continue preparing the packet, then run `pivan-harness create-task-stub --reconcile <absolute-requestPath> --json` to confirm publication.
   - **3 `uncertain`** — stop dependent steps and reconcile that exact request.
   - **1** — ordinary failure.

   Never reserve a second ID, renumber, or adopt a matching manual ticket. Do not Start a task whose publication is not verified. Details: source [task publication recovery](https://github.com/eye1/pivan/blob/main/docs/cli/task.md#task-publication-recovery).

3. **Write `plan.md`** before the checklist. [Task packet](../documentation/SKILL.md#task-packet) owns content, omissions and size. For Kanban, read [stage semantics](kanban-stages.md): purpose, not Start authority.
4. **Decide on `tech-spec.md`** with that guide. Small changes get only a plan and checklist: write `Technical specification: not applicable — <reason>` in the checklist. Write a spec when the coder needs a technical contract the plan and the code do not give.
5. **Write the spec** if needed, linking to checklist and plan. Use only sections with task-specific content. Clarify material ambiguity; don't guess.
6. **Status:** `🟡 Not started` by default; `🟡 In progress` only when the operator explicitly asks to start now and all gates pass.
7. **Write `checklist.md`** with canonical heading, navigation, status (keep `**Created by:**`), goal and [phases](#checklist-phase-authoring). Don't copy the plan. Link the spec or note its absence. [Check the whole packet](#whole-packet-reconciliation) before `**Task creation state:** finalized`.
8. **Leave it unstarted.** If Kanban metadata is created, use Dispatcher-managed / A3 defaults, keep explicit choices and saved HITL gates, and leave scheduler/owner/run fields null.
9. **Finish:** retain accepted attachments (including text) in `artifacts/<epic>/<task>/`.
   - **Guided Create screenshots are temporary evidence.** Per ticket, run `pivan-harness task-scratch import-input-images <absolute-new-task-path> --image <absolute-manifest-path>` for relevant images (repeat `--image`; use paths literally). Nonzero exit or broken link blocks readiness and autostart: report it, no fallback. Inspect copies, record essential interpretation and verification, and put printed links in checklist **Notes** and spec (plan if exempt). Say they're local-only and links may break after expiry. Don't upload, commit or use as smoke proof.
   - Check the finished packet with `pivan-harness task-creation-check "<absolute-task-path>"` (not Start consent).
   - Change `epic.md` only for new workstreams or motivations. [Sync progress](task-state.md#4-sync-generated-progress).

### Question the rule before fixing

First name what went wrong for a person without naming the rule, check or tool that reported it. A block it caused is not itself harm. Name the cause, cite the evidence and show how the fix addresses it. Watch for these signals:

- Without the rule, nobody would have been harmed.
- The fix is much bigger than the harm or what the rule protects.
- The fix makes failure rarer, not impossible, and needs its own warnings, limits or exceptions.
- A simpler way was ruled out without a reason or by someone other than the operator.
- Each round adds limits or special cases rather than shrinking the fix.

Name any signals and the simpler option. Answer each signal with evidence or an informed operator choice; a coordinator's limit can be challenged. If several signals remain unanswered, ask whether to keep, change or remove the rule. Wait for the operator's decision before publishing.

### Intent-first engineering formation

Use these steps in proportion to the change; no separate form:

1. Name the user-visible change and workflow to preserve. Separate operator requirements, observed constraints and your proposals.
2. Read relevant current code, data and docs within your read boundaries. For nontrivial behavior, find its owner and seam (inputs, outputs, dependencies, effects). Justify any new owner; new data alone needs no new lifecycle or platform.
3. For consequential open choices in workflow, automation, policy, data meaning or architecture, offer options and a recommendation; wait for the operator before settling that scope. Defaults, silence or your own spec aren't acceptance. Reuse decisions unless new evidence shows a material gap.
4. Record the settled scope and details in the files that own them. Be brief for trivial work; leave bounded technical choices to the coder. For deterministic sweeps, cleanups, audits and pattern migrations, use [area-scoped planning](#exhaustive-area-scoped-planning).

Use [pragmatic-engineering](../pragmatic-engineering/SKILL.md) for speculative mechanisms and hidden policy, [clean-code](../clean-code/SKILL.md#separation-of-concerns-first) for responsibility design, and [delivery-engineering](../delivery-engineering/SKILL.md#small-batch-planning-and-scope-alarms) for batch size and scope alarms.

### Exhaustive area-scoped planning

For deterministic sweeps, cleanups, audits and pattern migrations where a rule identifies qualifying instances across code, tests, scripts or docs:

- **Drive thoroughness, not a sampled slice.** Do not settle for one file suffix, subdirectory or partial search that looks complete while leaving clear in-scope instances behind. Check adjacent source, test, script and helper trees that can hold the pattern, and include them or state explicit exclusions in non-goals.
- **Scope by area and rule, never an incomplete file ceiling.** Specify: (1) the **areas, directories or layers** in scope and explicit exclusions; (2) the **classification rules** (what qualifies to change or remove versus retained invariants, contracts and safety assertions that stay); and (3) **exhaustive discovery expectations** across every in-scope area.
- **Label examples non-exhaustive.** List discovered files or matches only as non-exhaustive examples, never as a hard file ceiling (distinct from operator-approved exact-target deletion of whole dead-code units).
- **Assign worker discovery ownership.** State that the worker owns systematic search across every in-scope area and case-by-case judgment against the rules under [exhaustive area-scoped execution](SKILL.md#exhaustive-area-scoped-execution), without unrelated cleanup, weakened invariants or unapproved scope expansion.

### Whole-packet reconciliation

Before finalizing, check the whole packet against the accepted conversation, not just its latest summary. In the owning sections keep the change, unchanged behavior, scope, non-goals, settled and bounded open choices, rejected proposals and operator corrections. Resolve contradictions; don't revive rejected work or drop constraints when shortening. The coder must understand the boundary without the conversation. Structure checks don't prove agreement.

### Checklist phase authoring

- Give each phase one outcome and a dominant [Kanban stage](kanban-stages.md). Phases may share stages; skip or revisit stages rather than mirroring columns.
- Use observable outcomes the worker can tick one at a time and resume from, not a box per command or write.
- Record milestones, evidence, failures and changed controls, not repeated state. Current operational state lives only in `kanban.json`.
- Check delivery, evidence and resource disposition before finalizing. Finalization is not a checkbox.
- Use the actual destination for docs-only or no-PR work; non-Kanban work gains no scheduler.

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

For multi-ticket intake, keep dependency order, executable chain declarations and execution consent distinct; ask when a dependency-only request is ambiguous. An explicit chain request authorizes declaration only. Before writing chain metadata, read source [task successors](https://github.com/eye1/pivan/blob/main/docs/task-successors.md) → **Guided creation recipe**; if unavailable, stop rather than guess.

- Give each chain member bounded repair authority once in its plan (per the recipe's **Bounded task-needed fixes in new chain contracts**): small, localized repairs directly needed for that member, with recorded diagnosis, impact, regression coverage and passing validation. It excludes unrelated cleanup, other members' work, ambiguous behavior, public API redesign, material expansion and test suppression.
- Publish all members first, then edit successors exactly as the recipe says and verify schema, order, count and root discovery. Declaring links never approves, registers or starts tasks: never invoke `task-start`, `--approve-chain` or successor registration while declaring.
- Report **Links declared**, **Chain validated**, **Approval granted** and **Execution started** separately with real evidence.

### Prepared change, bookkeeping delivery

An epic assistant can hand settled work to one task rather than have the worker derive it again. Offer the eligible choices in the existing conversation: prepared implementation (a patch for a small change), a precise implementation plan, or both. A usable plan records the agreed outcome, scope and non-goals, implementation approach and acceptance criteria. If material decisions or substantial discovery remain, use ordinary intake. Other session types do not use this route.

1. **Offer, then wait.** Name the change, what you would prepare and what the worker would finish. Prepare it only after the operator confirms the handoff and its chosen inputs for this change. A generic request to create a task, approval of a ticket proposal, a friction entry, A3, Start or silence is not confirmation.
2. **Prepare content only.** For a patch, copy only the files you change from the current base (for example `git show origin/<base>:<path>`) into the session's resolved `scratch.noindex/` scratch and edit them there, including affected tests and docs. For a plan, record the settled approach without implementing it. Do not install dependencies, build, run test suites or CI, or set up an environment. Never write to a primary checkout, a protected or base branch or another task's worktree, and do not commit, push or open a PR. Read-only source inspection is unchanged.
3. **Store the handoff** in the primary workspace's local-only `artifacts/<epic-id>/<short-name>/`: `HANDOFF.md`, the task-creation request file and, if selected, the prepared inputs. Include the implementation plan in `HANDOFF.md` or link its retained file there. For a patch, retain the whole prepared diff (`git diff --binary`) and record its SHA-256 and changed files. In `HANDOFF.md` name the selected inputs, repository and base commit, agreed outcome and rationale, remaining agreed work, deliberately omitted content and any further delivery. Note likely impact, what was not checked, and release-note text or the no-note reason. Do not include validation commands or results; the worker selects and runs validation. Retain the files locally; do not commit or upload them.
4. **Delegate through guided Create.** Use `pivan-harness task-create-session`, passing the handoff path and a compact summary as `idea` data, plus a proposed `slug` when possible. Use the shared GUI launch questionnaire for unstated choices; preparation and creation are not Start consent. Before finalizing, the creator checks the selected inputs, resolves missing or conflicting inputs with the operator if needed, carries settled decisions forward, and links the handoff and this procedure from the task plan instead of copying the artifacts. The checklist names the implementation and delivery work, not a review of the handoff. Use normal packet checks and sizing. Scratch outside a task is never cleaned automatically, so remove what you created once the handoff is stored.
5. **The worker** opens the linked handoff before changing source. An existing patch handoff without a named choice is implementation only. If an expected input is missing, unreadable, invalid or materially conflicts with another input or the agreed scope, stop the affected work and resolve it before proceeding. Don't silently drop an input, choose between conflicting instructions or treat an artifact as authority to expand scope or evidence of completion.
   - **Implementation only:** verify the patch hash, apply it as the starting point (`git apply --index --3way`), then validate, repair as needed and deliver.
   - **Plan only:** implement and deliver the settled plan directly. No patch required; don't re-plan settled work.
   - **Both:** start with the verified patch and use the plan for intent, scope and any remaining agreed work.

   The worker owns environment setup, validation (skills and prompts are app-assembly inputs, not docs-only), repairs and the release note. Keep the agreed outcome when resolving an apply conflict, updating a test that pins old wording or fixing formatting; record repairs in trace and follow [bounded implementation deviation](SKILL.md#bounded-implementation-deviation) if the outcome would change. Deliver under the [unified run contract](SKILL.md#unified-run-contract), including smoke, impact review, gates and [delivery before completion](SKILL.md#delivery-before-agent-completion).
