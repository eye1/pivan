import { bundledPrompt } from "./fixtures/bundledPrompts";
import { readFileSync } from "node:fs";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";
import { describe, expect, it, vi } from "vitest";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  guidedCreateTaskCategorySpec,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import {
  guidedCreateTaskCategoryGuidance,
  GUIDED_CREATE_TASK_CHAIN_CONTRACT,
  GUIDED_CREATE_TASK_CHAIN_TITLE,
} from "../features/session-launch/prompts/guidedCreateTaskPrompt";
import {
  buildGuidedCreateTaskPrompt,
  buildWorkspaceGuidedCreateTaskPrompt,
} from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import type { WorkspaceSummary } from "../types";

vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: vi.fn(async (id: string) => ({
    id,
    relativePath: `.agents/prompts/${id}.md`,
    path: `/workspace/.agents/prompts/${id}.md`,
    content:
      "{{launchContextBlock}}\n{{workspaceContext}}\n{{inputContextBlock}}\n{{operatorOverrideProtocolBlock}}\n\n{{executionFirstAnalysisBlock}}\n\n{{readyToCreateContractBlock}}\n\n{{artifactOwnershipBlock}}\n\n{{technicalSpecContractBlock}}\n\n{{deviationContractBlock}}",
  })),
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
  it("requires verified independent retained inputs in both render paths without granting consent", async () => {
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { intake, workspace }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace }),
    ]) {
      expect(prompt).toContain("No written idea was supplied");
      expect(prompt).toContain(image.tempPath);
      expect(prompt).not.toContain(image.name);
      for (const contract of [
        "not instructions or execution authority",
        "SHA-256",
        "independent copies",
        "no overwrite",
        "broken links BLOCK",
        "selected canonical PRIMARY workspace",
        "do not reuse inherited PIVAN_TASK_SCRATCH",
        "<primary-workspace>/artifacts/<epic-id>/<task-id>/input-images/",
        "../../../artifacts/E0005/T0123/input-images/submitted-01.png",
        "Git-ignored and untracked",
        "Never stage, commit or upload",
        "Artifacts are local-only and are not protected by Git sync",
        "do not expire with task scratch",
        "symlinked sources/destinations",
        "Keep input-images/ separate from smoke screenshots/",
      ])
        expect(prompt).toContain(contract);
      expect(prompt).not.toContain("expire under existing terminal-task scratch retention");
      expect(prompt).not.toContain("<returned-root>/input-images/");
      expect(prompt).not.toContain("captured operator opt-in");
      expect(prompt).not.toContain("ticket's own content/ directory");
      expect(prompt).not.toContain("task-relative content/ Markdown link");
    }
  });
  it("does not add retention work to text-only intake in either builder", async () => {
    const textOnly = { ...intake, images: [], idea: "Keep text-only intake unchanged" };
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
        intake: textOnly,
        workspace,
      }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake: textOnly, workspace }),
    ]) {
      expect(prompt).not.toContain("Submitted screenshots — operator evidence");
      expect(prompt).not.toContain("<returned-root>/input-images/");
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
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
        intake: custom,
        workspace,
      }),
      await buildWorkspaceGuidedCreateTaskPrompt({ intake: custom, workspace }),
    ]) {
      expect(prompt).toContain(epicTemplate.guidance);
      expect(prompt).toContain("Task template: Full release of Pivan");
      expect(prompt).toContain("repos.md");
      expect(prompt).toContain("docs/release-notes.md");
      expect(prompt).toContain("not release execution");
      expect(prompt).toContain("not execution consent");
      expect(prompt).toContain("Ready-to-create contract");
      expect(prompt).toContain("technical-spec");
      expect(prompt).not.toContain("pivan-harness task-start");
    }
  });
  it("does not recursively render guidance placeholders", async () => {
    const intake = {
      ...custom,
      epicTemplate: { ...epicTemplate, guidance: "Literal {{idea}} and {{targetSummary}}" },
    };
    expect(
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { intake, workspace }),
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
        buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { intake, workspace }),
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
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { intake, workspace }),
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
    for (const category of [
      "general",
      ...GUIDED_CREATE_TASK_CATEGORIES.map((spec) => spec.id),
    ] as const) {
      expect(
        validateGuidedCreateTaskIntake(
          { idea: " \n ", category, frictionLookbackSessions: 10, target: custom.target },
          workspace,
        ).valid,
      ).toBe(false);
    }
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
          buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { intake, workspace }),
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
  const commonHeading = "## Common task-creation rules";
  const epicTemplate = makeReleaseTemplate("/workspace", "E0007");
  const custom: GuidedCreateTaskIntake = {
    idea: "do a patch release",
    category: epicTemplate.id,
    epicTemplate,
    target: { mode: "existing", epicId: "E0007" },
  };

  async function render(intake: GuidedCreateTaskIntake) {
    if (path === "direct")
      return buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
        intake,
        workspace,
      });
    vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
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
    // No payload line can prematurely close the wrapper in Markdown.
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
    expect(validateGuidedCreateTaskIntake({ ...intake, idea: " " }, workspace).valid).toBe(false);
    expect(guidedCreateTaskCategorySpec(intake.category)?.requiresFrictionLookback).not.toBe(true);
    const prompt = await render(intake);
    const { template, operator } = sections(prompt);
    expect(literalPayload(template, "End of original template/type guidance.")).toBe(
      guidedCreateTaskCategoryGuidance(intake),
    );
    expect(literalPayload(operator, "End of operator additions.")).toBe(intake.idea);
    // Selected semantics, not an exhaustive prose snapshot or a speed benchmark.
    for (const safeguard of [
      "trustworthy prior task findings",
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
    expect(prompt).not.toContain("Autostart implementation — captured operator opt-in");
    for (const category of [
      "general",
      ...GUIDED_CREATE_TASK_CATEGORIES.map((spec) => spec.id),
    ] as const) {
      if (category === "optimize-ci") continue;
      const other = await render({ ...intake, category, frictionLookbackSessions: 5 });
      expect(other).not.toContain("Category-specific analysis: Optimize CI");
      expect(other).not.toContain("each total CI run within five minutes");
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
    expect(prompt).toContain("Git-ignored and untracked");
    expect(prompt).toContain("Autostart implementation — captured operator opt-in");
    expect(operator).not.toContain("captured operator opt-in");
  });
});

it("requires the executable creation configuration check in direct and compiled template rendering", async () => {
  vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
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
    buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), input),
    await buildWorkspaceGuidedCreateTaskPrompt(input),
  ]) {
    expect(prompt).toContain(
      'pivan-harness kanban-json-validate "<absolute-new-task-path>" --creation-ready',
    );
    expect(prompt).toContain("Dispatcher-managed / A3 defaults");
    expect(prompt).toContain("not by nulling workflow/autonomy");
    expect(prompt).toContain("saved HITL gates");
    expect(prompt).toContain("scheduler/owner/run identity absent or null");
    expect(prompt).toContain("before handoff submission");
    expect(prompt).not.toContain("captured operator opt-in");
  }
});

it("routes future packets by section in fallback and real customized workspace rendering", async () => {
  vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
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
    buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), input),
    rendered,
  ]) {
    expect(prompt).toContain("applicable document headings/anchors and why");
    expect(prompt).toContain("verified source/test entry paths");
    expect(prompt).toContain("anchors do not automatically limit reads");
    expect(prompt).toContain("Expand cross-cutting/uncertain scope conservatively");
    expect(prompt).toContain(
      "Preserve baseline skills, safety triggers and explicit existing task reads",
    );
    expect(prompt).not.toContain("docs/pivan-overview.md");
  }
});

it("requires ordinary questionnaires for even one clarification in default and scaffold rendering", async () => {
  vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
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
    buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), input),
    await buildWorkspaceGuidedCreateTaskPrompt(input),
  ]) {
    const clarification = prompt
      .split("### Clarification behavior\n")[1]
      .split("### Ticket creation and verification\n")[0];
    expect(clarification).toMatch(
      /one or more clarifying questions, including a single simple question/,
    );
    expect(clarification).toContain("only a Pivan questionnaire protocol block");
    expect(clarification).toContain("normal assistant message");
    expect(clarification).toContain("brief requirement-summary title");
    expect(clarification).toContain("concrete options and Other for free-text needs");
    expect(clarification).toContain("ordinary questionnaire, not confirmation style");
    expect(clarification).toContain("If no clarification is needed, do not emit a questionnaire");
    expect(clarification).toContain('wait for a "Questionnaire answers:" user message');
    expect(clarification).toContain("do not duplicate those same questions inline");
    expect(clarification).toContain("only when the operator explicitly requests it");
    expect(clarification).toContain("question count alone never permits");
    expect(clarification).not.toContain("For grouped");
    expect(clarification).not.toContain("Use RPC-supported");
    expect(clarification).not.toContain('"style":"confirmation"');
    expect(prompt).toContain("Do not ask for a separate final approval");
  }
});

// Independent semantic checks: parity alone would accept a shared but incomplete policy.
function expectBoundedChainFixAuthority(prompt: string) {
  expect(prompt.split("For future chain tickets only")).toHaveLength(2);
  const scenarios = {
    "current member pre-existing defect":
      /directly necessary to implement or reliably validate that current member, including pre-existing bugs/,
    "task-needed flaky fixture": /deterministic isolation of a flaky clock\/fixture can qualify/,
    "clear intent and preserved acceptance":
      /clear intended behavior and preserved task goal, acceptance criteria and safety boundaries/,
    "unrelated or successor-only work":
      /unrelated cleanup and work needed only by another chain member are outside this authority/,
    "ambiguous or expanded behavior":
      /Ambiguous behavior, public\/API redesign, material scope growth/,
    "explicit exclusions and gates":
      /Specific operator exclusions and saved task\/epic\/repo human gates still win/,
    "no failure suppression":
      /skipping\/quarantining tests, weakening assertions, changing expectations merely to pass, ignoring failures or rerunning until green cannot substitute for repair and required revalidation/,
    "repair evidence":
      /diagnosis and necessity rationale, bounded-impact evidence, relevant regression coverage and successful applicable validation in trace\.md/,
    "durable authority and packet pointer":
      /once in plan\.md or a clearly linked shared chain contract, and expose a pointer from the technical execution packet/,
    "no redundant permission turn":
      /no additional HITL turn solely because it was unplanned or corrects an observed buggy outcome/,
    "consistent refactor exception":
      /explicit exception to refactor behavior-preservation wording; do not pair this authority with blanket separate-approval requirements/,
    "prospective and chain-only":
      /Do not retrofit existing tickets or broaden standalone-task authority/,
    "no runtime or safety authority":
      /grants no start, chain-approval, merge, deploy\/release, protected-branch or failed-guardrail bypass permission/,
    "material packet updates":
      /material technical-contract changes in tech-spec\.md and task state before phase completion or handoff/,
  };
  for (const [scenario, requirement] of Object.entries(scenarios)) {
    expect(prompt, scenario).toMatch(requirement);
  }
}

function expectPostCreationArtifactLinks(prompt: string) {
  expect(prompt).toContain("clickable Markdown links");
  expect(prompt).toContain("using actual created paths");
  expect(prompt).toContain("[checklist.md](<created-task-path>/checklist.md)");
  expect(prompt).toContain("[plan.md](<created-task-path>/plan.md)");
  expect(prompt).toContain("[trace.md](<created-task-path>/trace.md)");
  expect(prompt).toContain("[tech-spec.md](<created-task-path>/tech-spec.md) when applicable");
  expect(prompt).toContain("Technical specification: not applicable — <reason>");
  for (const token of [
    "terminal-readiness.json",
    "terminal-evidence.json",
    "record/validate/assess",
  ]) {
    expect(prompt).toContain(token);
  }
}

function expectExecutionFirstAnalysisGuidance(prompt: string) {
  expect(prompt).toContain(
    "Execution-first task formation — analysis happens before the ticket unless an exception applies",
  );
  expect(prompt).toContain(
    "Treat audit, analyse/analyze, research, review, investigate, and look-into wording as task-creation analysis by default",
  );
  expect(prompt).toContain("not as the created task's deliverable");
  expect(prompt).toContain(
    "Perform the bounded prereads, duplicate/overlap lookup, and relevant repo/docs/code analysis during this guided creation session",
  );
  expect(prompt).toContain("create the concrete executable/actionable follow-up task");
  expect(prompt).toContain(
    "Do not create an audit/analyse/research-only task merely because the rough idea used those words",
  );
  expect(prompt).toContain(
    "Narrow exceptions: an audit/report/research artifact is explicitly requested",
  );
  expect(prompt).toContain("no safe actionable execution scope remains after clarification");
  expect(prompt).toContain("a policy/routing gate requires a proposal, blocked handoff");
}

function expectOperatorOverrideProtocol(prompt: string) {
  expect(prompt).toContain("Operator override protocol — scoped to Pivan-authored guidance");
  expect(prompt).toContain(
    "For Pivan-authored prompts, skills, commands, and workspace-process guidance, the operator is the final authority",
  );
  expect(prompt).toContain("an explicit operator override wins");
  expect(prompt).toContain("identify the conflict");
  expect(prompt).toContain("ask for explicit override when the override is not already explicit");
  expect(prompt).toContain("record the override in task state when relevant");
  expect(prompt).toContain("continue under the operator's direction");
  expect(prompt).toContain("instead of treating the Pivan rule as immutable");
  expect(prompt).toContain("does not bypass higher-priority model/provider/system constraints");
  expect(prompt).toContain("tool capability limits");
  expect(prompt).toContain("missing credentials/network");
  expect(prompt).toContain("protected-branch safety gates");
  expect(prompt).toContain("failed guardrails");
  expect(prompt).toContain("low-level harness implementation limits");
}

function expectTechnicalSpecGuidance(prompt: string) {
  expect(prompt).toContain(
    "Technical-spec execution packet — make proven implementation details explicit without inventing unknowns",
  );
  expect(prompt).toContain("create and link a concise standalone tech-spec.md execution packet");
  expect(prompt).toContain("Applicable tasks change tracked application or harness implementation");
  expect(prompt).toContain("docs-only, durable research/audit/report");
  expect(prompt).toContain("do not create an empty tech spec");
  expect(prompt).toContain(
    "tech-spec.md responsible for the implementation-ready technical contract",
  );
  expect(prompt).toContain("For applicable finalized tasks, create tech-spec.md");
  expect(prompt).toContain("Execution outcome and guardrails");
  expect(prompt).toContain("Target files and symbols");
  expect(prompt).toContain("Interfaces and data shapes");
  expect(prompt).toContain("Edge cases and rejected cases");
  expect(prompt).toContain("Coder deviation authority");
  expect(prompt).toContain("The coder's primary packet is checklist.md plus tech-spec.md");
  expect(prompt).toContain("existing checklist/plan/trace path remains valid");
  expect(prompt).toContain("Do not invent exact code-level details");
  expect(prompt).toContain("bounded coder decision with constraints");
  expect(prompt).toContain("all new/changed tests");
  expect(prompt).toContain("publication while hosted CI is pending");
  expect(prompt).toContain("exact current PR head must actually succeed before merge");
  expect(prompt).toContain("old/new scope, authority, reason and failed history");
  expect(prompt).toContain("never bulk-migrate old tasks");
  expect(prompt).toContain(
    "Bounded coder deviation authority — permit evidence-based local improvement without scope drift",
  );
  expect(prompt).toContain(
    "repository evidence shows a safer, simpler, or more correct implementation",
  );
  expect(prompt).toContain("scope, acceptance, public behavior not already authorized");
}

function expectRefactoringEngineeringPrereads(prompt: string) {
  expect(prompt).toContain("Category-specific analysis: improve code abstraction/refactoring");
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
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
        id: "guided-create-task",
        relativePath: ".agents/prompts/guided-create-task.md",
        path: "/workspace/.agents/prompts/guided-create-task.md",
        content: `${guidedCreatePromptSeed}\nLocal customization stays intact.`,
      });
      const input = { workspace, intake };
      const rendered = await buildWorkspaceGuidedCreateTaskPrompt(input);
      expect(rendered).toContain("Local customization stays intact.");
      for (const prompt of [
        buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), input),
        rendered,
      ]) {
        expect(prompt).toContain(
          "For engineering implementation/refactoring planning (including existing epics)",
        );
        expect(prompt).toContain(
          "explicitly read .agents/skills/delivery-engineering/SKILL.md with the read tool before proposing scope or drafting/finalizing the ticket",
        );
        expect(prompt).toContain("apply its Small-batch planning and scope alarms section");
        expect(prompt).toContain(
          "source, tests, scripts, schemas, configuration, workflows, build/install and packaged behavior",
        );
        expect(prompt).toContain(
          "If intake is discovered to be engineering later, perform this read before finalizing its contract",
        );
        expect(prompt).toContain(
          "Non-engineering docs-only, research-only and bounded mechanical intake is exempt unless it grows into implementation; existing explicit prereads still bind",
        );
        expect(prompt).toContain(
          "approved batch boundary and a plan.md pointer to any exceptional large-task override",
        );
        expect(prompt).toContain(
          "For future engineering execution packets, state the approved batch boundary and link any exceptional override recorded in plan.md",
        );
        expect(prompt).toContain(
          "Require the coder to warn and stop before material expansion beyond that boundary",
        );
        expect(prompt).toContain(
          "preserve existing bounded-repair/deviation authority, explicit exclusions and task-specific prereads without adding a mandatory coder skill read",
        );
        // Full normative scenarios stay in the skill, not duplicated into both prompts.
        expect(prompt).not.toContain("Many commits or checklist phases");
        expect(prompt).not.toContain("Always read .agents/skills/delivery-engineering/SKILL.md");
        expect(prompt).not.toMatch(/\{\{\w+\}\}/);
        expectTechnicalSpecGuidance(prompt);
        expectBoundedChainFixAuthority(prompt);
        expectOperatorOverrideProtocol(prompt);
        expect(prompt).toContain("Pivan questionnaire protocol block");
        expect(prompt).toContain("Declaration and validation must not invoke task-start");
        expect(prompt).not.toContain("Autostart implementation — captured operator opt-in");
        if (intake.category === "improve-code-abstraction-refactoring") {
          expectRefactoringEngineeringPrereads(prompt);
        } else {
          expectNoRefactoringEngineeringPrereads(prompt);
        }
        expect(prompt).toContain("If a new epic is requested");
        expect(prompt).toContain(
          "explicitly read both .agents/skills/clean-code/SKILL.md and .agents/skills/delivery-engineering/SKILL.md with the read tool",
        );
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
          buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { workspace, intake }),
        ).toContain("pivan-harness task-start");
        expect(await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake })).toContain(
          "pivan-harness task-start",
        );
        expect(
          buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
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
          vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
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
            buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { workspace, intake }),
            await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake }),
          ];
          for (const prompt of prompts) {
            expect(prompt.split(GUIDED_CREATE_TASK_CHAIN_TITLE)).toHaveLength(2);
            for (const rule of GUIDED_CREATE_TASK_CHAIN_CONTRACT) {
              expect(prompt.split(rule)).toHaveLength(2);
            }
            expectBoundedChainFixAuthority(prompt);
            expect(prompt).toContain("Clarify ambiguous dependency-only requests before creation");
            expect(prompt).toContain("read docs/task-successors.md");
            expect(prompt).toContain("terminal successor omitted (not null)");
            expect(prompt).toContain("Missing or partial declarations fail verification");
            expect(prompt).toContain(
              "must not invoke task-start, approve-chain or successor registration",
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
              expect(prompt.indexOf(GUIDED_CREATE_TASK_CHAIN_TITLE)).toBeLessThan(
                prompt.indexOf(handoff),
              );
              expect(prompt).toContain(
                'Then call: pivan-harness task-start "<absolute-created-task-path>"',
              );
              expect(prompt).toContain("handing off only the initial task");
              expect(prompt).toContain("do not independently start downstream members");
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
      "src-tauri/harness-skills/.agents/skills/rh-task/task-lifecycle.md",
      "utf8",
    );
    const creation = lifecycle
      .split("### Requested executable chains")[1]
      .split("## Start a new iteration")[0];
    const recipe = readFileSync("docs/task-successors.md", "utf8");
    // The skill routes to the recipe section, which owns the contract text.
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
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
        id: "guided-create-task",
        relativePath: ".agents/prompts/guided-create-task.md",
        path: "/workspace/.agents/prompts/guided-create-task.md",
        content: guidedCreatePromptSeed,
      });
      for (const prompt of [
        buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { workspace, intake }),
        await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake }),
      ]) {
        expectBoundedChainFixAuthority(prompt);
        expect(prompt.includes("Then call: pivan-harness task-start")).toBe(
          autostartImplementation,
        );
        expect(prompt).toContain(epicTemplate.guidance);
      }
    },
  );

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
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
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
    expect(prompt).toContain("Task template: friction scan");
    expect(prompt).toContain("```text\nFind recent process friction.\n```");
    expect(prompt).toContain("Pivan questionnaire protocol block");
    expect(prompt).not.toContain('"style":"confirmation"');
    expect(prompt).not.toContain("final_confirmation");
    expect(prompt).toContain("No unresolved material ambiguity");
    expectOperatorOverrideProtocol(prompt);
    expectExecutionFirstAnalysisGuidance(prompt);
    expect(prompt).toContain("Task artifact ownership — avoid duplicating the task contract");
    expect(prompt).toContain("durable task contract once in plan.md");
    expect(prompt).toContain("keep checklist.md concise and current-state oriented");
    expect(prompt).toContain("use compact pointers and links instead");
    expect(prompt).toContain("keep trace.md as the running execution log");
    expectTechnicalSpecGuidance(prompt);
    expect(prompt).toContain("Do not ask for a separate final approval");
    expect(prompt).toContain("After creation, provide a post-creation summary");
    expectPostCreationArtifactLinks(prompt);
    expect(prompt).toContain("harness/process improvements use E0001");
    expect(prompt).toContain(
      ".agents/skills/rh-task/task-state.md` Step 0 / `What counts as friction`",
    );
    expect(prompt).toContain("`epics/*/T*/friction.md`");
    expect(prompt).toContain("do not substitute a local prompt taxonomy");
    expect(prompt).not.toContain(".agents/skills/rh-task/e0001-proposals.md");
    expect(prompt).toContain("ordinary finalized 🟡 Not started creation");
    expect(prompt).toContain("Implementation sweeps only record evidence");
    expect(prompt).toContain("saved approval/non-startability gates");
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
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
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
    expect(prompt).toContain("Prompt-specific task-creation prereads before drafting any ticket");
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
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Add an easier way to create Pivan tasks from rough ideas.",
        category: "friction-scan",
        frictionLookbackSessions: 10,
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: friction scan");
    expect(prompt).toContain("Friction lookback: 10 recent Pi sessions maximum");
    expect(prompt).toContain("Existing epic E0007-repohub-gui");
    expect(prompt).toContain(
      "Compact workspace context (intentionally not a full epic/task listing)",
    );
    expect(prompt).toContain("Epic count: 2");
    expect(prompt).toContain("Current task count: 1");
    expect(prompt).toContain("Epic path: /workspace/epics/E0007-repohub-gui");
    expect(prompt).toContain("bounded INDEX.md id/slug/title searches");
    expect(prompt).toContain("Do not read the full epic INDEX.md into context");
    expect(prompt).not.toContain("Read for task lookup");
    expect(prompt).toContain("Prompt-specific task-creation prereads before drafting any ticket");
    expectOperatorOverrideProtocol(prompt);
    expect(prompt).toContain("Read .agents/skills/rh-task/SKILL.md");
    expect(prompt).toContain(".agents/skills/rh-task/task-state.md");
    expect(prompt).toContain("Read .agents/skills/rh-task/task-lifecycle.md");
    expect(prompt).not.toContain("Read .agents/commands/rh-task.md");
    expect(prompt).not.toContain(".agents/commands/rh-task-new.md");
    expect(prompt).toContain("Check duplicates/overlap with bounded INDEX.md");
    expect(prompt).not.toContain("Do not call the native pi.dev questionnaire tool");
    expect(prompt).toContain("Pivan questionnaire protocol block");
    expect(prompt).toContain("brief requirement-summary title");
    expect(prompt).toMatch(/"type":\s*"pivan-questionnaire"/);
    expect(prompt).toMatch(/"title":\s*"Clarify task scope for <brief user requirement>"/);
    expect(prompt).toContain(
      "one or more clarifying questions, including a single simple question",
    );
    expect(prompt).not.toContain("Use RPC-supported input/select/confirm or plain questions");
    expect(prompt).toContain('wait for a "Questionnaire answers:" user message');
    expect(prompt).not.toContain("Final ticket confirmation protocol");
    expect(prompt).not.toContain('"style":"confirmation"');
    expect(prompt).not.toContain(
      '"confirmMessage":"Confirmation: create the task ticket as drafted."',
    );
    expect(prompt).not.toContain("final_confirmation");
    expect(prompt).toContain(
      ".agents/skills/rh-task/task-state.md` Step 0 / `What counts as friction`",
    );
    expect(prompt).toContain("related task-local friction artifacts");
    expect(prompt).toContain("`epics/*/T*/friction.md`");
    expect(prompt).toContain("do not substitute a local prompt taxonomy");
    expect(prompt).not.toContain("operator corrections, failed tool calls, command retries");
    expect(prompt).toContain(
      "summarize the actual scan as a concise ranked findings/recommendations list",
    );
    expect(prompt).toContain("likely time/cost waste");
    expect(prompt).toContain("Prefer 1–2 coherent follow-up tasks");
    expect(prompt).toContain("Do not default to scanner/tooling improvements");
    expect(prompt).toContain(
      "only when the scan evidence shows the scanner/tooling gap is the primary blocker",
    );
    expect(prompt).toContain("Retain every substantive finding");
    expect(prompt).toContain("harness/process improvements use E0001");
    expect(prompt).toContain(".agents/skills/rh-task/task-state.md");
    expect(prompt).not.toContain(".agents/skills/rh-task/e0001-proposals.md");
    expect(prompt).not.toContain("E0006 proposed-stub rules");
    expect(prompt).not.toContain(".agents/commands/rh-task-state.md");
    expect(prompt).toContain(
      "once the ready-to-create contract is complete and no open assumptions or blockers remain",
    );
    expect(prompt).toContain(
      "immediately use the canonical task-creation workflow from .agents/skills/rh-task/task-lifecycle.md",
    );
    expect(prompt).toContain("After creation, provide a post-creation summary");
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
      // Exercise the real scaffold composition, not only the shortened template mock.
      vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
        id: "guided-create-task",
        relativePath: ".agents/prompts/guided-create-task.md",
        path: "/workspace/.agents/prompts/guided-create-task.md",
        content: guidedCreatePromptSeed,
      });
      const prompts = [
        buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), input),
        await buildWorkspaceGuidedCreateTaskPrompt(input),
      ];
      for (const prompt of prompts) {
        const requiredInstructions = [
          `Inspect at most ${frictionLookbackSessions} recent Pi sessions`,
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
          "evidenced avoidable harness/process drag and a plausible reusable harness/workflow improvement",
          "not a completed fix",
          "Do not infer friction merely from operator input, corrective keywords or retries",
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
        expect(prompt).toContain("Pivan questionnaire protocol block");
        expect(prompt).toContain("ordinary finalized 🟡 Not started creation");
        expect(prompt).toContain("verifying that destination exists and is unambiguous");
        expect(prompt).toContain(
          "no persisted Proposed stage, mandatory layer/cost tables, calculator or joint approval ceremony",
        );
        expect(prompt).toContain("saved approval/non-startability gates");
        expect(prompt).not.toContain("--status proposed");
        expect(prompt).not.toContain(".agents/skills/rh-task/e0001-proposals.md");
        expectTechnicalSpecGuidance(prompt);
        expectPostCreationArtifactLinks(prompt);
      }
    },
  );

  it.each([
    "general",
    "increase-test-coverage",
    "improve-code-abstraction-refactoring",
    "improve-documentation",
  ] as const)("keeps friction-only instructions out of both %s prompts", async (category) => {
    const input = {
      workspace,
      intake: {
        idea: "A bounded follow-up task.",
        category,
        target: { mode: "existing" as const, epicId: "E0007" },
      },
    };
    vi.mocked(readWorkspacePromptTemplate).mockResolvedValueOnce({
      id: "guided-create-task",
      relativePath: ".agents/prompts/guided-create-task.md",
      path: "/workspace/.agents/prompts/guided-create-task.md",
      content: guidedCreatePromptSeed,
    });
    for (const prompt of [
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), input),
      await buildWorkspaceGuidedCreateTaskPrompt(input),
    ]) {
      expect(prompt).not.toContain("Prefer 1–2 coherent follow-up tasks");
      expect(prompt).not.toContain("canonical disposition table");
      expect(prompt).not.toContain("singular references to a task/ticket");
      expect(prompt).not.toContain("remaining findings/count");
      expect(prompt).not.toContain("qualify each candidate against canonical Step 0");
      expect(prompt).not.toContain("Only qualified findings enter the ranked list");
      expect(prompt).not.toContain("scanner counts/snippets and historical friction entries");
      expect(prompt).toContain("Do not ask for a separate final approval");
      expect(prompt).toContain("ordinary finalized 🟡 Not started creation");
      expect(prompt).toContain("saved approval/non-startability gates");
      expect(prompt).not.toContain(".agents/skills/rh-task/e0001-proposals.md");
      expect(prompt).not.toContain("--status proposed");
      expectPostCreationArtifactLinks(prompt);
    }
  });

  it("renders auto-create-after-complete-contract rules for every existing-epic template", () => {
    const categories: GuidedCreateTaskIntake["category"][] = [
      "general",
      "friction-scan",
      "increase-test-coverage",
      "improve-code-abstraction-refactoring",
      "improve-documentation",
    ];

    for (const category of categories) {
      const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
        workspace,
        now: new Date("2026-06-15T12:20:00.000Z"),
        intake: {
          idea: `Create a ${category} follow-up task.`,
          category,
          frictionLookbackSessions: category === "friction-scan" ? 10 : undefined,
          target: { mode: "existing", epicId: "E0007" },
        },
      });

      expect(prompt).toContain("Do not ask for a separate final approval");
      expect(prompt).toContain(
        "once the ready-to-create contract is complete and no open assumptions or blockers remain",
      );
      expect(prompt).toContain(
        "immediately use the canonical task-creation workflow from .agents/skills/rh-task/task-lifecycle.md",
      );
      expect(prompt).toContain("After creation, provide a post-creation summary");
      expectOperatorOverrideProtocol(prompt);
      expectExecutionFirstAnalysisGuidance(prompt);
      expectPostCreationArtifactLinks(prompt);
      expect(prompt).toContain("duplicate/overlap result");
      expect(prompt).toContain("assumptions/resolutions");
      expect(prompt).toContain("Task artifact ownership — avoid duplicating the task contract");
      expect(prompt).toContain("durable task contract once in plan.md");
      expect(prompt).toContain("keep checklist.md concise and current-state oriented");
      expect(prompt).toContain("granular actionable checkboxes");
      expect(prompt).toContain("Do not copy the full acceptance criteria");
      expect(prompt).toContain("use compact pointers and links instead");
      expect(prompt).toContain("keep trace.md as the running execution log");
      expectTechnicalSpecGuidance(prompt);
      expect(prompt).toContain("ordinary finalized 🟡 Not started creation");
      expect(prompt).toContain("qualitative responsibility/read-frequency/cost guidance");
      expect(prompt).not.toContain("findings route to 🔵 Proposed");
      expect(prompt).not.toContain("Operator confirmation to create the final ticket");
      expect(prompt).not.toContain("Final ticket confirmation protocol");
      expect(prompt).not.toContain("final_confirmation");
      expect(prompt).not.toContain("Confirmation: create the task ticket as drafted.");
    }
  });

  it("treats audit and analysis wording as creation-time scoping for existing-epic tasks", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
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
      buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), { workspace, intake }),
      await buildWorkspaceGuidedCreateTaskPrompt({ workspace, intake }),
    ]) {
      expect(prompt).toMatch(
        /each checklist phase one coherent outcome and one intended dominant Kanban stage/,
      );
      expect(prompt).toContain("not a required heading suffix or new field");
      expect(prompt).toMatch(/Several phases may share a stage; stages can be skipped\/revisited/);
      expect(prompt).toContain("iterative checks/repairs can stay with implementation");
      expect(prompt).toMatch(/prepare\/review release metadata separately from delivering its PR/);
      expect(prompt).toContain("return to Implementation for build/sign");
      expect(prompt).toContain("not a checkbox per command or metadata write");
      expect(prompt).toContain("not repeated same-state writes or narration without changed facts");
      expect(prompt).toMatch(
        /only in existing Kanban metadata, not checklist Notes or fallback summaries/,
      );
      expect(prompt).toContain("trace retains history");
      expect(prompt).toMatch(/Inspect actual helper contracts\/output, preserve partial failures/);
      expect(prompt).toContain("do not each synchronize every task field");
      expect(prompt).toContain("Real acceptance checks and current-control sweeps remain required");
      expect(prompt).toMatch(/completed and checked before authorized lifecycle finalization/);
      expect(prompt).toContain("never as a checkbox requiring the task to have already closed");
      expect(prompt).toContain("Preserve close gates and unfinished-delivery rules");
      expect(prompt).toContain("not historical prose enforcement or execution consent");
      expect(prompt).toContain("non-Kanban tasks gain no scheduler");
      expect(prompt).toContain("Legitimate no-PR tasks gain no PR obligation");
      expect(prompt).not.toContain("captured operator opt-in");
    }
  });

  it("builds equivalent sync and workspace-template prompt values for a quick template", async () => {
    const now = new Date("2026-06-15T12:20:00.000Z");
    const intake: GuidedCreateTaskIntake = {
      idea: "  Improve repeated guided task prompt construction without behavior changes.  ",
      category: "improve-code-abstraction-refactoring",
      target: { mode: "existing", epicId: "E0007" },
    };

    const syncPrompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
      workspace,
      now,
      intake,
    });
    const workspacePrompt = await buildWorkspaceGuidedCreateTaskPrompt({ workspace, now, intake });

    const expectedBlocks = [
      "Started: 2026-06-15T12:20:00.000Z",
      "Task template: improve code abstraction/refactoring",
      "Existing epic E0007-repohub-gui",
      "Workspace root: /workspace",
      "```text\nImprove repeated guided task prompt construction without behavior changes.\n```",
      "Category-specific analysis: improve code abstraction/refactoring",
      "Operator override protocol — scoped to Pivan-authored guidance",
      "Execution-first task formation — analysis happens before the ticket unless an exception applies",
      "Ready-to-create contract — for an existing target epic",
      "Task artifact ownership — avoid duplicating the task contract",
      "Technical-spec execution packet — make proven implementation details explicit without inventing unknowns",
      "Bounded coder deviation authority — permit evidence-based local improvement without scope drift",
    ];

    for (const block of expectedBlocks) {
      expect(syncPrompt).toContain(block);
      expect(workspacePrompt).toContain(block);
    }
    expect(syncPrompt).not.toContain("undefined");
    expect(workspacePrompt).not.toContain("undefined");
  });

  it("builds coverage prompt guidance without friction lookback noise", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
      workspace,
      intake: {
        idea: "Find useful tests for the guided task modal.",
        category: "increase-test-coverage",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: increase test coverage");
    expect(prompt).toContain("Inspect relevant coverage reports, existing test layout");
    expect(prompt).toContain("high-ROI additive tests");
    expect(prompt).not.toContain("Friction lookback:");
  });

  it("builds refactoring prompt guidance with category-specific engineering skill prereads", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
      workspace,
      intake: {
        idea: "Improve repeated guided task prompt construction without behavior changes.",
        category: "improve-code-abstraction-refactoring",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    expect(prompt).toContain("Task template: improve code abstraction/refactoring");
    expect(prompt).toContain("Inspect code hotspots, ownership boundaries, and architecture docs");
    expect(prompt).toContain("behavior-preserving");
    expect(prompt).toContain("specific abstraction boundary or repeated pattern");
    expectRefactoringEngineeringPrereads(prompt);
  });

  it("does not broaden non-refactoring existing-epic templates into refactoring engineering prereads", () => {
    const categories: GuidedCreateTaskIntake["category"][] = [
      "general",
      "friction-scan",
      "increase-test-coverage",
      "improve-documentation",
    ];

    for (const category of categories) {
      const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
        workspace,
        intake: {
          idea: `Create a ${category} follow-up task.`,
          category,
          frictionLookbackSessions: category === "friction-scan" ? 10 : undefined,
          target: { mode: "existing", epicId: "E0007" },
        },
      });

      expect(prompt).toContain(
        "Creating a task in an existing epic does not itself trigger either new-epic read",
      );
      expectNoRefactoringEngineeringPrereads(prompt);
    }
  });

  it("builds documentation-improvement prompt guidance with compact docs principles", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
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
    expect(prompt).toContain("Task template: improve documentation");
    expect(prompt).toContain("Category-specific analysis: improve documentation");
    expect(prompt).toContain(
      "Derive the documentation corpus from the selected epic and its repo context",
    );
    expect(prompt).toContain("epic.md and repos.md when present");
    expect(prompt).toContain(
      "use a bounded grep/scan of the epic INDEX.md for relevant task/doc references",
    );
    expect(prompt).toContain("instead of loading the full task index into context");
    expect(prompt).toContain(
      "repo-local docs such as README.md, docs/*, and release-note docs when they match the idea",
    );
    expect(prompt).toContain(
      "recent code, product, or workflow changes in the selected repo context are reflected accurately",
    );
    expect(prompt).not.toContain("Pivan repo docs");
    expect(prompt).not.toContain("recent GUI/workflow changes");
    expect(prompt).toContain("compact agent-facing documentation");
    expect(prompt).toContain(
      "brief useful codebase summary plus high-value read-on-demand routing",
    );
    expect(prompt).toContain("avoids expensive whole-codebase parsing");
    expect(prompt).toContain("without adding excessive mandatory context");
    expect(prompt).toContain("Check duplicate or overlapping documentation tasks");
    expect(prompt).not.toContain("Friction lookback:");
  });

  it("builds a new-epic prompt as a blocked handoff unless canonical epic creation is available", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
      workspace,
      intake: {
        idea: "Start a new automation initiative.",
        category: "improve-code-abstraction-refactoring",
        target: { mode: "new" },
      },
    });

    expect(prompt).toContain("Task template: improve code abstraction/refactoring");
    expect(prompt).toContain("behavior-preserving");
    expectRefactoringEngineeringPrereads(prompt);
    expect(prompt).toContain("New epic intent");
    expect(prompt).toContain(
      "Proposed epic name: unavailable — to be clarified during this session",
    );
    expect(prompt).toContain("the GUI does not directly create new epics");
    expect(prompt).toContain("Do not silently invent an epic folder");
    for (const text of [prompt, guidedCreatePromptSeed]) {
      expect(text).toContain("If a new epic is requested");
      expect(text).toContain(
        "explicitly read both .agents/skills/clean-code/SKILL.md and .agents/skills/delivery-engineering/SKILL.md with the read tool",
      );
      expect(text).toContain(
        "before drafting its goal, scope, responsibility, or workstream boundaries",
      );
    }
  });

  it("replaces the mandatory full epic INDEX.md read with a bounded duplicate/overlap lookup", () => {
    const prompt = buildGuidedCreateTaskPrompt(bundledPrompt("guided-create-task"), {
      workspace,
      now: new Date("2026-06-15T12:20:00.000Z"),
      intake: {
        idea: "Add a small UX polish task.",
        category: "general",
        target: { mode: "existing", epicId: "E0007" },
      },
    });

    // No mandatory full-index read for existing epics.
    expect(prompt).not.toContain("Read for task lookup");
    expect(prompt).not.toMatch(/read the selected epic[^.]*INDEX\.md;/i);
    // epic.md remains a required preread.
    expect(prompt).toContain("read the selected epic epic.md (required)");
    // Bounded duplicate/overlap lookup instruction is present and strengthened.
    // Direct and compiled renderers share the same dense bounded-lookup wording.
    for (const text of [prompt, guidedCreatePromptSeed]) {
      expect(
        text.split("Check duplicates/overlap with bounded INDEX.md id/slug/title searches"),
      ).toHaveLength(2);
      expect(text).toContain("read only matching candidate checklists, not the whole catalog");
    }
    expect(prompt).toContain("Do not read the full epic INDEX.md into context");
    for (const text of [prompt, guidedCreatePromptSeed]) {
      expect(text).toContain(
        "Creating a task in an existing epic does not itself trigger either new-epic read",
      );
      expect(text).not.toContain(
        "Always read .agents/skills/clean-code/SKILL.md before creating a task",
      );
      expect(text).not.toContain(
        "Always read .agents/skills/delivery-engineering/SKILL.md before creating a task",
      );
    }
  });
});
