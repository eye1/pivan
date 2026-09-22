import { describe, expect, it } from "vitest";
import {
  createEmptyQuestionnaireDraft,
  isEmptyQuestionnaireDraft,
  formatQuestionnaireAnswers,
  parseQuestionnairePayload,
  parsePivanQuestionnaireMessageParts,
} from "../features/session-interaction/domain/questionnaire";

const tracePayload = {
  questions: [
    {
      id: "shortcut_scope",
      label: "Shortcuts",
      prompt: "Which shortcuts should the ticket require?",
      options: [
        { value: "global_only", label: "Global app shortcuts only", description: "Examples." },
        { value: "audit_all", label: "Audit all discoverable shortcuts" },
      ],
      allowOther: true,
    },
  ],
};

function firstProtocolPayload(message: string) {
  return parsePivanQuestionnaireMessageParts(message)?.find((part) => part.type === "questionnaire")
    ?.payload;
}

describe("questionnaire helpers", () => {
  it("parses the observed questionnaire tool-call payload", () => {
    expect(parseQuestionnairePayload(tracePayload)).toEqual({
      questions: [
        {
          id: "shortcut_scope",
          label: "Shortcuts",
          prompt: "Which shortcuts should the ticket require?",
          options: [
            { value: "global_only", label: "Global app shortcuts only", description: "Examples." },
            { value: "audit_all", label: "Audit all discoverable shortcuts" },
          ],
          allowOther: true,
        },
      ],
    });
  });

  it("parses Pivan questionnaire protocol blocks from assistant messages", () => {
    expect(
      firstProtocolPayload(
        `Please answer:\n\n~~~json\n${JSON.stringify({
          type: "pivan-questionnaire",
          ...tracePayload,
        })}\n~~~`,
      ),
    ).toEqual(parseQuestionnairePayload(tracePayload));
  });

  it("reads legacy questionnaire blocks without using the old type for new prompts", () => {
    expect(
      firstProtocolPayload(
        `~~~json\n${JSON.stringify({
          type: "repohub-questionnaire",
          ...tracePayload,
        })}\n~~~`,
      ),
    ).toEqual(parseQuestionnairePayload(tracePayload));
  });

  it("parses an optional protocol title without requiring one", () => {
    expect(
      firstProtocolPayload(
        `~~~json\n${JSON.stringify({
          type: "pivan-questionnaire",
          title: "Clarify shortcut task scope",
          ...tracePayload,
        })}\n~~~`,
      ),
    ).toEqual({
      title: "Clarify shortcut task scope",
      questions: parseQuestionnairePayload(tracePayload)?.questions,
    });

    expect(parseQuestionnairePayload({ title: "   ", questions: tracePayload.questions })).toEqual(
      parseQuestionnairePayload(tracePayload),
    );
  });

  it("parses a confirmation-style Pivan questionnaire convention", () => {
    expect(
      firstProtocolPayload(
        `~~~json\n${JSON.stringify({
          type: "pivan-questionnaire",
          style: "confirmation",
          title: "Confirm task ticket creation",
          confirmLabel: "Confirm",
          confirmMessage: "Confirmation: create the task ticket as drafted.",
          commentLabel: "Comment / request changes",
          commentPlaceholder: "Type requested edits instead of confirming…",
          questions: [
            {
              id: "final_confirmation",
              label: "Create task?",
              prompt: "Create the task ticket as drafted?",
              options: [{ value: "confirm", label: "Confirm" }],
              allowOther: true,
            },
          ],
        })}\n~~~`,
      ),
    ).toEqual({
      title: "Confirm task ticket creation",
      confirmation: {
        confirmLabel: "Confirm",
        confirmMessage: "Confirmation: create the task ticket as drafted.",
        commentLabel: "Comment / request changes",
        commentPlaceholder: "Type requested edits instead of confirming…",
      },
      questions: [
        {
          id: "final_confirmation",
          label: "Create task?",
          prompt: "Create the task ticket as drafted?",
          options: [{ value: "confirm", label: "Confirm" }],
          allowOther: true,
        },
      ],
    });
  });

  it("retains comment-only drafts, including whitespace while editing", () => {
    const draft = createEmptyQuestionnaireDraft();
    expect(draft.generalComment).toBe("");
    expect(isEmptyQuestionnaireDraft(draft)).toBe(true);
    for (const generalComment of ["Context only", "  \n"]) {
      expect(isEmptyQuestionnaireDraft({ ...draft, generalComment })).toBe(false);
    }
  });

  it.each([undefined, "", "  \n\t "])("omits blank comments (%j)", (comment) => {
    const payload = parseQuestionnairePayload(tracePayload)!;
    expect(formatQuestionnaireAnswers(payload, [], comment)).toBe(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): unanswered",
    );
  });

  it("appends a separate multiline comments section preserving Unicode and Markdown", () => {
    const payload = parseQuestionnairePayload(tracePayload)!;
    expect(formatQuestionnaireAnswers(payload, [], "  Keep **this**.\n\n  → Also this.  ")).toBe(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): unanswered\n\nAdditional comments:\nKeep **this**.\n\n  → Also this.",
    );
  });

  it("formats answers as a normal Pi message", () => {
    const payload = parseQuestionnairePayload(tracePayload)!;
    expect(
      formatQuestionnaireAnswers(payload, [
        {
          id: "shortcut_scope",
          value: "global_only",
          label: "Global app shortcuts only",
          wasCustom: false,
        },
      ]),
    ).toBe(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): user selected: Global app shortcuts only [global_only]",
    );
  });
});
