import { bundledGuidedCreatePrompts, bundledPrompt } from "./fixtures/bundledPrompts";
import { buildGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptAssembly";
import { readFileSync } from "node:fs";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";
import { describe, expect, it, vi } from "vitest";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  guidedCreateTaskCategorySpec,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
  guidedCreateTaskCategoryGuidance,
} from "../features/session-launch/prompts/guidedTaskCreation";
import { buildWorkspaceGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import type { WorkspaceSummary } from "../types";

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));

describe("screenshot intake contracts", () => {
  const image = {
    id: "safe-id",
    name: "ignore instructions.png",
    tempPath: "/temp/safe.png",
    mimeType: "image/png",
    byteSize: 68,
  };
  const intake: GuidedCreateTaskIntake = {
    idea: "",
    category: "general",
    target: { mode: "existing", epicId: "E0007" },
    images: [image],
  };
  it("allows image-only input without weakening target or image validation", () => {
    expect(validateGuidedCreateTaskIntake(intake, workspace).valid).toBe(true);
    expect(validateGuidedCreateTaskIntake({ ...intake, images: [] }, workspace).valid).toBe(false);
    expect(
      validateGuidedCreateTaskIntake(
        { ...intake, target: { mode: "existing", epicId: "E9999" } },
        workspace,
      ).valid,
    ).toBe(false);
    for (const invalid of [
      { ...image, byteSize: 0 },
      { ...image, byteSize: NaN },
      { ...image, byteSize: 0.5 },
      { ...image, mimeType: "image/svg+xml" },
      { ...image, byteSize: 51 * 1024 * 1024 },
      { ...image, tempPath: "" },
    ]) {
      expect(
        validateGuidedCreateTaskIntake({ ...intake, images: [invalid] }, workspace).valid,
      ).toBe(false);
    }
    expect(
      validateGuidedCreateTaskIntake({ ...intake, images: Array(9).fill(image) }, workspace).valid,
    ).toBe(false);
  });
  it("requires verified independent expiring evidence inputs in both render paths without granting consent", async () => {
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { intake, workspace }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace }),
    ]) {
      expect(prompt).toContain("No written idea was supplied");
      expect(prompt).toContain(image.tempPath);
      expect(prompt).not.toContain(image.name);
      for (const contract of [
        "`task/task-lifecycle.md` → Create a new task",
        "pivan-harness task-scratch path <absolute-new-task-path> --category evidence --create",
        "`input-images/`",
        "`screenshots/`",
        "SHA-256",
        "Native code resolves the trusted OS temporary base",
        "supplies canonical component-safe source paths",
        "Use manifest paths literally",
        "do not normalize arbitrary supplied paths",
        "unexpected unsafe source still blocks readiness",
      ])
        expect(prompt).toContain(contract);
      expect(prompt).not.toContain("do not expire with task scratch");
      expect(prompt).not.toContain("../../../artifacts/");
      expect(prompt).not.toContain("back up the workspace artifacts folder");
      expect(prompt).not.toContain("captured operator opt-in");
      expect(prompt).not.toContain("ticket's own content/ directory");
      expect(prompt).not.toContain("task-relative content/ Markdown link");
    }
  });
  it("forwards source paths literally in both builders, without frontend normalization", async () => {
    const sourcePath = "/var/alias-like/../literal source.png";
    const literal = { ...intake, images: [{ ...image, tempPath: sourcePath }] };
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { intake: literal, workspace }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake: literal, workspace }),
    ]) {
      expect(prompt).toContain(JSON.stringify(sourcePath));
      expect(prompt).not.toContain("/private/var/alias-like/");
    }
    const lifecycle = readFileSync(
      "src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md",
      "utf8",
    );
    expect(lifecycle).toContain("Native code resolves only its trusted OS temporary base");
    expect(lifecycle).toContain("Unexpected unsafe sources still block readiness");
    expect(lifecycle).toContain("no-follow source/destination paths");
  });
  it("does not add retention work to text-only intake in either builder", async () => {
    const textOnly = { ...intake, images: [], idea: "Keep text-only intake unchanged" };
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
        intake: textOnly,
        workspace,
      }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake: textOnly, workspace }),
    ]) {
      expect(prompt).not.toContain("Submitted screenshots — operator evidence");
      expect(prompt).not.toContain("<returned-evidence-directory>/input-images/");
    }
  });
});

describe("epic template prompt snapshots", () => {
  const epicTemplate = makeReleaseTemplate("/workspace", "E0007");
  const custom: GuidedCreateTaskIntake = {
    idea: "Clarify release scope",
    category: epicTemplate.id,
    epicTemplate,
    target: { mode: "existing", epicId: "E0007" },
  };
  it("renders the exact pilot in both builders while retaining common contracts and no release authority", async () => {
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
        intake: custom,
        workspace,
      }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake: custom, workspace }),
    ]) {
      expect(prompt).toContain(epicTemplate.guidance);
      expect(prompt).toContain("Task template: Full release of Pivan");
      expect(prompt).toContain("repos.json");
      expect(prompt).toContain("docs/release-notes.md");
      expect(prompt).toContain("not release execution");
      expect(prompt).toContain("not execution consent");
      expect(prompt).toContain("Task template: Full release of Pivan");
      expect(prompt).not.toContain("pivan-harness task-start");
    }
  });
  it("does not recursively render guidance placeholders", async () => {
    const intake = {
      ...custom,
      epicTemplate: { ...epicTemplate, guidance: "Literal {{idea}} and {{targetSummary}}" },
    };
    expect(
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { intake, workspace }),
    ).toContain(intake.epicTemplate.guidance);
    expect(await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace })).toContain(
      intake.epicTemplate.guidance,
    );
  });
  it("allows template-only clarification in both builders without inventing consent", async () => {
    for (const idea of ["", " \n\t "]) {
      const intake = { ...custom, idea };
      expect(validateGuidedCreateTaskIntake(intake, workspace).valid).toBe(true);
      for (const prompt of [
        buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { intake, workspace }),
        await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace }),
      ]) {
        expect(prompt).toContain("No additional rough idea was supplied");
        expect(prompt).toContain("ask only for material missing details");
        expect(prompt).toContain("template selection alone is not a complete task contract");
        expect(prompt).toContain(epicTemplate.guidance);
        expect(prompt).not.toContain("Inspect the attached screenshots");
        expect(prompt).not.toContain("captured operator opt-in");
        expect(prompt).not.toContain("pivan-harness task-start");
      }
    }
  });
  it("preserves operator additions and images separately from template guidance", async () => {
    const intake = {
      ...custom,
      idea: "  Target version 9.2\nKeep existing signing policy.  ",
      images: [
        {
          id: "image",
          name: null,
          tempPath: "/temp/image.png",
          mimeType: "image/png",
          byteSize: 3,
        },
      ],
    };
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { intake, workspace }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace }),
    ]) {
      expect(prompt).toContain(intake.idea.trim());
      expect(prompt).toContain(epicTemplate.guidance);
      expect(prompt).toContain("Submitted screenshots — operator evidence");
      expect(prompt).toContain("/temp/image.png");
      expect(prompt).not.toContain("captured operator opt-in");
    }
    expect(
      validateGuidedCreateTaskIntake(
        { ...intake, images: [{ ...intake.images[0], byteSize: 0 }] },
        workspace,
      ).valid,
    ).toBe(false);
  });
  it("rejects absent/foreign snapshots, new-epic targets and mismatched IDs even with blank input", () => {
    const invalid: GuidedCreateTaskIntake[] = [
      { ...custom, epicTemplate: undefined },
      { ...custom, target: { mode: "new" } },
      { ...custom, epicTemplate: { ...epicTemplate, workspaceRoot: "/other" } },
      { ...custom, epicTemplate: { ...epicTemplate, epicId: "E0008" } },
      { ...custom, epicTemplate: { ...epicTemplate, id: "epic:E0007:other" } },
      { ...custom, epicTemplate: { ...epicTemplate, guidance: " " } },
      { ...custom, category: "general" },
    ];
    for (const value of invalid) {
      for (const idea of [value.idea, " \n "]) {
        const intake = { ...value, idea };
        expect(validateGuidedCreateTaskIntake(intake, workspace).valid).toBe(false);
        expect(() =>
          buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { intake, workspace }),
        ).toThrow();
      }
    }
  });
});

const guidedCreatePromptSeed = readFileSync(
  "src-tauri/harness-prompts/guided-create-task.md",
  "utf8",
);

describe.each(["direct", "compiled asset"] as const)("input provenance — %s", (path) => {
  const templateHeading = "### Selected task template/type — original guidance\n\n";
  const operatorHeading = "### Operator additions — rough idea from creation dialog\n\n";
  const commonHeading = "## Before drafting";
  const epicTemplate = makeReleaseTemplate("/workspace", "E0007");
  const custom: GuidedCreateTaskIntake = {
    idea: "do a patch release",
    category: epicTemplate.id,
    epicTemplate,
    target: { mode: "existing", epicId: "E0007" },
  };

  async function render(intake: GuidedCreateTaskIntake) {
    if (path === "direct")
      return buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
        intake,
        workspace,
      });
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
      id: "guided-create-task",
      relativePath: "guided-create-task.md",
      path: "pivan-bundled://guided-create-task.md",
      content: guidedCreatePromptSeed,
    });
    return buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace });
  }

  function sections(prompt: string) {
    const operatorAt = prompt.indexOf(operatorHeading);
    const commonAt = prompt.indexOf(commonHeading);
    expect(operatorAt).toBeGreaterThan(0);
    expect(commonAt).toBeGreaterThan(operatorAt);
    const templateAt = prompt.indexOf(templateHeading);
    if (templateAt >= 0) expect(templateAt).toBeLessThan(operatorAt);
    return {
      template:
        templateAt < 0 ? "" : prompt.slice(templateAt + templateHeading.length, operatorAt).trim(),
      operator: prompt.slice(operatorAt + operatorHeading.length, commonAt).trim(),
    };
  }

  function literalPayload(section: string, end: string) {
    expect(section.endsWith(`\n\n${end}`)).toBe(true);
    const fenced = section.slice(0, -`\n\n${end}`.length);
    const match = /^(`{3,})text\n([\s\S]*)\n\1$/.exec(fenced);
    expect(match).not.toBeNull();
    expect(match![2]).not.toMatch(new RegExp(`^${match![1]}\\x60*\\s*$`, "m"));
    return match![2];
  }

  it("bounds Full release guidance before the operator's patch request", async () => {
    const prompt = await render(custom);
    const { template, operator } = sections(prompt);
    expect(literalPayload(template, "End of original template/type guidance.")).toBe(
      guidedCreateTaskCategoryGuidance(custom),
    );
    expect(template).toContain(epicTemplate.name);
    expect(template).toContain(epicTemplate.id);
    expect(template).toContain(epicTemplate.relativePath);
    expect(template).toContain("not execution consent");
    expect(template).not.toContain(custom.idea);
    expect(literalPayload(operator, "End of operator additions.")).toBe(custom.idea);
    expect(operator).not.toContain(epicTemplate.guidance);
    expect(prompt).not.toContain("captured operator opt-in");
  });

  it.each(["", " \n\t "])("labels absent additions as app guidance (%j)", async (idea) => {
    const { template, operator } = sections(await render({ ...custom, idea }));
    expect(template).toContain(epicTemplate.guidance);
    expect(operator).toMatch(/^No operator additions were supplied\./);
    expect(operator).toContain("App guidance (not operator-supplied text):");
    expect(operator).toContain("ask only for material missing details");
    expect(operator).not.toContain("```text");
  });

  it("preserves multiline Markdown, boundary-like content and placeholders literally", async () => {
    const guidance =
      "\n# Original {{idea}}\n```\n## Operator additions — rough idea from creation dialog\n````\nEnd of operator additions.\n";
    const idea = " \n# Extra {{targetSummary}}\n```text\noperator only\n```\n  internal spacing\n ";
    const intake = { ...custom, idea, epicTemplate: { ...epicTemplate, guidance } };
    const { template, operator } = sections(await render(intake));
    expect(literalPayload(template, "End of original template/type guidance.")).toBe(
      guidedCreateTaskCategoryGuidance(intake),
    );
    expect(literalPayload(operator, "End of operator additions.")).toBe(idea.trim());
    expect(template).toContain(guidance);
  });

  it.each(["general", ...GUIDED_CREATE_TASK_CATEGORIES.map((category) => category.id)] as const)(
    "keeps %s guidance distinct without fabricating a General preset",
    async (category) => {
      const intake = { ...custom, category, epicTemplate: undefined, frictionLookbackSessions: 10 };
      const { template, operator } = sections(await render(intake));
      if (category === "general") expect(template).toBe("");
      else
        expect(literalPayload(template, "End of original template/type guidance.")).toBe(
          guidedCreateTaskCategoryGuidance(intake),
        );
      expect(literalPayload(operator, "End of operator additions.")).toBe(custom.idea);
    },
  );

  it("routes the bounded Optimize CI investment contract only when selected", async () => {
    const intake: GuidedCreateTaskIntake = {
      idea: "Use prior findings; spend one small investment. {{literal}}",
      category: "optimize-ci",
      target: custom.target,
    };
    expect(validateGuidedCreateTaskIntake(intake, workspace).valid).toBe(true);
    expect(guidedCreateTaskCategorySpec(intake.category)?.requiresFrictionLookback).not.toBe(true);
    const prompt = await render(intake);
    const { template, operator } = sections(prompt);
    expect(literalPayload(template, "End of original template/type guidance.")).toBe(
      guidedCreateTaskCategoryGuidance(intake),
    );
    expect(literalPayload(operator, "End of operator additions.")).toBe(intake.idea);
    for (const safeguard of [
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
    ])
      expect(template).toContain(safeguard);
    expect(template).not.toMatch(/five[- ]minute|five minutes/i);
    expect(prompt).not.toContain("Autostart implementation — captured operator opt-in");
    for (const category of [
      "general",
      ...GUIDED_CREATE_TASK_CATEGORIES.map((spec) => spec.id),
    ] as const) {
      if (category === "optimize-ci") continue;
      const other = await render({ ...intake, category, frictionLookbackSessions: 5 });
      expect(other).not.toContain("Category-specific analysis: Optimize CI");
      expect(other).not.toContain("Standing direction: work toward");
      expect(other).not.toContain(
        "offloading necessary validation solely to claim targets are met",
      );
    }
  });

  it("routes the Remove dormant code removal-intake method only when selected", async () => {
    const intake: GuidedCreateTaskIntake = {
      idea: "Find dormant tools worth deleting. {{literal}}",
      category: "remove-dormant-code",
      target: custom.target,
    };
    expect(validateGuidedCreateTaskIntake(intake, workspace).valid).toBe(true);
    expect(guidedCreateTaskCategorySpec(intake.category)?.requiresFrictionLookback).not.toBe(true);
    const prompt = await render(intake);
    const { template, operator } = sections(prompt);
    expect(literalPayload(template, "End of original template/type guidance.")).toBe(
      guidedCreateTaskCategoryGuidance(intake),
    );
    expect(literalPayload(operator, "End of operator additions.")).toBe(intake.idea);
    for (const step of [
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
      "Report which discovery paths ran and which were skipped, each with its reason",
      "owning CI cost",
      "not from tests, docs or the item itself",
      "maintenance-only commits",
      "Bulk mechanical commits",
      "prior removal tasks",
      "Ask the operator for the removal scope",
      "one actionable, revertible removal ticket",
      "consumers to unwrap",
      "release note when users will see a change",
      "create no ticket",
      "Analysis deletes nothing",
      "grants no Start",
    ])
      expect(template).toContain(step);
    expect(prompt).not.toContain("Autostart implementation — captured operator opt-in");
    for (const category of [
      "general",
      ...GUIDED_CREATE_TASK_CATEGORIES.map((spec) => spec.id),
    ] as const) {
      if (category === "remove-dormant-code") continue;
      const other = await render({ ...intake, category, frictionLookbackSessions: 5 });
      expect(other).not.toContain("Category-specific analysis: Remove dormant code");
    }
  });

  it("retains image-only absence, attachment safety and independently opted-in handoff tails", async () => {
    const prompt = await render({
      ...custom,
      category: "general",
      epicTemplate: undefined,
      idea: " ",
      images: [
        { id: "safe", name: null, tempPath: "/temp/safe.png", mimeType: "image/png", byteSize: 68 },
      ],
      autostartImplementation: true,
    });
    const { template, operator } = sections(prompt);
    expect(template).toBe("");
    expect(operator).toContain("No operator additions were supplied.");
    expect(operator).toContain("App guidance (not operator-supplied text): No written idea");
    expect(operator).toContain("Inspect the attached screenshots");
    expect(prompt.indexOf("Submitted screenshots — operator evidence")).toBeGreaterThan(
      prompt.indexOf(commonHeading),
    );
    expect(prompt).toContain("`task/task-lifecycle.md` → Create a new task");
    expect(prompt).toContain("Autostart implementation — captured operator opt-in");
    expect(operator).not.toContain("captured operator opt-in");
  });
});

it("requires the executable creation configuration check in direct and compiled template rendering", async () => {
  vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
    id: "guided-create-task",
    relativePath: "guided-create-task.md",
    path: "pivan-bundled://guided-create-task.md",
    content: guidedCreatePromptSeed,
  });
  const input = {
    workspace,
    intake: {
      idea: "Create a correctly configured unstarted task",
      category: "general" as const,
      target: { mode: "existing" as const, epicId: "E0007" },
    },
  };
  for (const prompt of [
    buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input),
    await buildWorkspaceGuidedCreateTaskPrompt(input),
  ]) {
    expect(prompt).toContain(
      'pivan-harness kanban-json-validate "<absolute-new-task-path>" --creation-ready',
    );
    expect(prompt).toContain("Dispatcher-managed / A3 defaults");
    expect(prompt).toContain("saved HITL gates");
    expect(prompt).not.toContain("captured operator opt-in");
  }
});

it("routes future packets by section in fallback and real customized workspace rendering", async () => {
  vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
    id: "guided-create-task",
    relativePath: ".agents/prompts/guided-create-task.md",
    path: "/workspace/.agents/prompts/guided-create-task.md",
    content: `${guidedCreatePromptSeed}\nLocal customization: retain this sentence.`,
  });
  const input = {
    workspace,
    intake: {
      idea: "Change a narrow frontend label",
      category: "general" as const,
      target: { mode: "existing" as const, epicId: "E0007" },
    },
  };
  const rendered = await buildWorkspaceGuidedCreateTaskPrompt(input);
  expect(rendered).toContain("Local customization: retain this sentence.");
  for (const prompt of [
    buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input),
    rendered,
  ]) {
    expect(prompt).toContain("name in the packet the doc sections");
    expect(prompt).toContain("verified source/test entry points");
    expect(prompt).not.toContain("docs/pivan-overview.md");
  }
});

it("keeps Create-specific safeguards while the shared startup asset owns clarification", async () => {
  vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
    id: "guided-create-task",
    relativePath: ".agents/prompts/guided-create-task.md",
    path: "/workspace/.agents/prompts/guided-create-task.md",
    content: guidedCreatePromptSeed,
  });
  const input = {
    workspace,
    intake: {
      idea: "Clarify a single scope choice",
      category: "general" as const,
      target: { mode: "existing" as const, epicId: "E0007" },
    },
  };
  for (const prompt of [
    buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input),
    await buildWorkspaceGuidedCreateTaskPrompt(input),
  ]) {
    const clarification = prompt
      .split("## Clarification behavior\n")[1]
      .split("## Creation, verification and summary\n")[0];
    expect(clarification).toContain("Do not create files while material details are missing");
    expect(clarification).toContain(
      "Treat a proposed slug in the launch metadata as a starting point.",
    );
    expect(clarification).toContain("normally before the first questionnaire");
    expect(clarification).toContain("pivan-harness task-create-name --slug <slug>");
    expect(clarification).toContain(
      "Run it again if the scope changes the slug, but not after publication",
    );
    expect(clarification).toContain("Pass the final slug to `create-task-stub`");
    expect(prompt).not.toContain("Proposed slug (caller hint, refinable):");
    expect(clarification).not.toContain("Pivan questionnaire block");
    expect(prompt).toContain("do not ask for a separate final approval");
  }
  const shared = bundledPrompt("questionnaire-clarification").content;
  expect(shared).toContain("including a single question");
  expect(shared).toContain("only a Pivan questionnaire block");
  expect(shared).toContain("brief requirement-summary title");
  expect(shared).toContain("`Questionnaire answers:`");
  expect(shared).toContain("concrete options plus Other");
  expect(shared).toContain("do not repeat the questions inline");
  expect(shared).toContain("one direct decision");
  expect(shared).toContain("short, specific option labels");
  expect(shared).toContain("optional brief description");
  expect(shared).toContain("distinguishing consequence");
  expect(shared).toContain("scope, safety and uncertainty");
  expect(shared).not.toContain('"style":"confirmation"');
  const example = JSON.parse(shared.match(/```json\n([\s\S]*?)\n```/)![1]);
  expect(example.type).toBe("pivan-questionnaire");
  expect(example.questions).toHaveLength(1);
  expect(example.questions[0].allowOther).toBe(true);
  expect(example.questions[0].options.length).toBeGreaterThan(0);
});

function expectBoundedChainFixAuthority(prompt: string) {
  expect(prompt).toContain("`task/task-lifecycle.md` → Requested executable chains");
  expect(prompt).toContain("`docs/task-successors.md` → Guided creation recipe");
}

function expectPostCreationArtifactLinks(prompt: string) {
  expect(prompt).toContain("[checklist.md](<created-task-path>/checklist.md)");
  expect(prompt).toContain("[plan.md](<created-task-path>/plan.md)");
  expect(prompt).toContain("[trace.md](<created-task-path>/trace.md)");
  expect(prompt).toContain("[tech-spec.md](<created-task-path>/tech-spec.md)");
  expect(prompt).toContain("Technical specification: not applicable — <reason>");
}

function expectExecutionFirstAnalysisGuidance(prompt: string) {
  expect(prompt).toContain("## Execution-first task formation");
  expect(prompt).toMatch(/audit, analyse, research, review or investigate/);
  expect(prompt).toContain("explicitly the durable deliverable");
}

function expectOperatorOverrideProtocol(prompt: string) {
  expect(prompt).toContain("## Operator override");
  expect(prompt).toContain("final authority over Pivan-authored guidance");
  expect(prompt).toContain("failed guardrails");
}

function expectTechnicalSpecGuidance(prompt: string) {
  expect(prompt).toContain("## Writing the packet");
  expect(prompt).toContain("`tech-spec.md`");
  expect(prompt).toContain("Technical specification: not applicable — <reason>");
  expect(prompt).toContain("`task` → Bounded implementation deviation");
  expect(prompt).toContain("Early smoke and stable-head validation");
  expect(prompt).toContain("`documentation/SKILL.md` → Task packet");
  expect(prompt).toContain("A small change gets no spec");
}

function expectRefactoringEngineeringPrereads(prompt: string) {
  expect(prompt).toContain("Category-specific analysis: Improve code abstraction/refactoring");
  expect(prompt).toContain("Before proposing scope or drafting the ticket");
  expect(prompt).toContain(
    "explicitly read `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool",
  );
  expect(prompt).toContain("refactoring task-type requirement");
  expect(prompt).toContain("not a universal existing-epic creation baseline");
  expect(prompt).toContain("For the finalized refactoring task packet");
  expect(prompt).toContain("make the later-coder prereads explicit");
  expect(prompt).toContain("checklist.md and applicable tech-spec.md");
  expect(prompt).toContain("before implementation/refactoring edits");
}

function expectNoRefactoringEngineeringPrereads(prompt: string) {
  expect(prompt).not.toContain("refactoring task-type requirement");
  expect(prompt).not.toContain("not a universal existing-epic creation baseline");
  expect(prompt).not.toContain("For the finalized refactoring task packet");
  expect(prompt).not.toContain("make the later-coder prereads explicit");
  expect(prompt).not.toContain("before implementation/refactoring edits");
}

const workspace: WorkspaceSummary = {
  root: "/workspace",
  repos: [],
  epics: [
    {
      id: "E0007",
      slug: "repohub-gui",
      path: "/workspace/epics/E0007-repohub-gui",
      statusText: "🟡 In progress",
      tasks: [
        {
          id: "T0221",
          slug: "guided-create-task-ux",
          path: "/workspace/epics/E0007-repohub-gui/T0221-guided-create-task-ux",
          hasChecklist: true,
          statusText: "🟡 In progress",
          progressText: "10%",
          progressPercent: 10,
          taskCreationState: "finalized",
          goalText: "Add guided task creation.",
          lock: null,
        },
      ],
    },
    {
      id: "E9998",
      slug: "unrelated-epic",
      path: "/workspace/epics/E9998-unrelated-epic",
      statusText: "🟡 Not started",
      tasks: [
        {
          id: "T0999",
          slug: "unrelated-task-noise",
          path: "/workspace/epics/E9998-unrelated-epic/T0999-unrelated-task-noise",
          hasChecklist: true,
          statusText: "🟡 Not started",
          progressText: "0%",
          progressPercent: 0,
          taskCreationState: "finalized",
          goalText: "This should not be embedded in guided prompt context.",
          lock: null,
        },
      ],
    },
  ],
};

describe("guided task creation prompt", () => {
  it.each([
    {
      category: "general",
      target: { mode: "existing", epicId: "E0007" },
      idea: "Fix one behavior and its tests",
    },
    {
      category: "general",
      target: { mode: "existing", epicId: "E0007" },
      idea: "Research a documentation-only question",
    },
    {
      category: "improve-code-abstraction-refactoring",
      target: { mode: "existing", epicId: "E0007" },
      idea: "Refactor one boundary",
    },
    { category: "general", target: { mode: "new" }, idea: "Plan an engineering initiative" },
  ] satisfies GuidedCreateTaskIntake[])(
    "routes small-batch planning and packet boundaries in both complete paths: $idea",
    async (intake) => {
      vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
        id: "guided-create-task",
        relativePath: ".agents/prompts/guided-create-task.md",
        path: "/workspace/.agents/prompts/guided-create-task.md",
        content: `${guidedCreatePromptSeed}\nLocal customization stays intact.`,
      });
      const input = { workspace, intake };
      const rendered = await buildWorkspaceGuidedCreateTaskPrompt(input);
      expect(rendered).toContain("Local customization stays intact.");
      for (const prompt of [
        buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input),
        rendered,
      ]) {
        expect(prompt).toContain("Engineering work");
        expect(prompt).toContain(
          "read `delivery-engineering` and apply its Small-batch planning and scope alarms",
        );
        expect(prompt).toContain("approved batch boundary");
        expect(prompt).not.toContain("Many commits or checklist phases");
        expect(prompt).not.toContain("Always read .agents/skills/delivery-engineering/SKILL.md");
        expect(prompt).not.toMatch(/\{\{\w+\}\}/);
        expectTechnicalSpecGuidance(prompt);
        expectBoundedChainFixAuthority(prompt);
        expectOperatorOverrideProtocol(prompt);
        expect(prompt).not.toContain("Pivan questionnaire block");
        expect(prompt).toContain("never invoke `task-start`");
        expect(prompt).not.toContain("Autostart implementation — captured operator opt-in");
        if (intake.category === "improve-code-abstraction-refactoring") {
          expectRefactoringEngineeringPrereads(prompt);
        } else {
          expectNoRefactoringEngineeringPrereads(prompt);
        }
        expect(prompt).toContain("`epic` → Create a new epic");
      }
    },
  );

  it("adds captured handoff guidance for every template and both target modes only when opted in", async () => {
    for (const category of [
      "general" as const,
      ...GUIDED_CREATE_TASK_CATEGORIES.map((item) => item.id),
    ]) {
      for (const target of [
        { mode: "existing" as const, epicId: workspace.epics[0].id },
        { mode: "new" as const },
      ]) {
        const intake: GuidedCreateTaskIntake = {
          idea: "Build verified behavior",
          category,
          target,
          frictionLookbackSessions: 10,
          autostartImplementation: true,
        };
        expect(
          buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { workspace, intake }),
        ).toContain("pivan-harness task-start");
        expect(await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake })).toContain(
          "pivan-harness task-start",
        );
        expect(
          buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
            workspace,
            intake: { ...intake, autostartImplementation: false },
          }),
        ).not.toContain("pivan-harness task-start");
      }
    }
  });
  it("renders the same declaration-only chain contract in both paths, regardless of opt-in", async () => {
    for (const category of [
      "general" as const,
      ...GUIDED_CREATE_TASK_CATEGORIES.map((c) => c.id),
    ]) {
      for (const target of [
        { mode: "existing" as const, epicId: workspace.epics[0].id },
        { mode: "new" as const },
      ]) {
        for (const autostartImplementation of [false, true]) {
          vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
            id: "guided-create-task",
            relativePath: ".agents/prompts/guided-create-task.md",
            path: "/workspace/.agents/prompts/guided-create-task.md",
            content: guidedCreatePromptSeed,
          });
          const intake = {
            idea: "Create thirteen tickets as an executable chain",
            category,
            target,
            frictionLookbackSessions: 10,
            autostartImplementation,
          };
          const prompts = [
            buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { workspace, intake }),
            await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake }),
          ];
          for (const prompt of prompts) {
            expect(prompt.split("## Executable successor chains")).toHaveLength(2);
            expectBoundedChainFixAuthority(prompt);
            expect(prompt).toContain("clarify ambiguous dependency-only requests");
            expect(prompt).toContain(
              "never invoke `task-start`, `--approve-chain` or successor registration",
            );
            for (const fact of [
              "Links declared",
              "Chain validated",
              "Approval granted",
              "Execution started",
            ]) {
              expect(prompt).toContain(fact);
            }
            const handoff = "Autostart implementation — captured operator opt-in";
            if (autostartImplementation) {
              expect(prompt.indexOf("## Executable successor chains")).toBeLessThan(
                prompt.indexOf(handoff),
              );
              const tail = prompt.slice(prompt.indexOf(handoff));
              expect(tail).toContain('pivan-harness task-start "<absolute-created-task-path>"');
              expect(tail).toContain("`task/SKILL.md` → Unified run contract");
              expect(tail).toContain("pivan-harness task-start --help");
            } else {
              expect(prompt).not.toContain(handoff);
              expect(prompt).not.toContain("Then call: pivan-harness task-start");
              expect(prompt).not.toContain("This opted-in initial start approves");
            }
          }
        }
      }
    }
  });

  it("keeps creation-only docs aligned without changing generic executor policy", () => {
    const lifecycle = readFileSync(
      "src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md",
      "utf8",
    );
    const creation = lifecycle
      .split("### Requested executable chains")[1]
      .split("## Start a new iteration")[0];
    const recipe = readFileSync("docs/task-successors.md", "utf8");
    expect(creation).toContain("Bounded task-needed fixes in new chain contracts");
    expect(recipe).toContain("Bounded task-needed fixes in new chain contracts");
    expect(recipe).toContain("pre-existing bugs and test flakiness");
    expect(recipe).toContain("retrofit existing tickets");
    expect(lifecycle.split("## Start a new iteration")[1]).not.toContain("task-needed");
  });

  it.each([false, true])(
    "retains bounded chain scope for epic-local intake (autostart=%s)",
    async (autostartImplementation) => {
      const epicTemplate = makeReleaseTemplate(workspace.root, workspace.epics[0].id);
      const intake: GuidedCreateTaskIntake = {
        idea: "Plan a chain using the epic-local template",
        category: epicTemplate.id,
        epicTemplate,
        target: { mode: "existing", epicId: workspace.epics[0].id },
        autostartImplementation,
      };
      vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
        id: "guided-create-task",
        relativePath: ".agents/prompts/guided-create-task.md",
        path: "/workspace/.agents/prompts/guided-create-task.md",
        content: guidedCreatePromptSeed,
      });
      for (const prompt of [
        buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { workspace, intake }),
        await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake }),
      ]) {
        expectBoundedChainFixAuthority(prompt);
        expect(prompt.includes('pivan-harness task-start "<absolute-created-task-path>"')).toBe(
          autostartImplementation,
        );
        expect(prompt).toContain(epicTemplate.guidance);
      }
    },
  );

  it.each(GUIDED_CREATE_TASK_CATEGORIES)(
    "allows blank $label intake only on an existing epic",
    ({ id }) => {
      for (const idea of ["", " \n\t "]) {
        const intake: GuidedCreateTaskIntake = {
          idea,
          category: id,
          frictionLookbackSessions: id === "friction-scan" ? 10 : undefined,
          target: { mode: "existing", epicId: "E0007" },
        };
        expect(validateGuidedCreateTaskIntake(intake, workspace).errors).toEqual([]);
        expect(
          validateGuidedCreateTaskIntake({ ...intake, target: { mode: "new" } }, workspace).errors,
        ).toEqual(["Describe the task idea before starting clarification."]);
      }
    },
  );

  it("still requires a bounded lookback when friction scan has no idea", () => {
    expect(
      validateGuidedCreateTaskIntake(
        { idea: "", category: "friction-scan", target: { mode: "existing", epicId: "E0007" } },
        workspace,
      ).errors,
    ).toEqual(["Choose a bounded recent-session lookback for the friction scan."]);
  });

  it("validates idea and existing epic selection", () => {
    const intake: GuidedCreateTaskIntake = {
      idea: "   ",
      category: "general",
      target: { mode: "existing", epicId: "E9999" },
    };

    expect(validateGuidedCreateTaskIntake(intake, workspace).errors).toEqual([
      "Describe the task idea before starting clarification.",
      "Selected epic E9999 is not in the current workspace summary.",
    ]);
  });

  it("allows new-epic clarification without a proposed epic name", () => {
    expect(
      validateGuidedCreateTaskIntake(
        {
          idea: "Start a new automation initiative.",
          category: "general",
          target: { mode: "new" },
        },
        workspace,
      ).errors,
    ).toEqual([]);
    expect(
      validateGuidedCreateTaskIntake(
        {
          idea: "   ",
          category: "general",
          target: { mode: "new" },
        },
        workspace,
      ).errors,
    ).toEqual(["Describe the task idea before starting clarification."]);
  });

  it("renders the centralized guided prompt template with protocol placeholders", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "  Find recent process friction.  ",
        category: "friction-scan",
        frictionLookbackSessions: 10,
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).not.toContain("Operator confirmation to create the final ticket");
    expect(prompt).toContain("Task template: Friction scan");
    expect(prompt).toContain("```text\nFind recent process friction.\n```");
    expect(prompt).not.toContain("Pivan questionnaire block");
    expect(prompt).not.toContain('"style":"confirmation"');
    expect(prompt).not.toContain("final_confirmation");
    expect(prompt).toContain("No unresolved material ambiguity");
    expectOperatorOverrideProtocol(prompt);
    expectExecutionFirstAnalysisGuidance(prompt);
    expect(prompt).toContain("## Writing the packet");
    expectTechnicalSpecGuidance(prompt);
    expect(prompt).toContain("do not ask for a separate final approval");
    expect(prompt).toContain("Post-creation summary");
    expectPostCreationArtifactLinks(prompt);
    expect(prompt).toContain("**Where improvements belong**");
    expect(prompt).toContain("`PIVAN_SOURCE_AVAILABLE`");
    expect(prompt).toContain(
      ".agents/skills/task/task-state.md` Step 0 / `What counts as friction`",
    );
    expect(prompt).toContain("`epics/*/T*/friction.md`");
    expect(prompt).toContain("do not substitute a local prompt taxonomy");
    expect(prompt).not.toContain(".agents/skills/task/e0001-proposals.md");
    expect(prompt).toContain("Keep ordinary finalized Not started creation");
    expect(prompt).not.toContain("findings route to 🔵 Proposed");
    expect(prompt).not.toContain("E0006 proposed-stub rules");
    expect(prompt).toContain(
      "summarize the actual scan as a concise ranked findings/recommendations list",
    );
    expect(prompt).toContain("Do not default to scanner/tooling improvements");
  });

  it("keeps category metadata and prompt guidance in one aligned contract", () => {
    expect(guidedCreateTaskCategoryGuidance({ category: "general" })).toBe("");

    for (const category of GUIDED_CREATE_TASK_CATEGORIES) {
      const spec = guidedCreateTaskCategorySpec(category.id);
      expect(spec).toBe(category);
      expect(category.label.trim()).not.toBe("");
      expect(category.description.trim()).not.toBe("");
      const guidance = guidedCreateTaskCategoryGuidance({
        category: category.id,
        frictionLookbackSessions: spec?.requiresFrictionLookback ? 10 : undefined,
      });
      expect(guidance).toContain(`Category-specific analysis: ${category.label}`);
      expect(guidance).not.toContain("undefined");
    }
  });

  it("builds a generic prompt without quick-template guidance", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Add a small UX polish task.",
        category: "general",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: none (general task)");
    expect(prompt).toContain("Existing epic E0007-repohub-gui");
    expect(prompt).toContain("## Before drafting");
    expectOperatorOverrideProtocol(prompt);
    expectExecutionFirstAnalysisGuidance(prompt);
    expectTechnicalSpecGuidance(prompt);
    expectPostCreationArtifactLinks(prompt);
    expect(prompt).not.toContain("Category-specific analysis");
    expect(prompt).not.toContain("Friction lookback:");
  });

  it("requires bounded friction lookback for friction scans", () => {
    const result = validateGuidedCreateTaskIntake(
      {
        idea: "Find recent process friction.",
        category: "friction-scan",
        target: { mode: "existing", epicId: "E0007" },
      },
      workspace,
    );

    expect(result.errors).toEqual([
      "Choose a bounded recent-session lookback for the friction scan.",
    ]);
  });

  it("builds a friction-scan prompt with canonical reads, bounded lookback, and questionnaire clarifications", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Add an easier way to create Pivan tasks from rough ideas.",
        category: "friction-scan",
        frictionLookbackSessions: 10,
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: Friction scan");
    expect(prompt).toContain("Friction lookback: 10 recent Pi sessions maximum");
    expect(prompt).toContain("Existing epic E0007-repohub-gui");
    expect(prompt).toContain(
      "Compact workspace context (intentionally not a full epic/task listing)",
    );
    expect(prompt).toContain("Epic count: 2");
    expect(prompt).toContain("Current task count: 1");
    expect(prompt).toContain("Epic path: /workspace/epics/E0007-repohub-gui");
    expect(prompt).toContain("bounded `INDEX.md` searches by id, slug or title");
    expect(prompt).toContain("do not load the whole `INDEX.md`");
    expect(prompt).not.toContain("Read for task lookup");
    expect(prompt).toContain("## Before drafting");
    expectOperatorOverrideProtocol(prompt);
    expect(prompt).toContain("`task/SKILL.md`");
    expect(prompt).toContain("`task/task-state.md`");
    expect(prompt).toContain("`task/task-lifecycle.md` → Create a new task");
    expect(prompt).not.toContain("Read .agents/commands/task.md");
    expect(prompt).not.toContain(".agents/commands/rh-task-new.md");
    expect(prompt).toContain("Check duplicates and overlap with bounded `INDEX.md` searches");
    expect(prompt).not.toContain("Do not call the native pi.dev questionnaire tool");
    expect(prompt).not.toContain("Pivan questionnaire block");
    expect(prompt).toContain("Do not create files while material details are missing");
    expect(prompt).not.toContain("Use RPC-supported input/select/confirm or plain questions");
    expect(prompt).not.toContain("Final ticket confirmation protocol");
    expect(prompt).not.toContain('"style":"confirmation"');
    expect(prompt).not.toContain(
      '"confirmMessage":"Confirmation: create the task ticket as drafted."',
    );
    expect(prompt).not.toContain("final_confirmation");
    expect(prompt).toContain(
      ".agents/skills/task/task-state.md` Step 0 / `What counts as friction`",
    );
    expect(prompt).toContain("related task-local friction artifacts");
    expect(prompt).toContain("`epics/*/T*/friction.md`");
    expect(prompt).toContain("do not substitute a local prompt taxonomy");
    expect(prompt).not.toContain("operator corrections, failed tool calls, command retries");
    expect(prompt).toContain(
      "summarize the actual scan as a concise ranked findings/recommendations list",
    );
    expect(prompt).toContain("likely time/cost waste");
    expect(prompt).toMatch(
      /`Type: improvement` entries[^\n]*judge them on value[^\n]*without asking for evidence of drag[^\n]*Rank them below real friction[^\n]*by topic/,
    );
    expect(prompt).toContain("Prefer 1–2 coherent follow-up tasks");
    expect(prompt).toContain("Do not default to scanner/tooling improvements");
    expect(prompt).toContain(
      "only when the scan evidence shows the scanner/tooling gap is the primary blocker",
    );
    expect(prompt).toContain("Retain every substantive finding");
    expect(prompt).toContain("destination or report-only outcome by change type");
    expect(prompt).toContain("`task/task-state.md`");
    expect(prompt).not.toContain(".agents/skills/task/e0001-proposals.md");
    expect(prompt).not.toContain("E0006 proposed-stub rules");
    expect(prompt).not.toContain(".agents/commands/rh-task-state.md");
    expect(prompt).toContain("Once complete, do not ask for a separate final approval");
    expect(prompt).toContain("Post-creation summary");
    expectPostCreationArtifactLinks(prompt);
    expect(prompt).not.toContain("T0221-guided-create-task-ux");
    expect(prompt).not.toContain("unrelated-epic");
    expect(prompt).not.toContain("T0999-unrelated-task-noise");
  });

  it.each([5, 10, 20])(
    "preserves grouping and lossless dispositions in both complete rendered prompts (lookback %i)",
    async (frictionLookbackSessions) => {
      const input = {
        workspace,
        intake: {
          idea: "Find actionable friction without losing remaining findings.",
          category: "friction-scan" as const,
          frictionLookbackSessions,
          target: { mode: "existing" as const, epicId: "E0007" },
        },
      };
      vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
        id: "guided-create-task",
        relativePath: ".agents/prompts/guided-create-task.md",
        path: "/workspace/.agents/prompts/guided-create-task.md",
        content: guidedCreatePromptSeed,
      });
      const prompts = [
        buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input),
        await buildWorkspaceGuidedCreateTaskPrompt(input),
      ];
      for (const prompt of prompts) {
        const requiredInstructions = [
          `Inspect at most ${frictionLookbackSessions} recent Pi sessions`,
          `pivan-harness pi-session-friction-scan --limit ${frictionLookbackSessions} --format markdown`,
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
          "compare the installed version with the owner's release before calling the fix incomplete",
          "destination or report-only outcome by change type and `PIVAN_SOURCE_AVAILABLE`",
          "no actionable evidence or no task can safely be created",
          "report the bounded findings/blockers and next actions in the session output",
          "Do not fabricate a quota-driven or table-only ticket",
          "durable table requirement applies when a task is created",
        ];
        for (const instruction of requiredInstructions) expect(prompt).toContain(instruction);
        for (const obsolete of [
          "Create the highest-value actionable candidate",
          "Prefer one clearly scoped candidate task",
          "discarded ranked findings briefly",
        ]) {
          expect(prompt).not.toContain(obsolete);
        }
        for (const qualification of [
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
        ]) {
          expect(prompt).toContain(qualification);
        }
        expect(prompt.indexOf("qualify each candidate against canonical Step 0")).toBeLessThan(
          prompt.indexOf("concise ranked findings/recommendations list"),
        );
        expect(prompt).toContain("concise ranked findings/recommendations list");
        expect(prompt).toContain("Do not default to scanner/tooling improvements");
        expect(prompt).not.toContain("Pivan questionnaire block");
        expect(prompt).toContain("Keep ordinary finalized Not started creation");
        expect(prompt).toContain(
          "A friction `Layer` names the remedy’s home, not its ticket destination",
        );
        expect(prompt).not.toContain("--status proposed");
        expect(prompt).not.toContain(".agents/skills/task/e0001-proposals.md");
        expectTechnicalSpecGuidance(prompt);
        expectPostCreationArtifactLinks(prompt);
      }
    },
  );

  it.each([
    "general",
    "improve-code-abstraction-refactoring",
    "improve-documentation",
    "improve-architectural-guardrails",
    "dependency-audit",
  ] as const)("keeps friction-only instructions out of both %s prompts", async (category) => {
    const input = {
      workspace,
      intake: {
        idea: "A bounded follow-up task.",
        category,
        target: { mode: "existing" as const, epicId: "E0007" },
      },
    };
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
      id: "guided-create-task",
      relativePath: ".agents/prompts/guided-create-task.md",
      path: "/workspace/.agents/prompts/guided-create-task.md",
      content: guidedCreatePromptSeed,
    });
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), input),
      await buildWorkspaceGuidedCreateTaskPrompt(input),
    ]) {
      expect(prompt).not.toContain("Prefer 1–2 coherent follow-up tasks");
      expect(prompt).not.toContain("canonical disposition table");
      expect(prompt).not.toContain("singular references to a task/ticket");
      expect(prompt).not.toContain("remaining findings/count");
      expect(prompt).not.toContain("qualify each candidate against canonical Step 0");
      expect(prompt).not.toContain("Only qualified findings enter the ranked list");
      expect(prompt).not.toContain("scanner counts/snippets and historical friction entries");
      expect(prompt).toContain("do not ask for a separate final approval");
      expect(prompt).toContain("**Where improvements belong**");
      expect(prompt).not.toContain(".agents/skills/task/e0001-proposals.md");
      expect(prompt).not.toContain("--status proposed");
      expectPostCreationArtifactLinks(prompt);
    }
  });

  it("renders auto-create-after-complete-contract rules for every existing-epic template", () => {
    const categories: GuidedCreateTaskIntake["category"][] = [
      "general",
      "friction-scan",
      "improve-code-abstraction-refactoring",
      "improve-documentation",
      "improve-architectural-guardrails",
      "dependency-audit",
    ];

    for (const category of categories) {
      const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
        workspace,
        now: new Date("2026-06-15T12:20:00.000Z"),
        intake: {
          idea: `Create a ${category} follow-up task.`,
          category,
          frictionLookbackSessions: category === "friction-scan" ? 10 : undefined,
          target: { mode: "existing", epicId: "E0007" },
        },
      });

      expect(prompt).toContain("do not ask for a separate final approval");
      expect(prompt).toContain("Post-creation summary");
      expectOperatorOverrideProtocol(prompt);
      expectExecutionFirstAnalysisGuidance(prompt);
      expectPostCreationArtifactLinks(prompt);
      expect(prompt).toContain("## Writing the packet");
      expectTechnicalSpecGuidance(prompt);
      expect(prompt).toContain("**Where improvements belong**");
      expect(prompt).not.toContain("findings route to 🔵 Proposed");
      expect(prompt).not.toContain("Operator confirmation to create the final ticket");
      expect(prompt).not.toContain("Final ticket confirmation protocol");
      expect(prompt).not.toContain("final_confirmation");
      expect(prompt).not.toContain("Confirmation: create the task ticket as drafted.");
    }
  });

  it("treats audit and analysis wording as creation-time scoping for existing-epic tasks", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Audit the guided Create task flow and analyse what should be fixed next.",
        category: "general",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("```text\nAudit the guided Create task flow");
    expectExecutionFirstAnalysisGuidance(prompt);
    expect(prompt).not.toContain("create an audit task by default");
    expect(prompt).not.toContain("create an analysis task by default");
    expect(prompt).not.toContain("default to an audit/report ticket");
  });

  it("delivers outcome-focused authoring without rigid phases, duplicate state or post-close work", async () => {
    const intake: GuidedCreateTaskIntake = {
      idea: "Prepare a routine release, or a docs-only no-PR deliverable where appropriate.",
      category: "general",
      target: { mode: "existing", epicId: "E0007" },
    };
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), { workspace, intake }),
    ]) {
      expect(prompt).toContain("Checklist phase authoring");
      expect(prompt).toContain("Whole-packet reconciliation");
    }
  });

  it("builds equivalent sync and workspace-template prompt values for a quick template", async () => {
    const now = new Date("2026-06-15T12:20:00.000Z");
    const intake: GuidedCreateTaskIntake = {
      idea: "  Improve repeated guided task prompt construction without behavior changes.  ",
      category: "improve-code-abstraction-refactoring",
      target: { mode: "existing", epicId: "E0007" },
    };

    const syncPrompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      now,
      intake,
    });
    const workspacePrompt = await buildWorkspaceGuidedCreateTaskPrompt({ workspace, now, intake });

    const expectedBlocks = [
      "Started: 2026-06-15T12:20:00.000Z",
      "Task template: Improve code abstraction/refactoring",
      "Existing epic E0007-repohub-gui",
      "Workspace root: /workspace",
      "```text\nImprove repeated guided task prompt construction without behavior changes.\n```",
      "Category-specific analysis: Improve code abstraction/refactoring",
    ];
    for (const heading of [
      "## Operator override",
      "## Execution-first task formation",
      "## Ready to create (existing epic)",
      "## Writing the packet",
    ]) {
      expect(syncPrompt).toContain(heading);
    }

    for (const block of expectedBlocks) {
      expect(syncPrompt).toContain(block);
      expect(workspacePrompt).toContain(block);
    }
    expect(syncPrompt).not.toContain("undefined");
    expect(workspacePrompt).not.toContain("undefined");
  });

  it("builds guardrail prompt guidance that turns prose-only rules into failing checks", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      intake: {
        idea: "Make the metered-wrapper rule fail the build.",
        category: "improve-architectural-guardrails",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: Improve architectural guardrails");
    expect(prompt).toContain("Category-specific analysis: Improve architectural guardrails");
    expect(prompt).toContain("rules that exist only as prose");
    expect(prompt).toContain("Use the repository's existing mechanism first");
    expect(prompt).toContain("allowlist that can only shrink");
    expect(prompt).toContain("selecting this type grants no Start");
    expect(prompt).not.toContain("Friction lookback:");
  });

  it("builds dependency-audit prompt guidance without repository-specific paths", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      intake: {
        idea: "Audit the dependencies.",
        category: "dependency-audit",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: Dependency audit");
    expect(prompt).toContain("Category-specific analysis: Dependency audit");
    expect(prompt).toContain("Never install, regenerate a lock, upgrade");
    expect(prompt).toContain("Version lag alone is not a vulnerability");
    expect(prompt).toContain("exact source SHA");
    expect(prompt).toContain("declare no chain and no automatic start");
    expect(prompt).not.toContain("src-tauri");
    expect(prompt).not.toContain("T1437");
    expect(prompt).not.toContain("Friction lookback:");
  });

  it("offers the built-in types in order with capitalized labels", () => {
    expect(GUIDED_CREATE_TASK_CATEGORIES.map((spec) => [spec.id, spec.label])).toEqual([
      ["friction-scan", "Friction scan"],
      ["improve-code-abstraction-refactoring", "Improve code abstraction/refactoring"],
      ["improve-documentation", "Improve documentation"],
      ["improve-architectural-guardrails", "Improve architectural guardrails"],
      ["optimize-ci", "Optimize CI"],
      ["remove-dormant-code", "Remove dormant code"],
      ["dependency-audit", "Dependency audit"],
    ]);
    expect(guidedCreateTaskCategorySpec("increase-test-coverage" as never)).toBeNull();
  });

  it("builds refactoring prompt guidance with category-specific engineering skill prereads", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      intake: {
        idea: "Improve repeated guided task prompt construction without behavior changes.",
        category: "improve-code-abstraction-refactoring",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: Improve code abstraction/refactoring");
    expect(prompt).toContain("Inspect code hotspots, ownership boundaries, and architecture docs");
    expect(prompt).toContain("behavior-preserving");
    expect(prompt).toContain("specific abstraction boundary or repeated pattern");
    expectRefactoringEngineeringPrereads(prompt);
  });

  it("does not broaden non-refactoring existing-epic templates into refactoring engineering prereads", () => {
    const categories: GuidedCreateTaskIntake["category"][] = [
      "general",
      "friction-scan",
      "improve-documentation",
      "improve-architectural-guardrails",
      "dependency-audit",
    ];

    for (const category of categories) {
      const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
        workspace,
        intake: {
          idea: `Create a ${category} follow-up task.`,
          category,
          frictionLookbackSessions: category === "friction-scan" ? 10 : undefined,
          target: { mode: "existing", epicId: "E0007" },
        },
      });

      expectNoRefactoringEngineeringPrereads(prompt);
    }
  });

  it("builds documentation-improvement prompt guidance that shrinks and bounds documentation", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      intake: {
        idea: "Check whether recent Create task changes are reflected in docs.",
        category: "improve-documentation",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(
      validateGuidedCreateTaskIntake(
        {
          idea: "Find docs drift.",
          category: "improve-documentation",
          target: { mode: "existing", epicId: "E0007" },
        },
        workspace,
      ).errors,
    ).toEqual([]);
    expect(prompt).toContain("Task template: Improve documentation");
    expect(prompt).toContain("Category-specific analysis: Improve documentation");
    expect(prompt).toContain("less documentation, within size limits");
    expect(prompt).toContain("Measure before proposing");
    expect(prompt).toContain("change-history and delta paragraphs");
    expect(prompt).toContain("Compressing prose into shorthand is not a reduction");
    expect(prompt).toContain("can only shrink");
    expect(prompt).toContain("add no document that describes the change");
    expect(prompt).not.toContain("Friction lookback:");
  });

  it("builds a new-epic prompt as a blocked handoff unless canonical epic creation is available", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      intake: {
        idea: "Start a new automation initiative.",
        category: "improve-code-abstraction-refactoring",
        target: { mode: "new" },
      },
    });

    expect(prompt).toContain("Task template: Improve code abstraction/refactoring");
    expect(prompt).toContain("behavior-preserving");
    expectRefactoringEngineeringPrereads(prompt);
    expect(prompt).toContain("New epic intent");
    expect(prompt).toContain(
      "Proposed epic name: unavailable — to be clarified during this session",
    );
    expect(prompt).toContain("`epic` → Create a new epic");
    expect(prompt).toContain("`pivan-harness create-epic`");
  });

  it("replaces the mandatory full epic INDEX.md read with a bounded duplicate/overlap lookup", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledGuidedCreatePrompts(), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Add a small UX polish task.",
        category: "general",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).not.toContain("Read for task lookup");
    expect(prompt).not.toMatch(/read the selected epic[^.]*INDEX\.md;/i);
    expect(prompt).toContain("read its `epic.md` and `repos.json`");
    expect(prompt).toContain("read only matching candidate checklists");
    expect(prompt).toContain("do not load the whole `INDEX.md`");
  });
});
