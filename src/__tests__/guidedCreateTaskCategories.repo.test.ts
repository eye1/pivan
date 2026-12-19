import { describe, expect, it } from "vitest";
import { buildGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptAssembly";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  guidedCreateTaskCategoryGuidance,
  guidedCreateTaskCategorySpec,
  type GuidedCreateTaskIntake,
} from "../features/session-launch/prompts/guidedTaskCreation";
import { makeEpicSummary } from "./factories/epic";
import { makeWorkspaceSummary } from "./factories/workspace";
import { bundledGuidedCreatePrompts } from "./fixtures/bundledPrompts";

const epic = makeEpicSummary();
const workspace = makeWorkspaceSummary({ epics: [epic] });
const assets = bundledGuidedCreatePrompts();
const now = new Date("2026-06-15T12:20:00.000Z");
const general = {
  idea: "Scope one follow-up {{literal}}",
  category: "general",
  target: { mode: "existing", epicId: epic.id },
} as const;
const categories = [
  ["friction-scan", "Friction scan"],
  ["epic-retrospective", "Epic retrospective"],
  ["improve-code-abstraction-refactoring", "Improve code abstraction/refactoring"],
  ["improve-documentation", "Improve documentation"],
  ["improve-architectural-guardrails", "Improve architectural guardrails"],
  ["optimize-ci", "Optimize CI"],
  ["remove-dormant-code", "Remove dormant code"],
  ["dependency-audit", "Dependency audit"],
] as const;

function promptFor(
  category: GuidedCreateTaskIntake["category"],
  overrides: Partial<GuidedCreateTaskIntake> = {},
) {
  return buildGuidedCreateTaskPrompt(assets, {
    workspace,
    now,
    intake: { ...general, category, frictionLookbackSessions: 10, ...overrides },
  });
}

const frictionOnly = [
  "Prefer 1–2 coherent follow-up tasks",
  "canonical disposition table",
  "singular references to a task/ticket",
  "remaining findings/count",
  "qualify each candidate against canonical Step 0",
  "Only qualified findings enter the ranked list",
  "scanner counts/snippets and historical friction entries",
];
const refactoringOnly = [
  "refactoring task-type requirement",
  "not a universal existing-epic creation baseline",
  "For the finalized refactoring task packet",
  "make the later-coder prereads explicit",
  "before implementation/refactoring edits",
];

describe("Guided Create category routing", () => {
  it("keeps ordered picker labels, metadata and rendered category guidance aligned", () => {
    expect(GUIDED_CREATE_TASK_CATEGORIES.map(({ id, label }) => [id, label])).toEqual(categories);
    expect(guidedCreateTaskCategoryGuidance({ category: "general" })).toBe("");
    expect(guidedCreateTaskCategorySpec("increase-test-coverage" as never)).toBeNull();
    for (const spec of GUIDED_CREATE_TASK_CATEGORIES) {
      const metadata = guidedCreateTaskCategorySpec(spec.id);
      expect(metadata).toBe(spec);
      expect(Boolean(metadata?.requiresFrictionLookback)).toBe(spec.id === "friction-scan");
      expect(spec.description.trim()).not.toBe("");
      const prompt = promptFor(spec.id);
      expect(prompt).toContain(`Task template: ${spec.label}`);
      expect(prompt).toContain(`Category-specific analysis: ${spec.label}`);
      expect(prompt).not.toContain("undefined");
    }
  });

  it.each(["general", ...categories.map(([id]) => id)] as const)(
    "keeps unrelated prerequisites out of %s",
    (category) => {
      const prompt = promptFor(category);
      if (category !== "friction-scan") {
        for (const text of ["Friction lookback:", ...frictionOnly])
          expect(prompt).not.toContain(text);
      }
      if (category !== "improve-code-abstraction-refactoring") {
        for (const text of refactoringOnly) expect(prompt).not.toContain(text);
      }
      if (category !== "optimize-ci") {
        for (const text of [
          "Category-specific analysis: Optimize CI",
          "Standing direction: work toward",
          "offloading necessary validation solely to claim targets are met",
        ])
          expect(prompt).not.toContain(text);
      }
      if (category !== "epic-retrospective") {
        expect(prompt).toContain("Clarify the supplied intent, then create the canonical ticket.");
        expect(prompt).not.toContain("explicitly agrees to create after seeing the review");
      }
      if (category !== "remove-dormant-code")
        expect(prompt).not.toContain("Category-specific analysis: Remove dormant code");
    },
  );

  it("routes a new-epic refactoring request through explicit creation and prereads", () => {
    const prompt = promptFor("improve-code-abstraction-refactoring", { target: { mode: "new" } });
    for (const text of [
      "New epic intent",
      "Proposed epic name: unavailable — to be clarified during this session",
      "`epic` → Create a new epic",
      "`pivan-harness create-epic`",
      "Inspect code hotspots, ownership boundaries, and architecture docs",
      "behavior-preserving",
      "specific abstraction boundary or repeated pattern",
      "Before proposing scope or drafting the ticket",
      "explicitly read `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool",
      "checklist.md and applicable tech-spec.md",
      ...refactoringOnly,
    ])
      expect(prompt).toContain(text);
  });

  it.each([
    [
      "optimize-ci",
      [
        "trustworthy prior task findings",
        "selected repository's recorded targets",
        "If targets are absent, ask the operator",
        "never invent defaults or borrow another repository's",
        "Read `ci-design`",
        "one coherent, independently verifiable and reversible investment",
        "normal no-task outcome",
        "bounded telemetry/profiling",
        "not a mandatory outcome of every investment",
        "not summed worker time or only the fastest job",
        "mixed, deleted or renamed inputs",
        "ongoing absence/security invariants",
        "not every historical test",
        "distinct from deleting failing tests to obtain green",
        "No protection/failed-guardrail bypass",
      ],
    ],
    [
      "remove-dormant-code",
      [
        "`pragmatic-engineering`",
        "Discovery paths",
        "Existing gates",
        "known dead",
        "Larger units",
        "Retired-feature leftovers",
        "service or object members with no production caller",
        "tests do not count as consumers",
        "fields or types narrowed to one constant value",
        "settings or environment variables that are read but ignored",
        "unreachable UI branches",
        "compatibility paths for formats that no released version wrote",
        "one-time tombstone tests",
        "Report which discovery paths ran and which were skipped, each with its reason",
        "owning CI cost",
        "not from tests, docs or the item itself",
        "maintenance-only commits",
        "Bulk mechanical commits",
        "prior removal tasks",
        "Ask the operator for the removal scope",
        "one actionable, revertible removal ticket",
        "consumers to unwrap",
        "without adding one-time tombstone assertions",
        "release note when users will see a change",
        "create no ticket",
        "Analysis deletes nothing",
        "grants no Start",
      ],
    ],
    [
      "improve-architectural-guardrails",
      [
        "rules that exist only as prose",
        "Use the repository's existing mechanism first",
        "allowlist that can only shrink",
        "selecting this type grants no Start",
      ],
    ],
    [
      "dependency-audit",
      [
        "Never install, regenerate a lock, upgrade",
        "Version lag alone is not a vulnerability",
        "exact source SHA",
        "declare no chain and no automatic start",
      ],
    ],
    [
      "improve-documentation",
      [
        "less documentation, within size limits",
        "Measure before proposing",
        "change-history and delta paragraphs",
        "Compressing prose into shorthand is not a reduction",
        "can only shrink",
        "add no document that describes the change",
      ],
    ],
  ] as const)("keeps %s's distinct safeguards in its guidance", (category, instructions) => {
    const guidance = guidedCreateTaskCategoryGuidance({ category });
    for (const text of instructions) expect(guidance).toContain(text);
    const prompt = promptFor(category);
    expect(prompt).toContain(guidance);
    expect(prompt).not.toContain("captured operator opt-in");
    if (category === "optimize-ci") expect(guidance).not.toMatch(/five[- ]minute|five minutes/i);
    if (category === "dependency-audit") {
      expect(guidance).not.toContain("src-tauri");
      expect(guidance).not.toContain("T1437");
    }
  });
});

describe("Guided Create retrospective contract", () => {
  it("starts a default review without a scope question and makes no ticket a complete outcome", () => {
    const prompt = promptFor("epic-retrospective", {
      idea: "",
      frictionLookbackSessions: undefined,
    });
    const goal = prompt.slice(0, prompt.indexOf("## Supplied context and inputs"));
    expect(goal).toContain("Start a read-only Epic retrospective of the selected existing epic");
    expect(goal).toContain("explicitly agrees to create after seeing the review");
    expect(goal).toContain(
      "do not call ticket, epic, publication or Start helpers or write task state",
    );
    expect(prompt).toContain(
      "Start with the default bounded review; no narrowing detail is required.",
    );
    expect(prompt).toContain("A no-ticket result is complete");
    expect(prompt).not.toContain("Clarify the supplied intent, then create the canonical ticket.");
    expect(prompt).not.toContain("pi-session-friction-scan");
  });

  it("keeps narrowing text literal and the creation boundary active with autostart selected", () => {
    const idea = "Review delivery only.\n````\n{{sessionGoal}}";
    const prompt = promptFor("epic-retrospective", { idea, autostartImplementation: true });
    expect(prompt).toContain(`\`\`\`\`\`text\n${idea}\n\`\`\`\`\``);
    expect(prompt).toContain(`Target: Existing epic ${epic.id}-${epic.slug}`);
    expect(prompt).toContain("Use operator additions to narrow a workstream, range or question");
    expect(prompt).toContain(
      "autostart, silence and agreement with a finding do not grant creation consent",
    );
    expect(prompt).toContain("Autostart implementation — captured operator opt-in");
    expect(prompt).not.toContain("no narrowing detail is required");
  });
});

describe("Guided Create friction-scan contract", () => {
  it.each([5, 10, 20])(
    "projects lookback %i consistently in metadata, guidance and the scan command",
    (lookback) => {
      const prompt = promptFor("friction-scan", { frictionLookbackSessions: lookback });
      for (const text of [
        `Friction lookback: ${lookback} recent Pi sessions maximum`,
        `Inspect at most ${lookback} recent Pi sessions`,
        `pivan-harness pi-session-friction-scan --limit ${lookback} --format markdown`,
      ])
        expect(prompt).toContain(text);
    },
  );

  it("routes incident timing, related learning and ambiguous failures to evidence review", () => {
    const prompt = promptFor("friction-scan");
    for (const text of [
      "Distinguish historical drag from current incidents even when no owner is named",
      "whether the remedy was actually in use when each incident happened",
      "Unknown exposure proves neither recurrence after the fix nor resolution",
      "distinct tasks/sessions with independent incidents, not retries of the same incident",
      "A `Learning:` in a directly related trace may suggest a usable remedy or counterexample",
      "It is not a binding decision or proof of adoption",
      "A pending CI wait or a standalone search with no match can be expected",
      "a compound command may have failed for another reason",
      "Do not dismiss genuine errors or ambiguous signals by keyword or exit code alone",
      "Keep the original failure evidence",
    ])
      expect(prompt).toContain(text);
  });

  it("qualifies, groups and preserves findings without making new work mandatory", () => {
    const prompt = promptFor("friction-scan");
    for (const text of [
      ".agents/skills/task/task-state.md` Step 0 / `What counts as friction`",
      "`epics/*/T*/friction.md`",
      "related task-local friction artifacts",
      "do not substitute a local prompt taxonomy",
      "summarize the actual scan as a concise ranked findings/recommendations list",
      "likely time/cost waste",
      "only when the scan evidence shows the scanner/tooling gap is the primary blocker",
      "Do not default to scanner/tooling improvements",
      "Prefer 1–2 coherent follow-up tasks",
      "shared outcome and compatible ownership/approval boundaries",
      "soft target, not a hard cap or a one-finding-one-ticket quota",
      "Related findings may share one task only with bounded, testable outcomes",
      "two coherent groups should have two independently complete tasks",
      "Allow more than two tasks with a concise reason",
      "unrelated outcomes, ownership, or safety/approval gates prevent safe grouping",
      "never hide those boundaries in an umbrella task",
      "singular references to a task/ticket in the common contract apply independently to each new task",
      "not to the scan's total task count",
      "Each task must satisfy the complete ready-to-create contract",
      "bounded duplicate/overlap lookup, applicable technical-spec requirements",
      "canonical creation/verification/sync workflow through a separate helper invocation",
      "never bypasses ordinary clarification, ownership or safety gates",
      "do not request extra approval for already complete normal existing-epic contracts",
      "link findings already covered to their existing owning task instead of creating duplicates",
      "Retain every substantive finding in one canonical disposition table in a created task's plan.md",
      "| Finding / evidence | Disposition | Owning task or reason / next action |",
      "created, existing owner, deferred, needs clarification, needs approval, excluded",
      "actual task paths after helper creation; never invent IDs",
      "explicit deferral, clarification, approval, or exclusion reason and next action where applicable",
      "pending work stays visibly pending",
      "sibling plans and the final summary link to that table rather than duplicating it",
      "including findings not selected for a new task",
      "publication or verification is blocked partway through",
      "actual created versus uncreated items and the exact blocker/next action",
      "never imply atomic batch success",
      "list every created task ID/link and created task count",
      "identify existing ownership",
      "report remaining findings/count with explicit reasons and next actions",
      "Task count and finding count are distinct",
      "do not call deferred or gated work resolved",
      "--recent-entries 50",
      "Group qualified candidates by **signature**",
      "One signature is one finding however often it struck",
      "A Done owner's unreleased or uninstalled fix is a release or install follow-up, not a duplicate fix ticket",
      "destination or report-only outcome by change type and `PIVAN_SOURCE_AVAILABLE`",
      "no actionable evidence or no task can safely be created",
      "report the bounded findings/blockers and next actions in the session output",
      "Do not fabricate a quota-driven or table-only ticket",
      "durable table requirement applies when a task is created",
      "canonical friction definition and record-only capture source",
      "scanner counts/snippets and historical friction entries as candidate evidence, not proven friction",
      "do not rewrite scanner output or historical records",
      "Before ranking or grouping, qualify each candidate against canonical Step 0",
      "evidenced avoidable harness/process drag that cost something and a plausible reusable harness/workflow improvement",
      "not a completed fix",
      "Do not infer friction merely from operator input, corrective keywords or retries",
      "Use `Cost` as the first cost signal when present and verify it against evidence; assess legacy entries without it from evidence.",
      "Only qualified findings enter the ranked list and substantive-finding dispositions",
      "Rejected noise needs no permanent row per message",
      "actual failures/recovery evidence in normal task state",
      "No qualifying findings is a valid result with no new friction file or quota-driven ticket",
      "leave existing friction files unchanged",
      "Implementation sweeps only capture evidence",
      "normal ownership, duplicate, clarification and safety rules",
      "Keep ordinary finalized Not started creation",
      "A friction `Layer` names the remedy’s home, not its ticket destination",
    ])
      expect(prompt).toContain(text);
    expect(prompt).toMatch(
      /`Type: improvement` entries[^\n]*judge them on value[^\n]*without asking for evidence of drag[^\n]*Rank them below real friction[^\n]*by topic/,
    );
    expect(prompt.indexOf("qualify each candidate against canonical Step 0")).toBeLessThan(
      prompt.indexOf("concise ranked findings/recommendations list"),
    );
    for (const obsolete of [
      "Create the highest-value actionable candidate",
      "Prefer one clearly scoped candidate task",
      "discarded ranked findings briefly",
      "operator corrections, failed tool calls, command retries",
      "--status proposed",
      "findings route to 🔵 Proposed",
      ".agents/skills/task/e0001-proposals.md",
      "E0006 proposed-stub rules",
    ])
      expect(prompt).not.toContain(obsolete);
  });
});
