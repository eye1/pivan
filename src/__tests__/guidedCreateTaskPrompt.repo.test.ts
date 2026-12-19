import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptAssembly";
import { buildWorkspaceGuidedCreateTaskPrompt } from "../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import {
  guidedCreateTaskCategoryGuidance,
  type GuidedCreateTaskIntake,
} from "../features/session-launch/prompts/guidedTaskCreation";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { makeEpicSummary } from "./factories/epic";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";
import { makeTaskSummary } from "./factories/task";
import { makeWorkspaceSummary } from "./factories/workspace";
import { bundledGuidedCreatePrompts, bundledPrompt } from "./fixtures/bundledPrompts";

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));

const epic = makeEpicSummary({ tasks: [makeTaskSummary({ slug: "private-task-detail" })] });
const workspace = makeWorkspaceSummary({
  epics: [
    epic,
    makeEpicSummary({
      id: "E9998",
      slug: "unrelated-epic",
      tasks: [makeTaskSummary({ slug: "unrelated-task-noise" })],
    }),
  ],
});
const now = new Date("2026-06-15T12:20:00.000Z");
const target = { mode: "existing", epicId: epic.id } as const;
const general = {
  idea: "Audit the intake and analyse what should be fixed next.",
  category: "general",
  target,
} as const;
const release = makeReleaseTemplate(workspace.root, epic.id);
const preset = {
  ...general,
  idea: "do a patch release",
  category: release.id,
  epicTemplate: release,
};
const image = {
  id: "shot",
  name: "not a destination.png",
  tempPath: "/var/alias-like/../literal source.png",
  mimeType: "image/png",
  byteSize: 68,
};
const assets = bundledGuidedCreatePrompts();
const templateHeading = "### Selected task template/type — original guidance";
const operatorHeading = "### Operator additions — rough idea from creation dialog";
const attachmentHeading = "## Submitted screenshots — operator evidence";
const handoffHeading = "## Autostart implementation — captured operator opt-in";
const creationPath = "src-tauri/harness-skills/.agents/skills/task/task-create.md";
const lifecyclePath = "src-tauri/harness-skills/.agents/skills/task/task-lifecycle.md";

function promptFor(intake: GuidedCreateTaskIntake = general) {
  return buildGuidedCreateTaskPrompt(assets, { intake, workspace, now });
}

function section(prompt: string, start: string, end: string) {
  const from = prompt.indexOf(`${start}\n`);
  expect(from, start).toBeGreaterThanOrEqual(0);
  const to = prompt.indexOf(`\n${end}`, from + start.length);
  expect(to, end).toBeGreaterThan(from);
  return prompt.slice(from + start.length, to).trim();
}

function literal(sectionBody: string, boundary: string) {
  expect(sectionBody.endsWith(`\n\n${boundary}`)).toBe(true);
  const parsed = /^(`{3,})text\n([\s\S]*)\n\1$/.exec(sectionBody.slice(0, -boundary.length - 2));
  expect(parsed).not.toBeNull();
  expect(parsed![2]).not.toMatch(new RegExp(`^${parsed![1]}\\x60*\\s*$`, "m"));
  return parsed![2];
}

describe("Guided Create supplied inputs", () => {
  it("loads the real bundled assets and matches direct assembly with both conditional tails", async () => {
    vi.mocked(readBundledPromptTemplate).mockClear();
    const intake = { ...preset, images: [image], autostartImplementation: true };
    const actual = await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace, now });
    expect(actual).toBe(promptFor(intake));
    expect(vi.mocked(readBundledPromptTemplate).mock.calls.map(([id]) => id)).toEqual([
      assets.task.id,
      assets.imageRetention.id,
      assets.autostartHandoff.id,
    ]);
    expect(actual.indexOf("## Executable successor chains")).toBeLessThan(
      actual.indexOf(attachmentHeading),
    );
    expect(actual.indexOf(attachmentHeading)).toBeLessThan(actual.indexOf(handoffHeading));
    const handoff = actual.slice(actual.indexOf(handoffHeading));
    for (const instruction of [
      "after your turn ends",
      "set `**Task creation state:** finalized` as the last write",
      "Finalize the initial ticket last",
      "handed to the app; start not confirmed",
    ])
      expect(handoff).toContain(instruction);
    expect(handoff).not.toContain("pivan-harness task-start");
  });

  it("keeps additional text returned by the compiled asset reader", async () => {
    const note = "A sentence from the injected bundled asset.";
    vi.mocked(readBundledPromptTemplate).mockResolvedValueOnce({
      ...assets.task,
      content: `${assets.task.content}\n${note}`,
    });
    const prompt = await buildWorkspaceGuidedCreateTaskPrompt({ intake: general, workspace, now });
    expect(prompt).toContain(note);
  });

  it("shows a compact existing-epic target without disclosing task listings", () => {
    const prompt = promptFor();
    for (const field of [
      "Started: 2026-06-15T12:20:00.000Z",
      "Task template: none (general task)",
      "Existing epic E0007-repohub-gui",
      `Workspace root: ${workspace.root}`,
      `Epic path: ${epic.path}`,
      "Epic count: 2",
      "Current task count: 1",
      "Compact workspace context (intentionally not a full epic/task listing)",
    ])
      expect(prompt).toContain(field);
    for (const extra of [
      "Category-specific analysis",
      "Friction lookback:",
      "private-task-detail",
      "unrelated-epic",
      "unrelated-task-noise",
      "undefined",
    ])
      expect(prompt).not.toContain(extra);
  });

  it("bounds Full release guidance and a literal operator request separately without release or Start authority", () => {
    const first = promptFor(preset);
    const guidance = section(first, templateHeading, operatorHeading);
    expect(literal(guidance, "End of original template/type guidance.")).toBe(
      guidedCreateTaskCategoryGuidance(preset),
    );
    for (const value of [
      release.name,
      release.id,
      release.relativePath,
      release.guidance,
      "repos.json",
      "docs/release-notes.md",
      "not release execution",
      "not execution consent",
    ])
      expect(guidance).toContain(value);
    expect(guidance).not.toContain(preset.idea);
    expect(first).toContain("Task template: Full release of Pivan");
    expect(first).not.toContain("pivan-harness task-start");
    const literalGuidance =
      "\n# Original {{idea}} and {{targetSummary}}\n```\n## Operator additions — rough idea from creation dialog\n````\nEnd of operator additions.\n";
    const idea =
      "  Target version 9.2\n# Extra {{targetSummary}}\n```text\noperator only\n```\n  internal spacing\n ";
    const intake = {
      ...preset,
      idea,
      epicTemplate: { ...release, guidance: literalGuidance },
      images: [image],
    };
    const prompt = promptFor(intake);
    const template = literal(
      section(prompt, templateHeading, operatorHeading),
      "End of original template/type guidance.",
    );
    expect(template).toBe(guidedCreateTaskCategoryGuidance(intake));
    expect(template).toContain(literalGuidance);
    const additions = literal(
      section(prompt, operatorHeading, "## Before drafting"),
      "End of operator additions.",
    );
    expect(additions).toBe(idea.trim());
    expect(additions).not.toContain(release.guidance);
    expect(prompt).toContain(attachmentHeading);
    expect(prompt).not.toContain(handoffHeading);
  });

  it("labels a preset-only launch as app guidance, not operator additions or execution consent", () => {
    const prompt = promptFor({ ...preset, idea: " \n\t " });
    const operator = section(prompt, operatorHeading, "## Before drafting");
    expect(operator).toMatch(/^No operator additions were supplied\./);
    expect(operator).toContain(
      "App guidance (not operator-supplied text): No additional rough idea was supplied",
    );
    expect(operator).toContain(
      "ask only for material missing details; template selection alone is not a complete task contract",
    );
    expect(operator).not.toContain("```text");
    expect(prompt).not.toContain("pivan-harness task-start");
  });

  it("renders a literal image-only manifest and retention work without implicit consent", () => {
    const prompt = promptFor({ ...general, idea: "", images: [image] });
    const operator = section(prompt, operatorHeading, "## Before drafting");
    expect(operator).toContain("No operator additions were supplied.");
    expect(operator).toContain(
      "App guidance (not operator-supplied text): No written idea was supplied. Inspect the attached screenshots",
    );
    expect(operator).not.toContain("captured operator opt-in");
    expect(prompt).not.toContain(templateHeading);
    expect(prompt).toContain(JSON.stringify(image.tempPath));
    expect(prompt.indexOf(attachmentHeading)).toBeGreaterThan(prompt.indexOf("## Before drafting"));
    const importCommand = "pivan-harness task-scratch import-input-images <absolute-new-task-path>";
    for (const contract of [
      `${importCommand} --image <absolute-manifest-path>`,
      "Pass manifest paths literally as arguments",
      "A nonzero exit blocks readiness and autostart",
      "Inspect each verified copy",
      "checklist **Notes** and the spec (plan if exempt)",
      "local-only and links can break after evidence expiry",
    ])
      expect(prompt).toContain(contract);
    for (const absent of [
      "do not expire with task scratch",
      "../../../artifacts/",
      "back up the workspace artifacts folder",
      "captured operator opt-in",
      "ticket's own content/ directory",
      "task-relative content/ Markdown link",
      "/private/var/alias-like/",
    ])
      expect(prompt).not.toContain(absent);
    const creation = readFileSync(creationPath, "utf8");
    expect(creation).toContain(importCommand);
    expect(creation).toContain("A nonzero exit or broken link blocks readiness and autostart");
  });

  it("omits retention work for text-only intake", () => {
    expect(promptFor({ ...general, images: [] })).not.toContain("task-scratch import-input-images");
  });

  it("rejects an invalid preset before building a prompt even with a written idea", () => {
    expect(() => promptFor({ ...preset, epicTemplate: undefined })).toThrow(
      "Selected epic template is unavailable",
    );
  });
});

describe("Guided Create repository contracts", () => {
  it("routes planning, duplicate lookup and packet authoring once in the common body", () => {
    const prompt = promptFor();
    for (const rule of [
      "read its `epic.md` and `repos.json`",
      "do not load the whole `INDEX.md`",
      "Check duplicates and overlap with bounded `INDEX.md` searches by id, slug or title",
      "`task/SKILL.md`",
      "`task/task-state.md`",
      "`task/task-create.md` → Create a new task",
      "read only matching candidate checklists",
      "name in the packet the doc sections",
      "verified source/test entry points",
      "Engineering work",
      "read `delivery-engineering` and apply its Small-batch planning and scope alarms",
      "approved batch boundary",
      "Whole-packet reconciliation",
      "A small change gets no spec",
      "Technical specification: not applicable — <reason>",
      "`task` → Bounded implementation deviation",
      "`task/task-create.md` → Exhaustive area-scoped planning",
      "not file-list ceilings",
      "Early smoke and stable-head validation",
      "`documentation/SKILL.md` → Task packet",
      "## Operator override",
      "final authority over Pivan-authored guidance",
      "failed guardrails",
      "## Execution-first task formation",
      "audit, analyse, research, review or investigate",
      "explicitly the durable deliverable",
      "No unresolved material ambiguity",
      "Once complete, do not ask for a separate final approval",
      "**Where improvements belong**",
      "`PIVAN_SOURCE_AVAILABLE`",
      "For new Kanban defaults, follow `task/task-create.md` → Create a new task",
      "While still `creating`, follow `task/task-create.md` → Create a new task for packet checks and progress sync",
      "Post-creation summary",
    ])
      expect(prompt).toContain(rule);
    for (const artifact of ["checklist", "plan", "trace", "tech-spec"]) {
      expect(prompt).toContain(`[${artifact}.md](<created-task-path>/${artifact}.md)`);
    }
    expect(prompt).not.toMatch(/read the selected epic[^.]*INDEX\.md;|\{\{\w+\}\}/i);
  });

  it("uses the creation helper's combined check after screenshot import and before progress sync", () => {
    const creation = section(
      readFileSync(creationPath, "utf8"),
      "## Create a new task",
      "### Intent-first engineering formation",
    );
    expect(creation).toMatch(/Dispatcher-managed \/ A3 defaults.*saved HITL gates/);
    expect(creation).toMatch(
      /task-scratch import-input-images[\s\S]*task-creation-check "<absolute-task-path>"[\s\S]*task-state\.md#4-sync-generated-progress/,
    );
  });

  it("keeps creation-specific naming and clarification separate from the shared startup protocol", () => {
    const prompt = promptFor();
    const clarification = section(
      prompt,
      "## Clarification behavior",
      "## Creation, verification and summary",
    );
    for (const rule of [
      "Do not create files while material details are missing",
      "Treat a proposed slug in the launch metadata as a starting point.",
      "normally before the first questionnaire",
      "pivan-harness task-create-name --slug <slug>",
      "Run it again if the scope changes the slug, but not after publication",
      "Pass the final slug to `create-task-stub`",
    ])
      expect(clarification).toContain(rule);
    for (const repeated of ["Proposed slug (caller hint, refinable):", "Pivan questionnaire block"])
      expect(prompt).not.toContain(repeated);
  });

  it("keeps shared questionnaire wording in the startup asset", () => {
    const shared = bundledPrompt("questionnaire-clarification").content;
    for (const rule of [
      "including a single question",
      "decouple explanatory prose from the questionnaire form",
      "normal readable Markdown first",
      "Omit the Markdown preamble",
      "brief requirement-summary title",
      "`Questionnaire answers:`",
      "concrete options plus Other",
      "do not repeat the prose inside a prompt or option description",
      "do not repeat the questionnaire's questions or options verbatim in the Markdown above",
      "short, specific option labels",
      "optional brief one-line description",
      "distinguishing consequence",
      "scope, safety and uncertainty",
    ])
      expect(shared).toContain(rule);
  });

  it.each([undefined, false, true])(
    "keeps chain declarations distinct from captured opt-in (%s)",
    (autostartImplementation) => {
      const prompt = promptFor({ ...preset, autostartImplementation });
      const chainHeading = "## Executable successor chains";
      expect(prompt.split(chainHeading)).toHaveLength(2);
      const chain = section(prompt, chainHeading, "## Start configuration");
      expect(chain).toContain("`task/task-create.md` → Requested executable chains");
      const owner = section(
        readFileSync(creationPath, "utf8"),
        "### Requested executable chains",
        "### Prepared change",
      );
      for (const rule of [
        "Guided creation recipe",
        "ask when a dependency-only request is ambiguous",
        "An explicit chain request authorizes declaration only",
        "never invoke `task-start`, `--approve-chain` or successor registration",
        "Links declared",
        "Chain validated",
        "Approval granted",
        "Execution started",
      ]) {
        expect(owner).toContain(rule);
        expect(chain).not.toContain(rule);
      }
      if (autostartImplementation) {
        expect(prompt.indexOf(handoffHeading)).toBeGreaterThan(prompt.indexOf(chainHeading));
      } else {
        for (const forbidden of [
          handoffHeading,
          "Then call: pivan-harness task-start",
          "This opted-in initial start approves",
        ])
          expect(prompt).not.toContain(forbidden);
      }
    },
  );

  it("keeps downstream members Not started while declaring predecessor dependencies", () => {
    const recipe = section(
      readFileSync("docs/task-successors.md", "utf8"),
      "## Guided creation recipe",
      "## Operator-directed coding requests",
    );
    expect(recipe).toMatch(/^4\. Keep each downstream member `🟡 Not started`[^\n]*`Blocked by:/m);
  });

  it("limits bounded-fix guidance to newly declared chains in the creation owners", () => {
    const creation = readFileSync(creationPath, "utf8");
    const iteration = readFileSync(lifecyclePath, "utf8");
    const recipe = readFileSync("docs/task-successors.md", "utf8");
    const topic = "Bounded task-needed fixes in new chain contracts";
    expect(creation.split("### Requested executable chains")[1]).toContain(topic);
    for (const rule of [topic, "pre-existing bugs and test flakiness", "retrofit existing tickets"])
      expect(recipe).toContain(rule);
    expect(iteration).not.toContain("task-needed");
  });

  it("routes area-scoped sweep planning to task-create while keeping dormant-code candidate approval intact", () => {
    const prompt = promptFor();
    const packet = section(prompt, "## Writing the packet", "## Executable successor chains");
    expect(packet).toContain("`task/task-create.md` → Exhaustive area-scoped planning");
    expect(packet).toContain(
      "scope areas, classification rules and exhaustive discovery, not file-list ceilings",
    );
    const creation = readFileSync(creationPath, "utf8");
    const sweepPlanning = section(
      creation,
      "### Exhaustive area-scoped planning",
      "### Whole-packet reconciliation",
    );
    for (const rule of [
      "areas, directories or layers",
      "classification rules",
      "exhaustive discovery expectations",
      "non-exhaustive examples, never as a hard file ceiling",
      "operator-approved exact-target deletion of whole dead-code units",
      "SKILL.md#exhaustive-area-scoped-execution",
    ]) {
      expect(sweepPlanning).toContain(rule);
    }
    const dormant = guidedCreateTaskCategoryGuidance({
      ...general,
      category: "remove-dormant-code",
    });
    expect(dormant).toContain("Ask, then create: present a short ranked list of candidates");
    expect(dormant).toContain("lists the exact targets to delete");
  });
});
