import { guidedCreateTaskCategoryGuidance } from "../../../lib/guidedTaskCreation";

export { guidedCreateTaskCategoryGuidance };

export const GUIDED_CREATE_TASK_REQUIRED_CONTRACT = [
  "Target epic: existing E000N-slug, or new-epic name/goal/why/scope",
  "Raw idea plus concise task title/slug candidate",
  "Problem, motivation, desired user-visible outcome and preserved workflow; distinguish explicit requirements, observed constraints and planner proposals rather than treating a new storage shape as a new product lifecycle",
  "Acceptance criteria or observable done conditions",
  "Scope boundaries and known non-goals; for engineering tasks, include the approved batch boundary and a plan.md pointer to any exceptional large-task override under delivery-engineering's Small-batch planning and scope alarms section",
  "For Kanban-aware planning/Create/spec-writing, read/reuse rh-task/kanban-stages.md relative to the advertised skill; use its stage meanings and compatible wire mapping without inventing a planning lane, scheduler or Start consent.",
  "Relevant repos/files/docs/epics/tasks analyzed",
  "Duplicate/overlap check against existing tasks",
  "Implementation constraints from epic/docs/code analysis",
  "For UI-affecting work, discover and read applicable repository UI design/copy guidance before finalizing. Choose the smallest clear presentation for what the operator needs to understand/do; carry proportionate presentation, relevant state, accessibility and consequential-limitation decisions into the existing plan/technical packet. Do not add a mandatory UI form or impose another product's policy on non-UI work or repositories without that guidance.",
  "Open assumptions explicitly listed with resolutions, or explicitly marked unavailable with why",
  "No unresolved material ambiguity, duplicate/overlap uncertainty, policy gate, or high-impact scope concern remains before ticket creation",
] as const;

export const GUIDED_CREATE_TASK_CHAIN_CONTRACT = [
  "During intake, distinguish dependency ordering, executable successor declarations, and execution consent. Clarify ambiguous dependency-only requests before creation; do not silently upgrade blockers into an executable chain. An explicit executable-chain request already authorizes declaration, not execution; no extra approval is needed merely to declare it.",
  "Before chain metadata mutation, resolve the Pivan source repository from the active epic repo catalog and read docs/task-successors.md (guided creation recipe). If canonical documentation or validation capability is unavailable, report the exact limitation and stop rather than guess or claim chain completion.",
  "For future chain tickets only, write bounded task-needed fix authority into each applicable member's approved scope, regardless of autostart opt-in. Store it once in plan.md or a clearly linked shared chain contract, and expose a pointer from the technical execution packet. Do not retrofit existing tickets or broaden standalone-task authority.",
  "Authorize small, localized, reviewable corrections directly necessary to implement or reliably validate that current member, including pre-existing bugs and test flakiness. Eligibility requires clear intended behavior and preserved task goal, acceptance criteria and safety boundaries. Once execution is authorized, an eligible repair needs no additional HITL turn solely because it was unplanned or corrects an observed buggy outcome.",
  "Make bounded clearly intended repairs an explicit exception to refactor behavior-preservation wording; do not pair this authority with blanket separate-approval requirements for every discovered bugfix. Specific operator exclusions and saved task/epic/repo human gates still win; clarify actual conflicts during planning. Ambiguous behavior, public/API redesign, material scope growth, unrelated cleanup and work needed only by another chain member are outside this authority.",
  "Require diagnosis and necessity rationale, bounded-impact evidence, relevant regression coverage and successful applicable validation in trace.md; record material technical-contract changes in tech-spec.md and task state before phase completion or handoff. A task-needed pre-existing off-by-one repair or deterministic isolation of a flaky clock/fixture can qualify; skipping/quarantining tests, weakening assertions, changing expectations merely to pass, ignoring failures or rerunning until green cannot substitute for repair and required revalidation.",
  "This is prospective contract-writing guidance, not execution consent or runtime authority: it grants no start, chain-approval, merge, deploy/release, protected-branch or failed-guardrail bypass permission and changes no existing ticket or saved gate.",
  "Complete and publish all intended ticket contracts first, then declare and verify the exact intended ordered member list using the canonical recipe: full schema-v1 Kanban records, workspace-relative successor paths, agreeing downstream canonical predecessor blockers, terminal successor omitted (not null). Preserve all unrelated metadata, saved gates, scheduler, repositories, costs and legitimate blockers; stop for unexpected existing edges or approval-bearing changes outside the request.",
  "Before reporting completion, validate exact order and member count, existing same-workspace targets, complete schema-valid records, no duplicates/cycles/escapes/unexpected tail, predecessor agreement and root-chain discoverability. Missing or partial declarations fail verification; prose order and blocker lines alone are not an executable chain. Read-only source/fixture discovery is not installed UI preview evidence.",
  "Declaration and validation must not invoke task-start, approve-chain or successor registration. Manual Start is the approval point unless execution is separately authorized by the supported opt-in handoff below; retain all saved gates. Finish the entire chain's creator-owned verification and final sweep before any such handoff.",
  "Report four separate facts: Links declared (count/order); Chain validated (checks/evidence/limits); Approval granted (none unless independently evidenced); Execution started (none unless confirmed). State unsupported/unverified installed-runtime or UI limitations truthfully; source tests or merge do not prove installed-app behavior.",
] as const;

export const GUIDED_CREATE_TASK_CHAIN_TITLE =
  "Executable successor chains — declaration is independent of execution consent";

export const GUIDED_CREATE_TASK_START_CONFIGURATION = [
  "Leave implementation unstarted by keeping the finalized task Not started and not invoking Start without captured consent, not by nulling workflow/autonomy. When materializing ordinary new Kanban metadata, use Dispatcher-managed / A3 defaults, preserve explicit supported choices and saved HITL gates, and leave scheduler/owner/run identity absent or null under schema-v1. Do not fabricate a record for descriptive lane bookkeeping.",
  'Before claiming creator verification success or submitting any handoff, run pivan-harness kanban-json-validate "<absolute-new-task-path>" --creation-ready for each finalized ticket. This read-only configuration check supports absent Kanban and dependency-blocked tickets without lifecycle rewrites; it is not Start eligibility, consent or installed-app readiness. Repair invalid creation configuration without clearing saved controls. An unavailable flag requires a compatible app/runtime update, not installed patches or claimed success. Finish all creator writes/checks/sweeps before handoff submission.',
] as const;

export const GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP = [
  "Ordinary create-task-stub publishes plan.md, checklist.md and trace.md without terminal-evidence.json or terminal-readiness.json. Reports and their record/validate/assess utilities are optional diagnostics, not creation, Start or completion prerequisites. Preserve any existing historical report/selector bytes and adverse observations; do not adopt tasks, manufacture certificates, or infer scheduler/worker/merge/cleanup authority from publication. Actual operation compatibility remains with its existing task identity, receipt, Start or app-operation owner.",
  "Delivery defaults are owned by rh-task/SKILL.md#delivery-before-agent-completion: ordinary agent close requires all agreed delivery PRs confirmed merged and remaining agreed work complete. Only explicit operator acceptance permits this particular unfinished delivery; autonomy, Start or actor attribution cannot supply it. Legitimate no-PR tasks gain no PR obligation; explicit release/deploy deliverables and saved gates remain binding. Packets reference this owner instead of restating it.",
  "Write the durable task contract once in plan.md: problem/motivation, desired outcome, scope/non-goals, acceptance criteria, high-level implementation strategy, analyzed context, duplicate/overlap result, constraints, risks, and assumption resolutions.",
  "For repo-changing implementation tasks, create and link a concise standalone tech-spec.md execution packet. Applicable tasks change tracked application or harness implementation: source code, tests, scripts, configuration, workflows, schemas, build/install behavior, or packaged runtime behavior. Mixed tasks with implementation work are applicable.",
  "For docs-only, durable research/audit/report, or bounded mechanical/operational tasks with no implementation component, do not create an empty tech spec; record Technical specification: not applicable — <reason> in the plan/checklist summary and post-creation summary.",
  "Give each substantive fact or rule one packet owner. Keep plan.md responsible for why/what/boundaries/acceptance/non-goals/risks/strategy and their rationale; keep tech-spec.md responsible for the implementation-ready technical contract; keep checklist.md concise and current-state oriented with granular actionable checkboxes and resume-critical facts; keep trace.md as the running execution log for deltas and evidence.",
  "Avoid non-trivial redundancy: a one-line summary or a link to the owning section is welcome; a second narrative of the same content is not. The spec implements acceptance by linking it rather than re-expressing it, the plan states strategy without mirroring checklist steps, and checklist items name work without restating rationale or validation policy. Do not copy the full acceptance criteria, scope/non-goals, analyzed context lists, duplicate/overlap details, constraints, risks, assumptions narrative, technical specification, or checklist steps into multiple artifacts; use compact pointers and links instead. Repeated words and short navigation are not redundancy; eliminating every repetition is not the goal.",
  "Reference standing policy by its authoritative document/section instead of copying it into packets: generic delivery, validation sequencing, publication/CI/merge, diagnosis/repair, resource/retention, consent/Start and completion rules (for example rh-task/SKILL.md#unified-run-contract, delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation and the epic repos.md saved CI setup). Write only genuine task-specific deviations or stronger obligations explicitly, once, in their owning file with their source and a resolvable pointer, so required guardrails stay discoverable and binding. Selected template/type guidance is creation input: carry forward only its task-specific obligations and provenance, not the guidance wholesale. Keep concrete technical examples, unique constraints and justified exceptions; never drop required content or guess a link to save bytes.",
  "Give each checklist phase one coherent outcome and one intended dominant Kanban stage, not a required heading suffix or new field. Several phases may share a stage; stages can be skipped/revisited and iterative checks/repairs can stay with implementation. Separate materially different purposes: prepare/review release metadata separately from delivering its PR, then return to Implementation for build/sign if needed. Do not mirror board columns or runbook headings mechanically. Use meaningful work and observable acceptance outcomes, not a checkbox per command or metadata write; retain enough granularity to resume real unfinished work. See rh-task/task-lifecycle.md (Checklist phase authoring).",
  "Plan proportionate updates at meaningful milestones, new evidence/failures/controls and required sweeps, not repeated same-state writes or narration without changed facts. Current operational state belongs only in existing Kanban metadata, not checklist Notes or fallback summaries; trace retains history. Inspect actual helper contracts/output, preserve partial failures and do only residual bookkeeping; PR creation, CI waiting and merging do not each synchronize every task field. Real acceptance checks and current-control sweeps remain required.",
  "End checkbox work with verifiable agreed delivery, evidence and resource disposition, completed and checked before authorized lifecycle finalization. Describe finalization outside the unfinished work list, never as a checkbox requiring the task to have already closed. Preserve close gates and unfinished-delivery rules; add no new close approval ceremony. These are forward authoring rules, not historical prose enforcement or execution consent; non-Kanban tasks gain no scheduler.",
  "Before marking the task finalized, apply rh-task/task-lifecycle.md#whole-packet-reconciliation: compare the whole plan/spec/checklist with the accepted conversation, not just its latest summary. Preserve operator corrections and their implications, unchanged behavior, scope/non-goals, settled choices, rejected proposals and bounded open technical decisions in their owning sections. Resolve contradictions; do not resurrect earlier rejected proposals or compress away constraints. The coder should not need the original chat; use existing artifacts, not a new ledger.",
] as const;

export const GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT = [
  "For applicable finalized tasks, create tech-spec.md with canonical navigation back to checklist.md and plan.md, then link it from checklist navigation/notes and the post-creation summary using the actual created path.",
  "Use compact sections: Execution outcome and guardrails; Current behavior and evidence; Target files and symbols; Required behavior; Interfaces and data shapes; Edge cases and rejected cases; Tests and validation; Compatibility, rollout, and observability; Open technical decisions; Coder deviation authority. Execution outcome and guardrails links the plan's acceptance/scope and standing policy owners plus any task-specific deviation; it does not restate them.",
  "Make the spec implementation-ready when known: files/functions, behavior to add/change/remove, accepted and rejected cases, schemas or data shapes, commands, snippets, pseudocode, fixtures, or examples that remove ambiguity. For nontrivial behavior, ground responsibility placement in inspected current owners/module seams, inputs/outputs, dependencies and effects; explain any necessary new owner rather than inventing one per noun. Inapplicable sections may say Not applicable — <reason> rather than filler.",
  "Do not invent exact code-level details that the creation analysis has not proven; ask a clarifying question, mark a bounded coder decision with constraints under open technical decisions, or state unavailable with why instead of encoding a guess.",
  "Tests and validation names task-specific new/changed tests, affected/adjacent regressions, guards, fixtures, commands and actual smoke scenarios. Standing defaults stay with their owners: publication/merge, saved repository CI setup and foreground CI follow rh-task/SKILL.md#unified-run-contract and the epic repos.md; failures, repair and stronger saved obligations follow rh-task/SKILL.md#diagnosis-and-bounded-necessary-repair; sequencing follows delivery-engineering/SKILL.md#early-smoke-and-stable-head-validation (early actual smoke, not a mandatory stage machine). In brief: all new/changed tests, affected checks and current smoke locally permit publication while hosted CI is pending; every applicable required hosted check for the exact current PR head must actually succeed before merge. Do not regenerate default full-local or completed-hosted publication barriers. State a genuinely stronger task obligation (for example macOS/artifact smoke or an explicit full profile) once with its source; later changes to a saved stronger contract need a deliberate owner/operator scoped update retaining old/new scope, authority, reason and failed history; never bulk-migrate old tasks.",
  "The coder's primary packet is checklist.md plus tech-spec.md. On resume, also read the latest relevant trace delta; open plan.md and broader repo docs only when the packet references them or a decision requires omitted rationale/constraints. If no tech spec exists because the task is exempt or predates this procedure, the existing checklist/plan/trace path remains valid.",
] as const;

export const GUIDED_CREATE_TASK_DEVIATION_CONTRACT = [
  "Permit the coder to deviate from proposed files, functions, pseudocode, or local design when repository evidence shows a safer, simpler, or more correct implementation and the change stays within the task goal, scope, acceptance criteria, policy gates, and safety constraints.",
  "Minor local adaptations are recorded in the next normal task-state update and do not require a separate approval turn solely because exact code differs from the planner's proposal.",
  "Material technical-contract changes update tech-spec.md and task state before phase completion or handoff.",
  "For future engineering execution packets, state the approved batch boundary and link any exceptional override recorded in plan.md under delivery-engineering's Small-batch planning and scope alarms section. Require the coder to warn and stop before material expansion beyond that boundary; preserve existing bounded-repair/deviation authority, explicit exclusions and task-specific prereads without adding a mandatory coder skill read.",
  "Stop for clarification before changing scope, acceptance, public behavior not already authorized, policy/safety boundaries, deploy/release authority, or another explicit human gate.",
] as const;

export const GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS = [
  "Before proposing engineering scope or writing technical detail, follow rh-task/task-lifecycle.md#intent-first-engineering-formation: establish the requested user-visible change and preserved workflow, inspect relevant current seams, distinguish requirements/observations/proposals, then resolve consequential uncertainty. Use pragmatic-engineering for speculative mechanisms or hidden policy and clean-code for responsibility design when those concerns arise; no universal full-skill preread or architecture report.",
  "Reuse settled conversation/advisory decisions. Ask only about unresolved material choices, with concrete options and a recommendation through the existing questionnaire transport, then wait before finalizing affected scope. Suggestions/defaults, silence and a self-authored spec are not acceptance of ambiguous material additions. Clear/trivial work stays brief and bounded implementation choices remain delegated.",
  "Treat audit, analyse/analyze, research, review, investigate, and look-into wording as task-creation analysis by default, not as the created task's deliverable.",
  "Perform the bounded prereads, duplicate/overlap lookup, and relevant repo/docs/code analysis during this guided creation session, then create the concrete executable/actionable follow-up task that the analysis identifies.",
  "Do not create an audit/analyse/research-only task merely because the rough idea used those words; choose the implementation, docs, test, refactor, repair, follow-up, or policy-routing task that should be executed next.",
  "Narrow exceptions: an audit/report/research artifact is explicitly requested as the durable deliverable; no safe actionable execution scope remains after clarification and bounded analysis; or a policy/routing gate requires a proposal, blocked handoff, or other non-execution task shape.",
] as const;

export const GUIDED_CREATE_TASK_OPERATOR_OVERRIDE_PROTOCOL = [
  "For Pivan-authored prompts, skills, commands, and workspace-process guidance, the operator is the final authority; within this scoped Pivan guidance domain, an explicit operator override wins.",
  "If an operator request conflicts with those Pivan rules, identify the conflict, ask for explicit override when the override is not already explicit, record the override in task state when relevant, and continue under the operator's direction instead of treating the Pivan rule as immutable.",
  "This protocol does not bypass higher-priority model/provider/system constraints, tool capability limits, missing credentials/network, protected-branch safety gates, failed guardrails, or low-level harness implementation limits; surface those truthfully as blockers.",
] as const;

// Fenced literal payloads keep Markdown-like content from obscuring input ownership.
// Choose a fence longer than any payload run so supplied delimiters stay literal.
export function renderGuidedCreateTaskLiteralContext(payload: string, language = "text"): string {
  const runs = payload.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return `${fence}${language}\n${payload}\n${fence}`;
}

export function renderGuidedCreateTaskInputContext({
  idea,
  categoryGuidance,
  hasEpicTemplate = false,
}: {
  idea: string;
  categoryGuidance: string;
  hasEpicTemplate?: boolean;
}): string {
  const templateContext = categoryGuidance
    ? `### Selected task template/type — original guidance\n\n${renderGuidedCreateTaskLiteralContext(categoryGuidance)}\n\nEnd of original template/type guidance.\n\n`
    : "";
  const operatorContext = idea.trim()
    ? `${renderGuidedCreateTaskLiteralContext(idea.trim())}\n\nEnd of operator additions.`
    : `No operator additions were supplied.\n\nApp guidance (not operator-supplied text): ${
        hasEpicTemplate
          ? "No additional rough idea was supplied. Use the selected epic-local template guidance to begin clarification and ask only for material missing details; template selection alone is not a complete task contract."
          : "No written idea was supplied. Inspect the attached screenshots and ask the operator what outcome they want; images alone are not a complete task contract."
      }\n\nEnd of operator additions.`;
  return `${templateContext}### Operator additions — rough idea from creation dialog\n\n${operatorContext}`;
}
