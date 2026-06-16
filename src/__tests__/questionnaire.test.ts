import { describe, expect, it } from "vitest";
import {
  formatQuestionnaireAnswers,
  parseQuestionnairePayload,
  parseRepoHubQuestionnaireMessage,
} from "../lib/questionnaire";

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

  it("parses RepoHub questionnaire protocol blocks from assistant messages", () => {
    expect(
      parseRepoHubQuestionnaireMessage(
        `Please answer:\n\n~~~json\n${JSON.stringify({
          type: "repohub-questionnaire",
          ...tracePayload,
        })}\n~~~`,
      ),
    ).toEqual(parseQuestionnairePayload(tracePayload));
  });

  it("parses an optional protocol title without requiring one", () => {
    expect(
      parseRepoHubQuestionnaireMessage(
        `~~~json\n${JSON.stringify({
          type: "repohub-questionnaire",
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
