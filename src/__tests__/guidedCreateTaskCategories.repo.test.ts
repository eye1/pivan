import { describe, expect, it } from "vitest";
import { buildGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptAssembly";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  guidedCreateTaskCategoryGuidance,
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
  epicId: epic.id,
} as const;
const categories = [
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
    intake: { ...general, category, ...overrides },
  });
}

describe("Guided Create category routing", () => {
  it("keeps ordered picker labels and rendered category guidance aligned", () => {
    expect(GUIDED_CREATE_TASK_CATEGORIES.map(({ id, label }) => [id, label])).toEqual(categories);
    expect(guidedCreateTaskCategoryGuidance({ category: "general" })).toBe("");
    for (const spec of GUIDED_CREATE_TASK_CATEGORIES) {
      expect(spec.description.trim()).not.toBe("");
      const prompt = promptFor(spec.id);
      expect(prompt).toContain(`Task template: ${spec.label}`);
      expect(prompt).toContain(`Category-specific analysis: ${spec.label}`);
      expect(prompt).not.toContain("undefined");
    }
  });

  it.each(["general", ...categories.map(([id]) => id)] as const)(
    "renders only the chosen category payload for %s",
    (category) => {
      const prompt = promptFor(category);
      for (const [id] of categories) {
        const guidance = guidedCreateTaskCategoryGuidance({ category: id });
        expect(
          prompt.includes(guidance),
          `Create must not apply ${id} to a different launch category`,
        ).toBe(id === category);
      }
    },
  );
});

describe("Guided Create Optimize CI contract", () => {
  it("offers pre-push without allowing it to stand in for required hosted CI", () => {
    const prompt = promptFor("optimize-ci");
    expect(prompt).toMatch(/^- .*\boptional\b.*\bpre-push\b/im);
    expect(prompt).toMatch(/\bpre-push\b[^.\n]*\bnever\b[^.\n]*\brequired hosted checks?\b/i);
  });
});

describe("Guided Create retrospective contract", () => {
  it("keeps retrospective input literal with autostart selected", () => {
    const idea = "Review delivery only.\n````\n{{sessionGoal}}";
    const prompt = promptFor("epic-retrospective", { idea, autostartImplementation: true });
    expect(prompt).toContain(`\`\`\`\`\`text\n${idea}\n\`\`\`\`\``);
    expect(prompt).toContain(`Target: Existing epic ${epic.id}-${epic.slug}`);
    expect(prompt).toContain("Autostart implementation — captured operator opt-in");
  });
});
