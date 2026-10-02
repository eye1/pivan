# rh-task helper — task lifecycle

Read this helper for task creation, release, and close ceremonies.

## List tasks

Read only the active epic's `INDEX.md`. Print its table as-is. No checklist reads, no recalculation, no writes.

## Create a new task

Operator-driven task creation uses the remote-visible stub helper. E0001 auto-generated proposed stubs are a different path; use `e0001-proposals.md` instead.

1. Ask the user to describe the task. Do not create files until there is enough context for a title and slug.
2. Publish a remote-visible minimal stub:

   ```bash
   pivan-harness create-task-stub epics/E000N-<epic-name> <slug> --title "<Task title>" --json
   ```

   The helper fetches/pulls `origin/main`, reserves the ID, writes schema-valid root task stubs, records `**Created by:** <git config user.name>` from the workspace Git config (failing instead of guessing when unavailable), verifies the checklist, syncs generated summaries, commits only the stub/generated summary paths, and pushes to `origin/main`.

3. Expand `plan.md` before checklist expansion or execution. Include the durable task contract: goal/problem, desired outcome, scope/non-goals, acceptance criteria, analyzed context, constraints, risks, assumption resolutions, and high-level implementation strategy. Plan phase names/sequence may align with the checklist, but do not put the granular per-item execution checklist or the code-level technical specification in `plan.md`.
4. Decide whether the finalized task needs a standalone technical specification. Create `tech-spec.md` when the task's primary execution changes tracked application or harness implementation: source code, tests, scripts, configuration, workflows, schemas, build/install behavior, or packaged runtime behavior. Mixed tasks with implementation work are applicable. Docs-only tasks, durable research/audit/report deliverables, and bounded mechanical/operational actions with no implementation component are exempt; record `Technical specification: not applicable — <reason>` instead of creating an empty artifact.
5. For applicable tasks, write `tech-spec.md` with navigation back to `checklist.md` and `plan.md`, a task heading, and these compact sections: Execution outcome and guardrails; Current behavior and evidence; Target files and symbols; Required behavior; Interfaces and data shapes; Edge cases and rejected cases; Tests and validation; Compatibility, rollout, and observability; Open technical decisions; Coder deviation authority. Inapplicable sections may say `Not applicable — <reason>`. Do not invent unproven code details; unresolved material ambiguity remains a creation-time clarification blocker, while a bounded delegated decision belongs under open technical decisions with constraints.
6. Decide status before rewriting `checklist.md`:
   - `🟡 Not started` — default for ordinary newly-created tasks.
   - `🟡 In progress` — only when the operator explicitly asks to start immediately and all gates pass.
   - `🔵 Proposed` — reserved for E0001 harness-improvement proposal stubs only.
   - E0001 user-initiated harness tasks: when the operator explicitly creates an E0001 task (not an auto friction-scan proposal), require a **Target layer** table and a best-effort preliminary **Cost estimate** in `plan.md`, then finalize as `🟡 Not started`. The complete creation contract is the approval; do not impose a `🔵 Proposed` gate. Auto friction-scan proposals still use `🔵 Proposed` via `e0001-proposals.md`.
7. Rewrite `checklist.md` with canonical H1/nav/status/progress/goal/phase sections. Preserve the stub's `**Created by:**` metadata line in the status metadata block. The checklist owns current execution state and granular actionable checkbox items; it should not duplicate the plan's acceptance criteria, analyzed context, risk narrative, assumption-resolution narrative, or technical specification. Include `**Task creation state:** finalized` after full expansion and link `tech-spec.md` when applicable or record the exemption reason.
8. Run `pivan-harness checklist verify <path>`. The verifier rejects `creating` task checklists without non-empty `**Created by:**`; do not remove the helper-written creator metadata before verification.
9. For finalized new tasks, run `pivan-harness plan-checklist-lint <task-dir>` to catch duplicated checklist-style action steps in `plan.md` while allowing shared phase names/high-level sequencing.
10. Keep `trace.md` as the standard nav/heading unless there is real trace activity to append.
11. Verify `plan.md`, `checklist.md`, `trace.md`, and any applicable `tech-spec.md` have nav links.
12. Update `epic.md` only if the new task introduces workstreams or motivations not already described.
13. Run `pivan-harness sync-progress <epic-slug> <task-id>`.

### Requested executable chains

Distinguish dependencies, executable declarations and consent; clarify ambiguous dependency-only requests. Explicit chain requests authorize declarations, not execution. Before metadata mutation, resolve source through the epic catalog and read `docs/task-successors.md` → **Guided creation recipe**, including **Bounded task-needed fixes in new chain contracts**. Missing documentation/validation blocks the action.

That owner defines prospective, member-local repair authority (including pre-existing bugs and test flakiness), diagnosis/bounded impact/regression coverage, saved gates and no extra HITL turn for eligible repairs after execution authorization. Do not retrofit existing tickets, broaden standalone authority, suppress tests or bypass protection/failed guardrails.

Publish every contract; preserve complete canonical metadata/gates, agreeing predecessor blockers, terminal omission and exact schema/order/count/root-discovery checks. Do not truncate unexpected edges; prose/blockers alone cannot verify a chain. Finish all members' creator sweeps before a separately authorized opt-in handoff. Declaration-only creation never approves, registers or starts.

Report **Links declared**, **Chain validated**, **Approval granted** and **Execution started** separately with evidence/capability limits. Manual Start owns approval absent independent supported opt-in consent.

## Start a new iteration

1. Find `TNNNN-*/` within the active epic.
2. Read current checklist and root task state to understand what was done.
3. Determine whether the next iteration is new scope within the same root task state or should be a new task.
4. Claim the lock with `pivan-harness lock <task>/.lock`.
5. Do not create a version folder; update root `plan.md`/`trace.md`/`checklist.md` or create a new task when scope changed materially.
6. Ask the user what the new iteration covers.
7. Write `plan.md` before touching code.
8. Update navigation to the current root artifacts; never create versioned task-state folders.
9. Preserve prior trace history and append new execution deltas.
10. Update checklist if scope now covers new repos/files/deliverables.
11. Sync generated progress with `pivan-harness sync-progress <epic-slug> <task-id>`.

## Release a task lock

Preconditions:

1. Lock must exist; if not, report that the task is already available.
2. Lock owner must match `git config user.name`, unless the operator explicitly requests force release.

Release ceremony:

1. Run the task-state sweep.
2. Append a concise trace entry with the installed helper (use the `task-state.md` Step 1 body-file path instead when an optional note contains shell-sensitive Markdown):

   ```bash
   pivan-harness trace append <task>/trace.md \
     --note "released by {owner}" \
     --bullet "Released lock — task available for pickup."
   ```

   Add another `--bullet` for a simple optional note; use a body file for shell-sensitive Markdown.

3. Delete `.lock`.
4. Do not edit `INDEX.md` or `README.md`; lock release does not change progress.
5. Report that the task is available for pickup.

## Close preconditions

Refuse to close if any fail:

1. **Close authorization** — close only when the active run contract authorizes lifecycle close. Operator confirmation is required when the run contract includes a lifecycle-close HITL gate, when no run contract exists and HITL gates were not selected, or when another human gate remains. In dispatcher-managed Kanban, terminal verifier `RESULT: close-eligible` is sufficient only when no task/epic/deploy/protected-branch-bypass/failed-guardrail/scope-change/human-review gate remains.
2. **Completion evidence exists** — require evidence appropriate to scope: merged PR plus deploy verification when deployment is in scope; relevant harness CI/guardrails green on the PR head or merged commit for harness/control repo or protocol-file changes; built/signed artifact plus guardrails when an app build is the deliverable. Operator-approved guardrail bypasses must be recorded explicitly.
3. **Release-note decision recorded for repo-changing tasks** — for each affected repo, check for `RELEASE_NOTES.md`, `CHANGELOG.md`, `.changeset/`, or repo-specific docs. Add/update the required entry or record why no note is required.
4. **Task-scoped dev-server processes stopped or justified** — if localhost dev servers/smoke apps were launched, stop them before close or run `pivan-harness dev-process-audit --commands` and record cleanup/keep evidence. Never use broad `pkill -f node`, `pkill -f npm`, or repo-name patterns.
5. **No open PRs unless merge is allowed and performed first** — do not use close to decide merge eligibility. Evaluate run contract, HITL gates, and repo safe-auto-merge policy first.
6. **Source evidence retained through close** — keep every recorded source worktree, task-scratch `source-worktrees/<repo>` alias and required log inspectable until terminal verifier/finalizer consumes delivery evidence. This includes docs changes with recorded source evidence; genuinely no-source work has no nonexistent worktree requirement. If close is gated, retain evidence with the concrete keep reason. Only after successful finalization remove task worktrees/branches through approved Git helpers and record cleanup truth. Do not use `rm -rf`; legacy roots require explicit reviewed handling.
7. **No foreign lock** — if `.lock` exists and owner differs from `git config user.name`, stop unless the operator explicitly force-claims/releases.

For contracted Kanban autoclose, any failed precondition is not a close. Set `kanban.json` to the matching `needs-operator`, `failed`, or `blocked` state with exact evidence.

## Close ceremony

1. Run the final task-state sweep. The final sweep must explicitly harvest what the just-finished task taught the harness/process, not only overt corrections or retries. Step 0 creates any harness/epic proposals automatically.
2. Confirm all phase work complete or explicitly item-cancelled (pending descendants still block), delivery/evidence/human gates satisfied and close authorized. Leave the checklist `🟡 In progress`; the finalizer owns Done. Current compatible execution requires schema3/journal2 and structured delivery; missing/non-Kanban/historical metadata is not implicitly invented or adopted. Older actually in-flight workers retain installed-profile restrictions. No succeeded-worker or Done-evidence ritual grants closure.
3. Run:

   ```bash
   pivan-harness task-finalize <task-path> --close-authorized [--pr-json <workspace>/tmp/<epic-id>/<task-id>/pr-<number>.json]
   ```

   Keep exact repository-bound provider PR JSON in task scratch; all recorded PRs need proof, not a selected subset. Before close use the structured action assessment in `rh-task` → **Current execution contract**. Do not fabricate metadata or channels for non-Kanban/historical tasks; resolve unsupported capability as a real limitation.

   The finalizer owns assessment, idempotent dependency/index sync, durable closure and lock release. Native acknowledgment and independently approved successor acceptance remain separate. `Closure: closed` with pending/unavailable acknowledgment is still closed; repeated close reads the receipt without replaying effects. Retain source worktrees/aliases and log evidence until this succeeds, then perform safe cleanup.

4. Route helper results:
   - `RESULT: finalized` — report durable closure, cleanup and acknowledgment separately.
   - Where supported, `RESULT: closed-cleanup-pending` with verified `Closure: closed` is closed but cleanup pending/refused, not a reopened task or notification success. Preserve evidence; resolve only the unchanged owned cleanup tail under its reported gates. Read the source delivery **Public contract** before retry; source support does not upgrade installed finalizers.
   - `RESULT: needs-operator`, `blocked`, `failed`, or `safe-to-continue` — do not manually delete the lock or mark Done; follow the printed blocker/next action and update Kanban accordingly.
