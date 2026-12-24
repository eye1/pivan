# task helper — task creation

Read only the section for the flow you are running: creating a task, [where improvements belong](#where-improvements-belong), [requested executable chains](#requested-executable-chains) or a [prepared change](#prepared-change-bookkeeping-delivery).

## Create a new task

Resolve [where improvements belong](#where-improvements-belong) before drafting a ticket from friction or session learnings. When a ticket is warranted, use ordinary intake and leave a complete `🟡 Not started` task. After publication, [mark source friction](task-state.md#mark-a-friction-entry-processed).

1. **Understand the request.** Establish the outcome from the request and the settled conversation; ask only for missing material context. For engineering work apply [intent-first formation](#intent-first-engineering-formation) first. Never publish a stub from ambiguous intent just because a title can be invented.
2. **Classify and publish a stub.** Run `pivan-harness kanban-classification-values <epic-path>`. Choose one work type (kind of change) and one area (part of the project affected). Suggestions are optional; use free text when none fits.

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

3. **Write `plan.md`** before the checklist, sized to the change: [documentation → Task packet](../documentation/SKILL.md#task-packet) owns what each packet file holds, what to leave out and how large it should be. For Kanban tasks read [stage semantics](kanban-stages.md); stages describe purpose and grant no Start.
4. **Decide on `tech-spec.md`** with that guide. A small change gets a plan and a checklist only: write `Technical specification: not applicable — <reason>` in the checklist. Write a spec when the coder needs a technical contract the plan and the code do not give.
5. **Write the spec** (when needed), linking back to checklist and plan, with only the guide's sections that have task-specific content. A material ambiguity is a clarification blocker, not something to invent.
6. **Status:** `🟡 Not started` by default; `🟡 In progress` only when the operator explicitly asks to start now and all gates pass.
7. **Write `checklist.md`** with the canonical heading, navigation, status block (keep the helper's `**Created by:**` line), goal and phases (see [phase authoring](#checklist-phase-authoring)). Do not duplicate the plan. Link the spec or record that there is none. Do [whole-packet reconciliation](#whole-packet-reconciliation) before setting `**Task creation state:** finalized`.
8. **Leave it unstarted.** If Kanban metadata is created, use Dispatcher-managed / A3 defaults, keep explicit choices and saved HITL gates, and leave scheduler/owner/run fields null.
9. **Finish:** retain genuine accepted attachments (including text) in `artifacts/<epic>/<task>/`.
   - **Exception — guided Create screenshots are temporary evidence.** Per ticket, run `pivan-harness task-scratch import-input-images <absolute-new-task-path> --image <absolute-manifest-path>` for relevant images (repeat `--image`; use paths literally). A nonzero exit or broken link blocks readiness and autostart; report the blocker, not a fallback. Inspect the copies, record essential interpretation and verification, and put the printed links in checklist **Notes** and the spec (plan if exempt). Disclose that the copies are local-only and links can break after evidence expiry. No upload, commit or use as smoke proof.
   - Run `pivan-harness task-creation-check "<absolute-task-path>"` on the finished packet. It grants no Start.
   - Change `epic.md` only for new workstreams or motivations. [Sync progress](task-state.md#4-sync-generated-progress).

### Intent-first engineering formation

A proportionate reasoning sequence, not a form or approval ceremony:

1. Establish the intended user-visible change and the workflow that must stay the same. Keep operator requirements, observed constraints and your own proposals distinct.
2. Inspect the relevant current code, data and docs within your read boundaries. For nontrivial behavior, find its existing owner and module seam (inputs, outputs, dependencies, effects). Explain why a new owner is needed, if one is; new data alone does not need a new lifecycle or platform.
3. For consequential unresolved choices in workflow, automation, policy, data meaning or architecture, offer concrete options with a recommendation and wait for the operator before finalizing that scope. A default, silence or your own spec is not acceptance. Reuse settled decisions; ask again only for a newly evidenced material gap.
4. Then finalize scope and detail in their owning files. Trivial work can do this briefly; bounded technical choices can be delegated to the coder. For deterministic sweeps, cleanups, audits and pattern migrations, apply [exhaustive area-scoped planning](#exhaustive-area-scoped-planning).

Use [pragmatic-engineering](../pragmatic-engineering/SKILL.md) for speculative mechanisms and hidden policy, [clean-code](../clean-code/SKILL.md#separation-of-concerns-first) for responsibility design, and [delivery-engineering](../delivery-engineering/SKILL.md#small-batch-planning-and-scope-alarms) for batch size and scope alarms.

### Exhaustive area-scoped planning

For deterministic sweeps, cleanups, audits and pattern migrations where a rule identifies qualifying instances across code, tests, scripts or docs:

- **Drive thoroughness, not a sampled slice.** Do not settle for one file suffix, subdirectory or partial search that looks complete while leaving clear in-scope instances behind. Check adjacent source, test, script and helper trees that can hold the pattern, and include them or state explicit exclusions in non-goals.
- **Scope by area and rule, never an incomplete file ceiling.** Specify: (1) the **areas, directories or layers** in scope and explicit exclusions; (2) the **classification rules** (what qualifies to change or remove versus retained invariants, contracts and safety assertions that stay); and (3) **exhaustive discovery expectations** across every in-scope area.
- **Label examples non-exhaustive.** List discovered files or matches only as non-exhaustive examples, never as a hard file ceiling (distinct from operator-approved exact-target deletion of whole dead-code units).
- **Assign worker discovery ownership.** State that the worker owns systematic search across every in-scope area and case-by-case judgment against the rules under [exhaustive area-scoped execution](SKILL.md#exhaustive-area-scoped-execution), without unrelated cleanup, weakened invariants or unapproved scope expansion.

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

For multi-ticket intake, keep dependency order, executable chain declarations and execution consent distinct; ask when a dependency-only request is ambiguous. An explicit chain request authorizes declaration only. Before writing chain metadata, read source [task successors](https://github.com/eye1/pivan/blob/main/docs/task-successors.md) → **Guided creation recipe**; if unavailable, stop rather than guess.

- Give each chain member bounded repair authority once in its plan (per the recipe's **Bounded task-needed fixes in new chain contracts**): small, localized repairs directly needed for that member, with recorded diagnosis, impact, regression coverage and passing validation. It excludes unrelated cleanup, other members' work, ambiguous behavior, public API redesign, material expansion and test suppression.
- Publish all members first, then edit successors exactly as the recipe says and verify schema, order, count and root discovery. Declaring links never approves, registers or starts tasks: never invoke `task-start`, `--approve-chain` or successor registration while declaring.
- Report **Links declared**, **Chain validated**, **Approval granted** and **Execution started** separately with real evidence.

### Prepared change, bookkeeping delivery

An epic assistant or a Cockpit friction proposal session can hand settled work to one task rather than have the worker derive it again. Offer the eligible choices in the existing conversation: prepared implementation (a patch for a small change), a precise implementation plan, or both. A usable plan records the agreed outcome, scope and non-goals, implementation approach and acceptance criteria. If material decisions or substantial discovery remain, use ordinary intake. Other session types do not use this route.

1. **Offer, then wait.** Name the change, what you would prepare and what the worker would finish. Prepare it only after the operator confirms the handoff and its chosen inputs for this change. A generic request to create a task, approval of a ticket proposal, a friction entry, A3, Start or silence is not confirmation.
2. **Prepare content only.** For a patch, copy only the files you change from the current base (for example `git show origin/<base>:<path>`) into the session's resolved `scratch.noindex/` scratch and edit them there, including affected tests and docs. For a plan, record the settled approach without implementing it. Do not install dependencies, build, run test suites or CI, or set up an environment. Never write to a primary checkout, a protected or base branch or another task's worktree, and do not commit, push or open a PR. Read-only source inspection is unchanged.
3. **Store the handoff** in the primary workspace's local-only `artifacts/<epic-id>/<short-name>/`: `HANDOFF.md`, the task-creation request file and, if selected, the prepared inputs. Include the implementation plan in `HANDOFF.md` or link its retained file there. For a patch, retain the whole prepared diff (`git diff --binary`) and record its SHA-256 and changed files. In `HANDOFF.md` name the selected inputs, repository and base commit, agreed outcome and rationale, remaining agreed work, deliberately omitted content and any further delivery. Note likely impact, what was not checked, and release-note text or the no-note reason. Do not include validation commands or results; the worker selects and runs validation. Retain the files locally; do not commit or upload them.
4. **Delegate through guided Create.** Use `pivan-harness task-create-session`, passing the handoff path and a compact summary as `idea` data, plus a proposed `slug` when possible. Use the shared GUI launch questionnaire for unstated choices; preparation and creation are not Start consent. Before finalizing, the creator checks the selected inputs, resolves missing or conflicting inputs with the operator if needed, carries settled decisions forward, and links the handoff and this procedure from the task plan instead of copying the artifacts. The checklist names the implementation and delivery work, not a review of the handoff. Use normal packet checks and sizing. Scratch outside a task is never cleaned automatically, so remove what you created once the handoff is stored.
5. **The worker** opens the linked handoff before changing source. An existing patch handoff without a named choice is implementation only. If an expected input is missing, unreadable, invalid or materially conflicts with another input or the agreed scope, stop the affected work and resolve it before proceeding. Don't silently drop an input, choose between conflicting instructions or treat an artifact as authority to expand scope or evidence of completion.
   - **Implementation only:** verify the patch hash, apply it as the starting point (`git apply --index --3way`), then validate, repair as needed and deliver.
   - **Plan only:** implement and deliver the settled plan directly. No patch required; don't re-plan settled work.
   - **Both:** start with the verified patch and use the plan for intent, scope and any remaining agreed work.

   The worker owns environment setup, validation (skills and prompts are app-assembly inputs, not docs-only), repairs and the release note. Keep the agreed outcome when resolving an apply conflict, updating a test that pins old wording or fixing formatting; record repairs in trace and follow [bounded implementation deviation](SKILL.md#bounded-implementation-deviation) if the outcome would change. Deliver under the [unified run contract](SKILL.md#unified-run-contract), including smoke, impact review, gates and [delivery before completion](SKILL.md#delivery-before-agent-completion).
