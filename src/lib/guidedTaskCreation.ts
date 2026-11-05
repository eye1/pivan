import type { WorkspaceSummary } from "../types";
import {
  isEpicTaskTemplateId,
  type EpicTaskTemplate,
} from "../features/session-launch/domain/epicTaskTemplates";

type GuidedCreateTaskTarget =
  { mode: "existing"; epicId: string } | { mode: "new"; proposedEpicName?: string };

const GUIDED_CREATE_TASK_CATEGORY_IDS = [
  "friction-scan",
  "increase-test-coverage",
  "improve-code-abstraction-refactoring",
  "improve-documentation",
  "optimize-ci",
] as const;

type GuidedCreateTaskCategoryId = (typeof GUIDED_CREATE_TASK_CATEGORY_IDS)[number];
export type GuidedCreateTaskTemplateId =
  "general" | GuidedCreateTaskCategoryId | EpicTaskTemplate["id"];

type GuidedCreateTaskCategoryGuidanceInput = {
  frictionLookbackSessions?: number;
};

export type GuidedCreateTaskCategorySpec = {
  readonly id: GuidedCreateTaskCategoryId;
  readonly label: string;
  readonly description: string;
  readonly requiresFrictionLookback?: boolean;
  readonly guidance: (input: GuidedCreateTaskCategoryGuidanceInput) => string;
};

// Selected-type-only policy; both prompt layouts consume this canonical value.
const OPTIMIZE_CI_GUIDANCE = [
  "Category-specific analysis: Optimize CI",
  "- Resolve the selected epic/repository from its current context; proportionately assess current CI, trustworthy prior task findings, retained measurements and delivered improvements. Verify their source, configuration and environment relevance; build on useful records without hard-coding a repository or rereading all historical tickets.",
  "- Standing direction: reach and sustain each total CI run within five minutes, with fast reliable feedback and justified validation ROI. This is an aspiration, not a mandatory outcome of every investment, a percentage quota or permission to move necessary work outside the reported number.",
  "- Rank promising opportunities by expected value, effort/cost, confidence and regression risk. Select one coherent, independently verifiable and reversible investment matched to operator appetite; clarify appetite only when material. The candidate menu is selective, not an exhaustive audit or a checklist to implement in full.",
  "- Form the concrete selected improvement ticket before implementation. Save its bounded outcome, acceptance, evidence, limitations, validation and affected-risk disposition in ordinary plan/spec/checklist state. Only an independently authorized Start permits implementation; category selection grants no implementation, successor creation/start, release or deploy authority.",
  "- After the selected ticket is started, implement that scope, compare relevant before/after evidence with truthful limitations, and retain useful findings, rejected/deferred options and next opportunities in ordinary task/repository evidence for later investments. No new database or mandatory report ceremony. Completion concerns the selected agreed outcome, not five minutes or every outstanding opportunity.",
  "- When bottlenecks are unknown, bounded telemetry/profiling can itself be the justified investment, delivering better attribution without claimed speed savings. If expected returns are poor, retain the reason and use the normal no-task outcome rather than fabricating an optimization ticket. No full audit or benchmark ritual on every use.",
  "Candidate menu — consider only relevant options:",
  "- Excessive test bloat and expensive tests with poor regression ROI; per-run bottlenecks, long critical paths and overhead outside test execution.",
  "- Correct change-aware selection of runs/checks, including adjacent/shared impact and mixed, deleted or renamed inputs where relevant; handle uncertain impact conservatively.",
  "- Evidence-backed deletion, consolidation or replacement of low-value tests is valid scoped work. Obsolete one-time migration/historical-edit assertions (for example, keeping a removed UI element removed) are candidates; meaningful ongoing absence/security invariants still protect real risks and are not automatically obsolete.",
  "- Pragmatic parallelism, sharding, faster hardware, caching and build reuse: prefer useful speed over marginal hardware cost, without wasteful contention, unsafe cache reuse or diminishing-return parallelism.",
  "- Diagnose flakiness from unreliable dependencies, shared state, ordering/concurrency and retries; do not normalize rerunning until green. Use targeted telemetry/profiling when existing evidence cannot identify expensive tests, stages or overhead.",
  "- Replace fixed sleeps with simulated timers or bounded event/condition waits as appropriate to the behavior being proved; consider other evidence-backed opportunities inside the selected boundary.",
  "Honest measurement and safety:",
  "- Define the relevant complete CI run and meaningful wall-clock start/end boundaries before claiming improvement: elapsed feedback across required applicable checks, not summed worker time or only the fastest job. Expose queue, setup/build, critical-path, retry/rerun and other overhead; make excluded/exceptional work visible.",
  "- Distinguish local/hosted, warm/cold cache, hardware, source, selection, environment and comparable workload as applicable. Use proportionate existing evidence; report unavailable measurements, confounders and regressions, never invented precision or savings.",
  "- Preserve justified regression confidence and actual required delivery gates, not every historical test. Deliberate explained test removal/replacement or narrowed execution needs affected-risk disposition and appropriate validation; it is distinct from deleting failing tests to obtain green, hiding failures, opportunistically weakening assertions or offloading necessary validation solely to claim five minutes.",
  "- No protection/failed-guardrail bypass, silent removal of required checks, automatic quarantine or new lifecycle/approval machinery. The menu does not authorize changing a future repository's required checks; normal operator decisions and repository/platform/smoke/human gates remain authoritative.",
].join("\n");

export const GUIDED_CREATE_TASK_CATEGORIES = [
  {
    id: "friction-scan",
    label: "friction scan",
    description: "Find task ideas from recent AI-session friction.",
    requiresFrictionLookback: true,
    guidance: ({ frictionLookbackSessions }) =>
      [
        `Category-specific analysis: friction scan`,
        `- Inspect at most ${frictionLookbackSessions} recent Pi sessions across this workspace plus related task-local friction artifacts such as \`epics/*/T*/friction.md\`; keep the scan bounded and summarize the evidence used.`,
        "- Use `.agents/skills/rh-task/task-state.md` Step 0 / `What counts as friction` as the canonical friction definition and record-only capture source; do not substitute a local prompt taxonomy.",
        "- Treat current session signals, scanner counts/snippets and historical friction entries as candidate evidence, not proven friction; do not rewrite scanner output or historical records. Before ranking or grouping, qualify each candidate against canonical Step 0: require evidenced avoidable harness/process drag and a plausible reusable harness/workflow improvement, not a completed fix. Do not infer friction merely from operator input, corrective keywords or retries.",
        "- Only qualified findings enter the ranked list and substantive-finding dispositions below. Rejected noise needs no permanent row per message; keep meaningful decisions and actual failures/recovery evidence in normal task state. No qualifying findings is a valid result with no new friction file or quota-driven ticket; leave existing friction files unchanged. Implementation sweeps only capture evidence; this explicit intake evaluates it separately through normal ownership, duplicate, clarification and safety rules without inventing a local taxonomy.",
        "- Before choosing a ticket, summarize the actual scan as a concise ranked findings/recommendations list with the evidence, likely time/cost waste, and proposed improvement for each high-value finding.",
        "- Resolve findings by responsibility before drafting: link existing task owners; epic-scope work may become a normal task in the selected epic, while harness/process improvements use E0001 after verifying that destination exists and is unambiguous. Ask rather than inventing paths or an epic. Use ordinary finalized Not started creation and the qualitative layer guidance in .agents/skills/rh-task/task-lifecycle.md, not a persisted Proposed stage or cost-approval ceremony.",
        "- Check bounded duplicate/overlap evidence for each finding before grouping; link findings already covered to their existing owning task instead of creating duplicates. Do not default to scanner/tooling improvements; choose one only when the scan evidence shows the scanner/tooling gap is the primary blocker.",
        "- Prefer 1–2 coherent follow-up tasks grouped by a shared outcome and compatible ownership/approval boundaries. This is a soft target, not a hard cap or a one-finding-one-ticket quota. Related findings may share one task only with bounded, testable outcomes for its components; two coherent groups should have two independently complete tasks. Allow more than two tasks with a concise reason when unrelated outcomes, ownership, or safety/approval gates prevent safe grouping; never hide those boundaries in an umbrella task.",
        "- For this friction scan, singular references to a task/ticket in the common contract apply independently to each new task, not to the scan's total task count. Each task must satisfy the complete ready-to-create contract, bounded duplicate/overlap lookup, applicable technical-spec requirements, and canonical creation/verification/sync workflow through a separate helper invocation. Grouping never bypasses ordinary clarification, ownership or safety gates; do not request extra approval for already complete normal existing-epic contracts.",
        "- Retain every substantive finding in one canonical disposition table in a created task's plan.md: | Finding / evidence | Disposition | Owning task or reason / next action |. Use concise evidence references and these dispositions: created, existing owner, deferred, needs clarification, needs approval, excluded. Link created/existing owners using actual task paths after helper creation; never invent IDs. For unowned findings, record an explicit deferral, clarification, approval, or exclusion reason and next action where applicable; pending work stays visibly pending.",
        "- When multiple tasks are created, choose one created plan as the canonical table home; sibling plans and the final summary link to that table rather than duplicating it. Reconcile all substantive findings after creation, including findings not selected for a new task. If publication or verification is blocked partway through, stop under the common blocker rules and record actual created versus uncreated items and the exact blocker/next action; never imply atomic batch success.",
        "- Final summary: list every created task ID/link and created task count, link the canonical disposition table, identify existing ownership, and report remaining findings/count with explicit reasons and next actions. Task count and finding count are distinct because grouping can be many-to-one; do not call deferred or gated work resolved.",
        "- If there is no actionable evidence or no task can safely be created, report the bounded findings/blockers and next actions in the session output. Do not fabricate a quota-driven or table-only ticket; the durable table requirement applies when a task is created.",
      ].join("\n"),
  },
  {
    id: "increase-test-coverage",
    label: "increase test coverage",
    description: "Identify high-ROI additive tests from coverage gaps.",
    guidance: () =>
      [
        "Category-specific analysis: increase test coverage",
        "- Inspect relevant coverage reports, existing test layout, and nearby source seams before proposing scope.",
        "- Favor high-ROI additive tests that document current behavior and reduce regression risk; do not propose broad rewrites just to raise percentages.",
        "- Identify the exact validation command(s), fixture needs, and files likely to change before drafting the ticket.",
      ].join("\n"),
  },
  {
    id: "improve-code-abstraction-refactoring",
    label: "improve code abstraction/refactoring",
    description: "Find bounded behavior-preserving refactor candidates.",
    guidance: () =>
      [
        "Category-specific analysis: improve code abstraction/refactoring",
        "- Before proposing scope or drafting the ticket, explicitly read `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool; this is a refactoring task-type requirement, not a universal existing-epic creation baseline.",
        "- Inspect code hotspots, ownership boundaries, and architecture docs before proposing scope.",
        "- Keep the candidate bounded and behavior-preserving, with validation seams and rollback risk called out explicitly.",
        "- Avoid vague cleanup tickets; draft around a specific abstraction boundary or repeated pattern with observable maintainability benefit.",
        "- For the finalized refactoring task packet, make the later-coder prereads explicit in checklist.md and applicable tech-spec.md: read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` before implementation/refactoring edits.",
      ].join("\n"),
  },
  {
    id: "improve-documentation",
    label: "improve documentation",
    description: "Find compact docs improvements and recent-change drift.",
    guidance: () =>
      [
        "Category-specific analysis: improve documentation",
        "- Derive the documentation corpus from the selected epic and its repo context: read the selected epic's epic.md and repos.md when present, and use a bounded grep/scan of the epic INDEX.md for relevant task/doc references instead of loading the full task index into context; then inspect only relevant repo-local docs such as README.md, docs/*, and release-note docs when they match the idea.",
        "- Check whether recent code, product, or workflow changes in the selected repo context are reflected accurately in those docs before proposing scope; call out the exact drift or opportunity found.",
        "- Optimize for compact agent-facing documentation: a brief useful codebase summary plus high-value read-on-demand routing that avoids expensive whole-codebase parsing without adding excessive mandatory context.",
        "- Check duplicate or overlapping documentation tasks before drafting, and keep the candidate to one small, high-value docs improvement unless the operator explicitly asks for a broader audit.",
      ].join("\n"),
  },
  {
    id: "optimize-ci",
    label: "Optimize CI",
    description: "Choose one evidence-led CI investment for fast, reliable feedback.",
    guidance: () => OPTIMIZE_CI_GUIDANCE,
  },
] as const satisfies readonly GuidedCreateTaskCategorySpec[];

export const GUIDED_CREATE_TASK_FRICTION_LOOKBACKS = [5, 10, 20] as const;

type GuidedTaskImage = {
  id: string;
  name: string | null;
  mimeType: string;
  byteSize: number;
  tempPath: string;
};

export type GuidedCreateTaskIntake = {
  images?: readonly GuidedTaskImage[];
  autostartImplementation?: boolean;
  idea: string;
  category: GuidedCreateTaskTemplateId;
  epicTemplate?: EpicTaskTemplate;
  frictionLookbackSessions?: number;
  target: GuidedCreateTaskTarget;
};

export type GuidedCreateTaskValidation = {
  valid: boolean;
  errors: string[];
};

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isGuidedCreateTaskCategoryId(
  category: GuidedCreateTaskTemplateId,
): category is GuidedCreateTaskCategoryId {
  return GUIDED_CREATE_TASK_CATEGORY_IDS.some((categoryId) => categoryId === category);
}

export function guidedCreateTaskCategorySpec(
  category: GuidedCreateTaskTemplateId,
): GuidedCreateTaskCategorySpec | null {
  if (!isGuidedCreateTaskCategoryId(category)) return null;
  return GUIDED_CREATE_TASK_CATEGORIES.find((spec) => spec.id === category) ?? null;
}

export function guidedCreateTaskCategoryGuidance({
  category,
  frictionLookbackSessions,
  epicTemplate,
}: {
  category: GuidedCreateTaskTemplateId;
  frictionLookbackSessions?: number;
  epicTemplate?: EpicTaskTemplate;
}): string {
  if (category === "general") return "";
  if (isEpicTaskTemplateId(category) && epicTemplate?.id === category) {
    return [
      `Epic-local guidance preset: ${epicTemplate.name} (${epicTemplate.id})`,
      `Source: ${epicTemplate.relativePath}`,
      "This is additive task-formation guidance, not execution consent or permission to override common workflow, release/deploy or safety gates.",
      epicTemplate.guidance,
    ].join("\n");
  }
  return (
    guidedCreateTaskCategorySpec(category)?.guidance({ frictionLookbackSessions }) ??
    "Category-specific analysis: unavailable — stop and ask the operator to select a quick task category."
  );
}

export function validateGuidedCreateTaskIntake(
  intake: GuidedCreateTaskIntake,
  workspace: WorkspaceSummary | null,
): GuidedCreateTaskValidation {
  const errors: string[] = [];
  // Epic presets supply initial context; their snapshot and target still validate below.
  if (!compact(intake.idea) && !intake.images?.length && !isEpicTaskTemplateId(intake.category))
    errors.push("Describe the task idea before starting clarification.");
  if (
    intake.images &&
    (intake.images.length > 8 ||
      intake.images.some(
        (image) =>
          !image.id ||
          !image.tempPath ||
          !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(
            image.mimeType.toLowerCase(),
          ) ||
          image.byteSize <= 0 ||
          image.byteSize > 50 * 1024 * 1024 ||
          !Number.isInteger(image.byteSize),
      ))
  )
    errors.push("Remove invalid screenshots before starting clarification.");

  const category = guidedCreateTaskCategorySpec(intake.category);
  if (isEpicTaskTemplateId(intake.category)) {
    const template = intake.epicTemplate;
    if (
      !template ||
      template.id !== intake.category ||
      template.workspaceRoot !== workspace?.root ||
      intake.target.mode !== "existing" ||
      template.epicId !== intake.target.epicId ||
      !template.id.startsWith(`epic:${template.epicId}:`) ||
      !template.name.trim() ||
      !template.description.trim() ||
      !template.guidance.trim()
    ) {
      errors.push(
        "Selected epic template is unavailable for this target. Choose a valid task type.",
      );
    }
  } else if (intake.category !== "general" && !category) {
    errors.push("Select a task type before starting clarification.");
  } else if (intake.epicTemplate) {
    errors.push("Epic template does not match the selected task type.");
  }
  if (
    category?.requiresFrictionLookback &&
    !GUIDED_CREATE_TASK_FRICTION_LOOKBACKS.some(
      (lookback) => lookback === intake.frictionLookbackSessions,
    )
  ) {
    errors.push("Choose a bounded recent-session lookback for the friction scan.");
  }

  const { target } = intake;
  if (target.mode === "existing") {
    const { epicId } = target;
    if (!epicId) {
      errors.push("Select an existing epic or choose new epic.");
    } else if (!workspace?.epics.some((epic) => epic.id === epicId)) {
      errors.push(`Selected epic ${epicId} is not in the current workspace summary.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

function categoryForIntake(intake: GuidedCreateTaskIntake) {
  return guidedCreateTaskCategorySpec(intake.category);
}

export function guidedCreateTaskCategoryLabel(intake: GuidedCreateTaskIntake): string {
  if (intake.category === "general") return "general task";
  if (isEpicTaskTemplateId(intake.category) && intake.epicTemplate?.id === intake.category) {
    return intake.epicTemplate.name;
  }
  return categoryForIntake(intake)?.label ?? "uncategorized";
}

export function createGuidedTaskSessionId(now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `guided-create-task-${stamp}`;
}
