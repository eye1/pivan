export const GUIDED_CREATE_TASK_REQUIRED_CONTRACT = [
  "Target epic: existing E000N-slug, or new-epic name/goal/why/scope",
  "Raw idea plus concise task title/slug candidate",
  "Problem, motivation, and desired outcome",
  "Acceptance criteria or observable done conditions",
  "Scope boundaries and known non-goals",
  "Relevant repos/files/docs/epics/tasks analyzed",
  "Duplicate/overlap check against existing tasks",
  "Implementation constraints from epic/docs/code analysis",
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

export const GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP = [
  "Gather the complete task contract before creation, then write the durable task contract once in plan.md: problem/motivation, desired outcome, scope/non-goals, acceptance criteria, high-level implementation strategy, analyzed context, duplicate/overlap result, constraints, risks, and assumption resolutions.",
  "For repo-changing implementation tasks, create and link a concise standalone tech-spec.md execution packet. Applicable tasks change tracked application or harness implementation: source code, tests, scripts, configuration, workflows, schemas, build/install behavior, or packaged runtime behavior. Mixed tasks with implementation work are applicable.",
  "For docs-only, durable research/audit/report, or bounded mechanical/operational tasks with no implementation component, do not create an empty tech spec; record Technical specification: not applicable — <reason> in the plan/checklist summary and post-creation summary.",
  "Keep plan.md responsible for why/what/boundaries/acceptance/risks/strategy; keep tech-spec.md responsible for the implementation-ready technical contract; keep checklist.md concise and current-state oriented with granular actionable checkboxes and resume-critical facts; keep trace.md as the running execution log for deltas and evidence.",
  "Do not copy the full acceptance criteria, scope/non-goals, analyzed context lists, duplicate/overlap details, constraints, risks, assumptions narrative, technical specification, or checklist steps into multiple artifacts; use compact pointers and links instead.",
] as const;

export const GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT = [
  "For applicable finalized tasks, create tech-spec.md with canonical navigation back to checklist.md and plan.md, then link it from checklist navigation/notes and the post-creation summary using the actual created path.",
  "Use compact sections: Execution outcome and guardrails; Current behavior and evidence; Target files and symbols; Required behavior; Interfaces and data shapes; Edge cases and rejected cases; Tests and validation; Compatibility, rollout, and observability; Open technical decisions; Coder deviation authority.",
  "Make the spec implementation-ready when known: files/functions, behavior to add/change/remove, accepted and rejected cases, schemas or data shapes, commands, snippets, pseudocode, fixtures, or examples that remove ambiguity. Inapplicable sections may say Not applicable — <reason> rather than filler.",
  "Do not invent exact code-level details that the creation analysis has not proven; ask a clarifying question, mark a bounded coder decision with constraints under open technical decisions, or state unavailable with why instead of encoding a guess.",
  "The coder's primary packet is checklist.md plus tech-spec.md. On resume, also read the latest relevant trace delta; open plan.md and broader repo docs only when the packet references them or a decision requires omitted rationale/constraints. If no tech spec exists because the task is exempt or predates this procedure, the existing checklist/plan/trace path remains valid.",
] as const;

export const GUIDED_CREATE_TASK_DEVIATION_CONTRACT = [
  "Permit the coder to deviate from proposed files, functions, pseudocode, or local design when repository evidence shows a safer, simpler, or more correct implementation and the change stays within the task goal, scope, acceptance criteria, policy gates, and safety constraints.",
  "Minor local adaptations are recorded in the next normal task-state update and do not require a separate approval turn solely because exact code differs from the planner's proposal.",
  "Material technical-contract changes update tech-spec.md and task state before phase completion or handoff.",
  "Stop for clarification before changing scope, acceptance, public behavior not already authorized, policy/safety boundaries, deploy/release authority, or another explicit human gate.",
] as const;

export const GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS = [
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
