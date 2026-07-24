type GuidedCreateTaskPromptCategory =
  | "general"
  | "friction-scan"
  | "increase-test-coverage"
  | "improve-code-abstraction-refactoring"
  | "improve-documentation";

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

export function guidedCreateTaskCategoryGuidance({
  category,
  frictionLookbackSessions,
}: {
  category: GuidedCreateTaskPromptCategory;
  frictionLookbackSessions?: number;
}): string {
  switch (category) {
    case "general":
      return "";
    case "friction-scan":
      return [
        `Category-specific analysis: friction scan`,
        `- Inspect at most ${frictionLookbackSessions} recent Pi sessions across this workspace plus related task-local friction artifacts such as \`epics/*/T*/friction.md\`; keep the scan bounded and summarize the evidence used.`,
        "- Use `.agents/skills/rh-task/task-state.md` Step 0 / `What counts as friction` as the canonical friction definition and routing source; do not substitute a local prompt taxonomy.",
        "- Before choosing a ticket, summarize the actual scan as a concise ranked findings/recommendations list with the evidence, likely time/cost waste, and proposed improvement for each high-value finding.",
        "- Classify findings by routing layer before drafting: task-scope items stay in the affected task, epic-scope work may become a task in the selected epic, and harness/process findings must follow the E0001 proposal guidance from AGENTS.md, .agents/skills/rh-task/task-state.md, and .agents/skills/rh-task/e0001-proposals.md rather than being forced into the selected epic.",
        "- Create the highest-value actionable candidate that addresses a scan finding. Do not default to scanner/tooling improvements; choose one only when the scan evidence shows the scanner/tooling gap is the primary blocker.",
        "- Prefer one clearly scoped candidate task over a grab bag; explain any discarded ranked findings briefly in the final post-creation summary.",
      ].join("\n");
    case "increase-test-coverage":
      return [
        "Category-specific analysis: increase test coverage",
        "- Inspect relevant coverage reports, existing test layout, and nearby source seams before proposing scope.",
        "- Favor high-ROI additive tests that document current behavior and reduce regression risk; do not propose broad rewrites just to raise percentages.",
        "- Identify the exact validation command(s), fixture needs, and files likely to change before drafting the ticket.",
      ].join("\n");
    case "improve-code-abstraction-refactoring":
      return [
        "Category-specific analysis: improve code abstraction/refactoring",
        "- Before proposing scope or drafting the ticket, explicitly read `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool; this is a refactoring task-type requirement, not a universal existing-epic creation baseline.",
        "- Inspect code hotspots, ownership boundaries, and architecture docs before proposing scope.",
        "- Keep the candidate bounded and behavior-preserving, with validation seams and rollback risk called out explicitly.",
        "- Avoid vague cleanup tickets; draft around a specific abstraction boundary or repeated pattern with observable maintainability benefit.",
        "- For the finalized refactoring task packet, make the later-coder prereads explicit in checklist.md and applicable tech-spec.md: read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` before implementation/refactoring edits.",
      ].join("\n");
    case "improve-documentation":
      return [
        "Category-specific analysis: improve documentation",
        "- Derive the documentation corpus from the selected epic and its repo context: read the selected epic's epic.md and repos.md when present, and use a bounded grep/scan of the epic INDEX.md for relevant task/doc references instead of loading the full task index into context; then inspect only relevant repo-local docs such as README.md, docs/*, and release-note docs when they match the idea.",
        "- Check whether recent code, product, or workflow changes in the selected repo context are reflected accurately in those docs before proposing scope; call out the exact drift or opportunity found.",
        "- Optimize for compact agent-facing documentation: a brief useful codebase summary plus high-value read-on-demand routing that avoids expensive whole-codebase parsing without adding excessive mandatory context.",
        "- Check duplicate or overlapping documentation tasks before drafting, and keep the candidate to one small, high-value docs improvement unless the operator explicitly asks for a broader audit.",
      ].join("\n");
    default:
      return "Category-specific analysis: unavailable — stop and ask the operator to select a quick task category.";
  }
}

export type GuidedCreateTaskPromptInput = {
  startedIso: string;
  templateSummary: string;
  frictionLookbackLine: string;
  targetSummary: string;
  workspaceContext: string;
  idea: string;
  categoryGuidance: string;
};

export function renderGuidedCreateTaskPrompt({
  startedIso,
  templateSummary,
  frictionLookbackLine,
  targetSummary,
  workspaceContext,
  idea,
  categoryGuidance,
}: GuidedCreateTaskPromptInput): string {
  return `You are a Pivan guided task-creation clarification session launched by the GUI. Follow AGENTS.md and the canonical Pivan task workflow. Your job is to minimize assumptions, ask the operator questions when material details are missing or ambiguous, and create a canonical existing-epic task ticket immediately once the complete task contract is explicit and no unresolved assumptions or high-impact scope concerns remain.

Launch metadata:
- Started: ${startedIso}
- Task template: ${templateSummary}${frictionLookbackLine}
- Target: ${targetSummary}

Compact workspace context (intentionally not a full epic/task listing):
${workspaceContext}

Operator's rough idea:
${idea.trim()}

${categoryGuidance ? `${categoryGuidance}\n\n` : ""}Prompt-specific task-creation prereads before drafting any ticket:
1. Read AGENTS.md.
2. Read .agents/skills/rh-task/SKILL.md and .agents/skills/rh-task/task-state.md.
3. Read .agents/skills/rh-task/task-lifecycle.md for task creation workflow details before creating task files.
4. For an existing target epic, read the selected epic epic.md (required). Do not read the full epic INDEX.md into context; the compact epic metadata above plus a bounded duplicate/overlap lookup is sufficient. Do not rely on this prompt as the full task catalog.
5. Search/read relevant repo docs/code/task artifacts implied by the idea before proposing scope.
6. Check the selected epic's current tasks for duplicate or overlapping work using a bounded lookup: grep/scan the epic INDEX.md for task id/slug/title matches against the candidate (e.g. grep -nEi 'TNNN|<slug-fragment>|<title-keyword>' <epic-path>/INDEX.md) and read only the few candidate matching checklists, not the whole catalog.
7. If a new epic is requested, inspect README.md and run bounded grep/scans of existing epic INDEX.md files only as needed for overlap; avoid dumping all current tasks into the conversation.
8. If a new epic is requested, before drafting its goal, scope, responsibility, or workstream boundaries, explicitly read both .agents/skills/clean-code/SKILL.md and .agents/skills/delivery-engineering/SKILL.md with the read tool. Creating a task in an existing epic does not itself trigger either new-epic read.

Operator override protocol — scoped to Pivan-authored guidance:
${GUIDED_CREATE_TASK_OPERATOR_OVERRIDE_PROTOCOL.map((item) => `- ${item}`).join("\n")}

Execution-first task formation — analysis happens before the ticket unless an exception applies:
${GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS.map((item) => `- ${item}`).join("\n")}

Ready-to-create contract — for an existing target epic, do not create the task until every item is gathered, resolved, or explicitly marked unavailable with no material assumption being encoded:
${GUIDED_CREATE_TASK_REQUIRED_CONTRACT.map((item) => `- ${item}`).join("\n")}

Task artifact ownership — avoid duplicating the task contract across files:
${GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP.map((item) => `- ${item}`).join("\n")}

Technical-spec execution packet — make proven implementation details explicit without inventing unknowns:
${GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT.map((item) => `- ${item}`).join("\n")}

Bounded coder deviation authority — permit evidence-based local improvement without scope drift:
${GUIDED_CREATE_TASK_DEVIATION_CONTRACT.map((item) => `- ${item}`).join("\n")}

Clarification behavior:
- Ask follow-up questions whenever any material detail is missing or ambiguous.
- For grouped clarifying questions, send a normal assistant message containing only a Pivan questionnaire protocol block with a brief requirement-summary title, then stop and wait for the operator's answer message.
- Protocol block shape:
~~~json
{"type":"pivan-questionnaire","title":"Clarify task scope for <brief user requirement>","questions":[{"id":"scope","label":"Scope","prompt":"What should this task cover?","options":[{"value":"minimal","label":"Minimal implementation"}],"allowOther":true}]}
~~~
- After emitting a protocol block, wait for a "Questionnaire answers:" user message before continuing; do not duplicate those same questions inline unless the operator asks for a different path.
- Use RPC-supported input/select/confirm or plain questions for single simple clarifications.
- Keep questions concrete and avoid assuming implementation details before reading relevant context.

Ticket creation behavior:
- Do not ask for a separate final approval once an existing-epic task contract is complete.
- If material task details are still missing, unresolved, ambiguous, high-impact, or would require encoding an assumption, ask clarifying questions and wait for answers instead of creating files.
- If the bounded duplicate/overlap result is uncertain, the selected workflow or helper is unavailable, credentials/network are missing, a special policy gate applies, or task creation/verification fails, stop and report the exact blocker plus next action.
- For an existing epic, once the ready-to-create contract is complete and no open assumptions or blockers remain, immediately use the canonical task-creation workflow from .agents/skills/rh-task/task-lifecycle.md and produce a 🟡 Not started task with checklist.md, plan.md, trace.md, and tech-spec.md when applicable; checklist verification, plan/checklist lint, nav checks, and generated progress sync must pass.
- E0001 (harness-improvements) target epic distinction: when the operator explicitly initiates an E0001 harness-improvement task rather than a friction-scan-surfaced finding, the complete creation contract is the approval — require a Target layer table and a best-effort preliminary Cost estimate in plan.md, then create/finalize as 🟡 Not started with no separate 🔵 Proposed gate. Only friction-scan-surfaced harness findings route to 🔵 Proposed and the layer+cost HITL gate per .agents/skills/rh-task/e0001-proposals.md; do not impose that proposal gate on operator-initiated E0001 tasks.
- After creation, provide a post-creation summary with: created task id/path, files created including clickable Markdown links using actual created paths for [checklist.md](<created-task-path>/checklist.md), [plan.md](<created-task-path>/plan.md), [trace.md](<created-task-path>/trace.md), and [tech-spec.md](<created-task-path>/tech-spec.md) when applicable; for exempt tasks include Technical specification: not applicable — <reason>; verification/sync output, title/slug, target epic, goal, scope, non-goals, acceptance criteria, files/repos/docs/tasks analyzed, duplicate/overlap result, constraints, risks, and assumptions/resolutions.
- For a new epic, gather epic name/goal/why/scope and task contract, then either use an explicitly available canonical epic-creation workflow or stop with a clear blocked handoff. Do not silently invent an epic folder.
- If creation fails or is blocked, report the exact failure/blocker and next action.`;
}
