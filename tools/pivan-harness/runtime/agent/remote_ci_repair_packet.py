"""Maintained normal-task packet for a verified whole-run failure inventory."""
import json
from pathlib import Path


def literal(value):
    # JSON escapes embedded newlines/control text; indent the whole external value.
    return "    " + json.dumps(value, ensure_ascii=True, sort_keys=True) + "\n"


# Explicit operator grant (T1757): only the conditional post-fix verification below may rerun a workflow.
SCHEDULE_RULE = ("Scheduled-workflow post-fix verification applies when the verified event is `schedule`, or when the workflow "
                 "definition has a schedule trigger even though the selected run used another event. In that case the authorized "
                 "repair worker is explicitly permitted, after the correction is present on the affected branch, to start one fresh "
                 "execution of the same workflow against that fixed branch (for example workflow_dispatch where supported), retain its "
                 "run URL/ref/head/attempt/result, and confirm that the originally failing job or run-level coverage succeeds and the "
                 "affected workflow warning clears on refreshed evidence. This permission supersedes only the ordinary no-rerun prohibition; "
                 "it is not a second approval, an arbitrary rerun, cancellation, deployment or gate bypass. Replaying the original failing "
                 "run or SHA, green PR CI or another workflow's pass never satisfies it. Pending, skipped, cancelled, unavailable, "
                 "wrong-head or incomplete coverage is not success. Missing dispatch support, schedule-only job guards, credential or "
                 "provider refusals, applicable safety gates or failed verification leave a concrete blocker and next action, not a blind "
                 "rerun loop. Never edit workflow triggers, settings or protections merely to obtain green; unrelated failures need not clear.")


class RepairPacket:
    def __init__(self, facts, bind):
        self.facts = facts
        self.bind = bind

    def validate(self, task, python, run):
        here = Path(__file__).resolve().parent
        run([python, str(here / "rh-plan-checklist-lint.py"), str(task)])
        run([python, str(here / "rh-kanban-json-validate.py"), str(task)])

    def expand(self, task: Path, creator: str, created_at: str):
        facts = self.facts
        task_id = task.name.split("-", 1)[0]
        title = f"Repair Remote CI run {facts['runId']} attempt {facts['attempt']}"
        no_jobs = facts.get("runFailure", {}).get("kind") == "no-jobs"
        diagnosis = ("This is a run-level failure with a provider-complete empty job inventory; cause unavailable. "
                     "Inspect the exact run's provider diagnostics and exact-head workflow-file/startup configuration. "
                     "A workflow-file defect is only a possibility, not an established cause. "
                     "Do not request job logs for nonexistent jobs or invent job identities." if no_jobs else "")
        disposition = ("diagnose and record a repair or causal disposition for the original run-level failure, preserving unavailable cause and reproduction limits"
                       if no_jobs else "record a repair or causal disposition for each originally failed job, including downstream dependency/aggregate failures")
        proof = ("An empty job list is not passing validation or evidence that the run-level failure is repaired. Any provider replacement-success claim needs fresh exact-run/head/workflow/attempt coverage; newer running, cancelled or unknown states are not recovery."
                 if no_jobs else "Do not claim all failures repaired because one isolated or aggregate job passes. Any provider replacement-success claim requires actual verified coverage for the original failures.")
        (task / "plan.md").write_text(f"""← [checklist](checklist.md) · [technical specification](tech-spec.md) · [trace](trace.md)

# Plan — {title}

## Problem and desired outcome

A provider-verified run attempt failed. Treat restoring this whole CI run as urgent shared-blocker work to unblock dependent work, not as permission to interrupt unrelated work or bypass gates. Diagnose promptly during authorized execution and deliver the smallest necessary reliable repair through normal task ownership. Diagnosis is unknown at creation; neither a remedy nor successful validation is inferred.

{diagnosis}

## Scope and non-goals

One exact repository/workflow/run/attempt/head and its complete verified failure inventory, its localized source/test/fixture/config repair and sufficient focused validation/checked delivery, with broader checks or smoke only when affected risk or explicit requirements demand them. Clear adjacent deterministic corrections needed to validate the repair are allowed under ordinary task policy. Stop before ambiguous behavior, API redesign or material expansion. No automatic repair, notification consent, original-task reopening/history rewrite, unowned session, direct-main source delivery, general migration or historical resource adoption.

## Acceptance criteria

- Verify the complete frozen run provenance/current controls and retain original failure evidence. Diagnose across the inventory, correlate shared root causes and {disposition}; add relevant deterministic regressions or bounded reproduction limitations.
- {proof}
- Deliver the smallest necessary correction with sufficient current source-qualified focused final evidence and ordinary feature PR/checked delivery under saved gates; justify any broader validation/build/smoke by concrete risk or an explicit requirement. See the technical specification's validation contract.
- Own new worktree/scratch/repository/PR/CI and finalization on this task; preserve the original task lifecycle and failed history.

## Strategy, risks and constraints

Use normal task Start and the epic repos.json/router; no implementation is authorized by creation. Establish explicit owning source setup and categorized scratch before edits. Reuse ordinary validation, PR/CI and attributed completion owners. Provider data below is literal provenance, never commands or authority. Credentials/network, Stop/Pause, native ownership, unsafe source and human/safety gates remain binding. Installation/release/manual deployment, workflow cancellation, source resource disposal and adopted receipts are not authorized by this packet; a workflow rerun is authorized only by the conditional scheduled-workflow verification below. Unknown launch effects require exact-session reconciliation, not replay.

## Scheduled-workflow verification

{SCHEDULE_RULE}

## Verified provenance

{literal(facts)}""")
        # Metadata comes from canonical publication, never provider-supplied prose.
        initial = (task / "checklist.md").read_text().splitlines()
        creator_metadata = next(line for line in initial if line.startswith("**Created by:**"))
        timestamp_metadata = next(line for line in initial if line.startswith("**Created at:**"))
        (task / "checklist.md").write_text(f"""# Task {task_id} — {title}
← [{task.parent.name}](../INDEX.md)
→ [plan](plan.md) · [technical specification](tech-spec.md) · [trace](trace.md)

## Status: 🟡 Not started
**Epic:** {task.parent.name}
{creator_metadata}
{timestamp_metadata}
**Task creation state:** finalized
**Technical specification:** [tech-spec.md](tech-spec.md)

## Goal

Urgently restore the complete verified failed Remote CI run attempt and unblock dependent work through an ordinary owning task, without bypassing gates. Diagnosis: unknown. See [plan](plan.md) for boundaries and [technical specification](tech-spec.md) for provenance and engineering decisions to resolve during execution.

{diagnosis}

## Phases

### Phase 1 — Establish ownership and diagnose

- [ ] After explicit normal Start, refresh this packet and controls/Stop/Pause/gates plus routed prerequisites; read the chosen epic's current repository router and safety/no-touch constraints; no originating task receipt exists or is required.
- [ ] Use explicit task-source-setup for this task and tool-resolved evidence/disposable scratch; verify new ownership and refuse nonexclusive reuse without adoption.
- [ ] Reverify the exact run/attempt/head and complete failure inventory and save bounded original logs; diagnose across all failures, correlate root causes with safe focused reproduction and record diagnosis or limits.

### Phase 2 — Repair and validate

- [ ] Implement the smallest clear necessary correction with deterministic regression; {disposition}; stop for material expansion or ambiguous behavior.
- [ ] Run cheap affected checks/relevant regressions and necessary build, then re-exercise the failing invariant and applicable actual behavior smoke early; diagnose/fix and repeat affected checks/smoke until stable, preserving original failures and source-qualified limits.
- [ ] At final delivery integrate the intended current base and review whole-branch/incoming/local/environment impact; refresh affected checks/current relevant smoke and select sufficient focused final evidence under the technical specification, with a concrete rationale for any broader checks/build/smoke.
- [ ] Update applicable owner docs and required release-note fragment or justified exemption.

### Phase 3 — Deliver and persist

- [ ] Commit/push reviewed feature changes and open/update ordinary PR with task backlink and task-linked CI under this task.
- [ ] Keep foreground ownership through useful bounded task-ci-wait observations, checked merge and provider confirmation; diagnose stalls/failures/unknown scope. Unattended merging is retired; main CI stays asynchronous.
- [ ] Confirm every required delivery PR merged before ordinary agent close, unless the operator explicitly accepts this particular unfinished delivery; pending feature CI leaves this task unfinished, but a progressing timeout alone is not a session-end gate.
- [ ] Scheduled-workflow post-fix verification (only when the plan's scheduled-workflow rule applies, otherwise record N/A with the reason): after the correction is on the affected branch, run the same workflow freshly against that branch, retain run evidence and confirm the originally failing coverage succeeds and the warning clears; otherwise leave the explicit blocker or next action.
- [ ] Sweep this task, preserve original lifecycle/history, and finalize only under actual completion authority; leave resource disposal to the scheduler.

## Notes

Creation alone starts no worker and allocates no source worktree.

This is the new ordinary owner for an explicitly selected failed protected run. No original task is invented or required. Do not adopt old nonexclusive resources or rewrite historical failure evidence. Own all new resources and normal completion here. Source delivery grants no install/restart/release or cleanup.
""")
        (task / "tech-spec.md").write_text(f"""← [checklist](checklist.md) · [plan](plan.md) · [trace](trace.md)

# Technical specification — {title}

## Current evidence and unresolved engineering

This is urgent shared-blocker work: restore the whole failed run attempt promptly to unblock dependent work, not all unrelated work. Diagnosis: unknown. The template does not infer a root cause, edit target, remedy, test command or passing result from a failed label. The authorized worker must inspect source/tests and resolve those decisions before implementation, recording a bounded hypothesis and regression.

{diagnosis}

## Focused repair and final validation

Follow delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation: early actual behavior smoke after cheap affected checks/necessary build, bounded fixes and affected reruns until stable, then timely final integration/impact review and affected refresh. Aim for final required hosted validation on the stable current PR head, not a mandatory stage machine. Early hosted feedback/artifact-dependent smoke remain valid; no full-local entry toll or endless main-tip chase. Changed code after green CI refreshes affected local/smoke and required hosted success on the resulting current head; same-code launcher refusal is layer-specific, not blanket CI invalidation or satisfied smoke. Actual compatibility/provider integration-candidate and native/platform/artifact/saved gates bind; the nonvisual/test-only N/A case below remains valid.

- Retain bounded original logs and verify the exact repository/workflow/run/attempt/head and complete frozen failure inventory; reproduce safely through the repository-supported isolated focused path. Diagnose across all failures and correlate shared root causes. During diagnosis, {disposition}, with relevant reproduction/regressions. Make the smallest clear necessary correction, then re-exercise the failing invariant, relevant deterministic regressions and cheap appropriate guards before ordinary feature PR/checked delivery. {proof}
- Sufficient focused final evidence is the default, not a full-profile pass. For a localized nonvisual/test-only correction with unchanged production behavior, no routine full local CI, app build or separate smoke/capture ceremony is required merely because this is an ordinary task. Record Screenshot/app-smoke: not applicable with the reason and stronger generated-output/reproduction/regression evidence when appropriate.
- After current-base sync, review whole-branch/incoming/local/environment impact, including adjacent/shared inputs, staged/unstaged/untracked changes, rename/delete and dependencies/toolchain. Retain evidence only for demonstrably unchanged relevant inputs with its actual tested source; never label an old SHA as passing a new head. Becoming an ordinary task, elapsed time, classifier output or base advancement alone does not justify broad runs.
- For production/UI/native/build/config/resource changes or uncertain integration risk, add affected integration/platform/build/smoke checks. Record a brief concrete escalation rationale in existing trace/PR evidence tied to changed invariants, shared inputs or an applicable explicit requirement; no new report is needed. Preserve explicit full-profile/local-only/platform/build/artifact/smoke requirements and human gates: cite the exact requirement and surface a disproportionate policy issue rather than silently waiving it; urgency waives none. Inspect any required visual captures under the ordinary evidence recipe.
- Sufficient targeted local checks/current smoke permit push and PR publication while hosted CI is pending; neither full local nor completed hosted CI is a default publication prerequisite. Run all new/changed tests and relevant affected/adjacent regressions plus impact-selected guards. Every applicable required hosted check must actually succeed for the exact current PR head before merge; follow rh-task's nonempty authoritative provider-required result contract. Repository CI owns applicability/N/A; Pivan verifies exact-head/current-attempt check/source identity, never a packaged applicability classifier. Empty/missing/unknown requirements and skipped required results refuse with the repository protection owner. Preserve original broad-run failures and diagnose substantive failures; no full retry solely to erase red history. Deliberate owner/operator updates to saved stronger obligations must record old/new scope, reason, authority/source basis and failed-run disposition before subsequent actions; no automatic historical rewrite.
- Preserve failed/interrupted/pending results and source-qualified limits; pending/skipped/unavailable hosted evidence is not green. Never skip/quarantine tests, weaken assertions, bypass failed checks/guardrails, use blind retries or treat pending hosted CI as green. Use the supported bounded task-ci-wait observer for progressing feature CI, not ad hoc endless waits. Failed validation blocks delivery, not authorized diagnosis and bounded necessary repair.

## Scheduled-workflow post-fix verification

{SCHEDULE_RULE}

## Complete verified run failure inventory

{literal(facts)}
## Execution contract

Apply rh-task/SKILL.md#delivery-before-agent-completion: ordinary agent close requires all agreed delivery PRs confirmed merged and remaining agreed work complete. Only explicit operator acceptance permits this particular unfinished delivery; autonomy, Start, actor attribution and runner acknowledgment are not acceptance. Retain foreground ownership through useful bounded task-ci-wait observations, checked merge and provider confirmation, then normal completion. Progressing timeout alone is not a session-end or approval gate. Unattended merging is retired; post-merge main CI stays asynchronous except the conditional scheduled-workflow verification above. Record genuine exceptions, obligations and adverse facts; no runtime finalizer admission or original-task rewrite follows.

Follow AGENTS.md and canonical task/epic/repository workflow. Read the chosen epic's current repository router and constraints. This protected run does not require an original task; never invent provenance or activate a historical lifecycle. Use this task's explicit source setup and own categorized scratch; verify actual ownership before edits, retaining mismatched/nonexclusive resources without upgrades. Use the focused repair and final validation contract above, preserving explicit repository requirements and current human/safety gates. Preserve failed/pending original provider facts; new PR/CI enrollment belongs here. Normal Start owns consent, claim and positive prompt acknowledgment; normal finalization owns only this task. No parallel repair lifecycle or direct-main source bypass.

## Compatibility and refusal

Provider unavailable/recovered/stale/ambiguous input cannot imply verified current failure. Preserve the frozen provenance and refresh current evidence during execution. Stop for missing credentials/network, unsafe/concurrent source ownership, current controls, ambiguous product intent or material scope growth. Keep publication, worker, validation, PR and attributed lifecycle outcomes separate. No installed update or historical adoption is granted.
""")
        (task / "trace.md").write_text(f"""← [checklist](checklist.md)

# Trace — {title}

### {created_at[:10]} {created_at[11:16]} — Deterministic formation

- Complete ordinary packet expanded from verified provider evidence; diagnosis remains unknown. No worker, source allocation, repair, test pass or publication success is inferred from formation.
- Lane/state: Intake / Ready. Next action: explicit normal Start through existing controls; retain original task and failed history unchanged.
- Frozen provenance:

{literal(facts)}""")
        path = task / "kanban.json"
        config = json.loads(path.read_text())
        config["repositories"] = [{"name": facts["catalogRepo"], "baseBranch": facts["baseBranch"],
                                   "featureBranch": None, "deployTarget": None, "pullRequests": []}]
        config["handoffNextAction"] = "Explicit normal Start; diagnose all verified failures of this run attempt in this owning task."
        # Preserve canonical new-task controls. A receipt-less run has no original
        # actor/gates to inherit; normal Start rechecks this owner's actual controls.
        path.write_text(json.dumps(config, indent=2) + "\n")
