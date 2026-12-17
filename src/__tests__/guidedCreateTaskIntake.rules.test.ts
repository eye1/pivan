import { describe, expect, it } from "vitest";
import {
  roughIdeaOptional,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskInput,
  type GuidedCreateTaskTemplateId,
} from "../features/session-launch/model/guidedCreateTaskIntake";
import { makeEpicSummary } from "./factories/epic";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";
import { makeWorkspaceSummary } from "./factories/workspace";

const epic = makeEpicSummary();
const workspace = makeWorkspaceSummary({ epics: [epic] });
const target = { mode: "existing", epicId: epic.id } as const;
const newEpic = { mode: "new" } as const;
const general = { idea: "Fix the intake flow", category: "general", target } as const;
const ideaRequired = "Describe the task idea before starting clarification.";
const lookbackRequired = "Choose a bounded recent-session lookback for the friction scan.";
const imageInvalid = "Remove invalid screenshots before starting clarification.";
const templateUnavailable =
  "Selected epic template is unavailable for this target. Choose a valid task type.";
const templateMismatch = "Epic template does not match the selected task type.";
const unknownEpic = "Selected epic E9999 is not in the current workspace summary.";
const image = {
  id: "shot",
  name: null,
  tempPath: "/temp/shot.png",
  mimeType: "image/png",
  byteSize: 68,
};
const epicTemplate = makeReleaseTemplate(workspace.root, epic.id);
const templateOnly = { idea: " \n\t ", category: epicTemplate.id, epicTemplate, target };

describe("Guided Create intake", () => {
  it.each([
    { name: "valid idea and existing epic", input: {}, errors: [] },
    { name: "valid idea and unnamed new epic", input: { target: newEpic }, errors: [] },
    {
      name: "blank general idea and an unknown epic",
      input: { idea: "  ", target: { ...target, epicId: "E9999" } },
      errors: [ideaRequired, unknownEpic],
    },
    {
      name: "empty epic selection",
      input: { target: { ...target, epicId: "" } },
      errors: ["Select an existing epic or choose new epic."],
    },
    {
      name: "blank new-epic idea",
      input: { idea: " \n ", target: newEpic },
      errors: [ideaRequired],
    },
    {
      name: "unknown task type",
      input: { category: "increase-test-coverage" as GuidedCreateTaskTemplateId },
      errors: ["Select a task type before starting clarification."],
    },
    { name: "valid proposed slug", input: { proposedSlug: "small-fix-2" }, errors: [] },
    {
      name: "invalid proposed slug",
      input: { proposedSlug: "Bad--Slug" },
      errors: [
        "slug must be 1–64 lowercase letters or digits separated by optional single hyphens",
      ],
    },
  ] satisfies { name: string; input: Partial<GuidedCreateTaskInput>; errors: string[] }[])(
    "$name",
    ({ input, errors }) => {
      expect(validateGuidedCreateTaskIntake({ ...general, ...input }, workspace)).toEqual({
        valid: errors.length === 0,
        errors,
      });
    },
  );

  it.each([
    "friction-scan",
    "improve-code-abstraction-refactoring",
    "improve-documentation",
    "improve-architectural-guardrails",
    "optimize-ci",
    "remove-dormant-code",
    "dependency-audit",
  ] as const)("%s permits a blank idea only for an existing epic", (category) => {
    const intake = {
      ...general,
      idea: " \n\t ",
      category,
      frictionLookbackSessions: category === "friction-scan" ? 10 : undefined,
    };
    expect(roughIdeaOptional(intake, workspace)).toBe(true);
    expect(validateGuidedCreateTaskIntake(intake, workspace).errors).toEqual([]);
    expect(
      validateGuidedCreateTaskIntake({ ...intake, target: newEpic }, workspace).errors,
    ).toEqual([ideaRequired]);
    expect(
      validateGuidedCreateTaskIntake(
        { ...intake, target: { ...target, epicId: "E9999" } },
        workspace,
      ).errors,
    ).toEqual([unknownEpic]);
  });

  it.each(["", "Review delivery since November"])(
    "admits a retrospective only for a live existing epic with input %j",
    (idea) => {
      const intake = { ...general, category: "epic-retrospective", idea } as const;
      expect(validateGuidedCreateTaskIntake(intake, workspace).valid).toBe(true);
      expect(
        validateGuidedCreateTaskIntake({ ...intake, target: newEpic, images: [image] }, workspace)
          .errors,
      ).toEqual(["Choose an existing epic to review."]);
      expect(
        validateGuidedCreateTaskIntake(
          { ...intake, target: { ...target, epicId: "E9999" } },
          workspace,
        ).errors,
      ).toEqual([unknownEpic]);
      expect(
        validateGuidedCreateTaskIntake(
          { ...intake, images: [{ ...image, byteSize: 0 }] },
          workspace,
        ).errors,
      ).toEqual([imageInvalid]);
    },
  );

  it.each([
    { lookback: 5, errors: [] },
    { lookback: 10, errors: [] },
    { lookback: 20, errors: [] },
    { lookback: undefined, errors: [lookbackRequired] },
    { lookback: 6, errors: [lookbackRequired] },
    { lookback: 50, errors: [lookbackRequired] },
  ])(
    "requires a supported friction lookback ($lookback), with or without text",
    ({ lookback, errors }) => {
      for (const idea of ["", "Find recurring friction"]) {
        expect(
          validateGuidedCreateTaskIntake(
            { ...general, category: "friction-scan", frictionLookbackSessions: lookback, idea },
            workspace,
          ).errors,
        ).toEqual(errors);
      }
    },
  );
});

describe("Guided Create epic templates", () => {
  it("admits a matching workspace and epic snapshot without operator additions", () => {
    expect(roughIdeaOptional(templateOnly, workspace)).toBe(true);
    expect(validateGuidedCreateTaskIntake(templateOnly, workspace).errors).toEqual([]);
  });

  it.each([
    { name: "absent snapshot", input: { epicTemplate: undefined } },
    { name: "new epic", input: { target: newEpic } },
    {
      name: "foreign workspace",
      input: { epicTemplate: { ...epicTemplate, workspaceRoot: "/other" } },
    },
    { name: "foreign epic", input: { epicTemplate: { ...epicTemplate, epicId: "E0008" } } },
    {
      name: "different template ID",
      input: { epicTemplate: { ...epicTemplate, id: "epic:E0007:other" } },
    },
    { name: "blank guidance", input: { epicTemplate: { ...epicTemplate, guidance: " " } } },
    { name: "blank name", input: { epicTemplate: { ...epicTemplate, name: " " } } },
    { name: "blank description", input: { epicTemplate: { ...epicTemplate, description: " " } } },
    {
      name: "template attached to General",
      input: { category: "general" },
      failure: templateMismatch,
    },
  ] satisfies { name: string; input: Partial<GuidedCreateTaskInput>; failure?: string }[])(
    "rejects $name with or without text",
    ({ input, failure }) => {
      for (const idea of ["", "Clarify release scope"]) {
        const intake = { ...templateOnly, ...input, idea };
        expect(roughIdeaOptional(intake, workspace)).toBe(false);
        expect(validateGuidedCreateTaskIntake(intake, workspace)).toEqual({
          valid: false,
          errors: [...(idea ? [] : [ideaRequired]), failure ?? templateUnavailable],
        });
      }
    },
  );
});

describe("Guided Create screenshots", () => {
  const intake = { ...general, idea: "" };
  it.each([
    { name: "image only", images: [image], errors: [] },
    { name: "no text or image", images: [], errors: [ideaRequired] },
    {
      name: "count, size and case-insensitive MIME boundaries",
      images: Array.from({ length: 8 }, (_, id) => ({
        ...image,
        id: String(id),
        byteSize: 50 * 1024 * 1024,
        mimeType: "IMAGE/PNG",
      })),
      errors: [],
    },
    {
      name: "too many screenshots",
      images: Array.from({ length: 9 }, () => image),
      errors: [imageInvalid],
    },
  ])("validates $name", ({ images, errors }) => {
    expect(validateGuidedCreateTaskIntake({ ...intake, images }, workspace).errors).toEqual(errors);
  });

  it.each([
    { name: "zero bytes", patch: { byteSize: 0 } },
    { name: "NaN size", patch: { byteSize: NaN } },
    { name: "fractional size", patch: { byteSize: 0.5 } },
    { name: "over 50 MiB", patch: { byteSize: 50 * 1024 * 1024 + 1 } },
    { name: "unsupported type", patch: { mimeType: "image/svg+xml" } },
    { name: "missing path", patch: { tempPath: "" } },
    { name: "missing ID", patch: { id: "" } },
  ])("rejects $name independently of idea admission", ({ patch }) => {
    const images = [{ ...image, ...patch }];
    expect(validateGuidedCreateTaskIntake({ ...intake, images }, workspace).errors).toEqual([
      imageInvalid,
    ]);
    expect(
      validateGuidedCreateTaskIntake({ ...templateOnly, images, idea: general.idea }, workspace)
        .errors,
    ).toEqual([imageInvalid]);
  });

  it("does not admit an unknown epic on the strength of a screenshot", () => {
    expect(
      validateGuidedCreateTaskIntake(
        { ...intake, images: [image], target: { ...target, epicId: "E9999" } },
        workspace,
      ).errors,
    ).toEqual([unknownEpic]);
  });
});
