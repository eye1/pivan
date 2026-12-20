import { describe, expect, it, vi } from "vitest";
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

  it.each(["```pivan-questionnaire", "~~~pivan-questionnaire"])(
    "renders a valid protocol payload under the protocol fence label %s after prose",
    (opener) => {
      const raw = JSON.stringify({ type: "pivan-questionnaire", ...tracePayload });
      const fence = opener[0].repeat(3);
      const parts = parsePivanQuestionnaireMessageParts(
        `Please answer:\n\n${opener}\n${raw}\n${fence}\nAfter`,
      );
      expect(parts?.map((part) => part.type)).toEqual(["text", "questionnaire", "text"]);
      expect(parts?.[0]).toEqual({ type: "text", text: "Please answer:\n\n" });
      expect(parts?.[1]).toEqual({
        type: "questionnaire",
        payload: parseQuestionnairePayload(tracePayload),
      });
    },
  );

  it("rejects invalid or non-protocol content under the protocol fence label", () => {
    for (const message of [
      '```pivan-questionnaire\n{"type":"other","questions":[]}\n```',
      '```pivan-questionnaire\n{"type":"pivan-questionnaire",broken}\n```',
      "```pivan-questionnaire\nnot json at all\n```",
      '```pivan-questionnaire\n{"type":"pivan-questionnaire","questions":[]}\n```',
    ]) {
      expect(parsePivanQuestionnaireMessageParts(message)).toBeNull();
    }
  });

  it("skips fence extraction and JSON decoding for ordinary non-protocol history", () => {
    const ordinaryJson = JSON.stringify({
      type: "ordinary-data",
      rows: Array.from({ length: 128 }, (_, index) => ({ index, value: "synthetic data" })),
    });
    const messages = [
      "Ordinary assistant text",
      ordinaryJson,
      `Before\n\`\`\`json\n${ordinaryJson}\n\`\`\`\nAfter`,
      `~~~json\n${ordinaryJson}\n~~~`,
      "```bash\nprintf synthetic\n```",
    ];
    const decode = vi.spyOn(JSON, "parse");
    const extractFences = vi.spyOn(String.prototype, "matchAll");
    try {
      for (const message of messages) {
        expect(parsePivanQuestionnaireMessageParts(message)).toBeNull();
      }
      expect(extractFences).not.toHaveBeenCalled();
      expect(decode).not.toHaveBeenCalled();
    } finally {
      extractFences.mockRestore();
      decode.mockRestore();
    }
  });

  it.each(["pivan-questionnaire", "repohub-questionnaire"])(
    "preserves inline, fenced and escaped protocol blocks for %s",
    (type) => {
      const raw = JSON.stringify({ type, ...tracePayload });
      const escapedType = type
        .split("")
        .map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`)
        .join("");
      const variants = [
        raw,
        raw.replace('"type"', '"\\u0074ype"'),
        raw.replace(type, escapedType),
        raw.replace('"questions"', '"\\u0071uestions"'),
      ];
      for (const variant of variants) {
        for (const message of [
          `  ${variant}  `,
          `Before\n\`\`\`json\n${variant}\n\`\`\`\nAfter`,
          `~~~json\n${variant}\n~~~`,
        ]) {
          expect(firstProtocolPayload(message)).toEqual(parseQuestionnairePayload(tracePayload));
        }
      }
    },
  );

  it("preserves surrounding text, multiple blocks and irrelevant-marker rejection", () => {
    const raw = JSON.stringify({ type: "pivan-questionnaire", ...tracePayload });
    const parts = parsePivanQuestionnaireMessageParts(
      `Before\n~~~json\n${raw}\n~~~\nBetween\n~~~json\n${raw}\n~~~\nAfter`,
    );
    expect(parts?.map((part) => part.type)).toEqual([
      "text",
      "questionnaire",
      "text",
      "questionnaire",
      "text",
    ]);
    expect(parts?.filter((part) => part.type === "text").map((part) => part.text)).toEqual([
      "Before\n",
      "\nBetween\n",
      "\nAfter",
    ]);
    for (const message of [
      '~~~json\n{"type":"other","note":"pivan-questionnaire"}\n~~~',
      '~~~json\n{"type":"pivan-questionnaire",broken}\n~~~',
      '~~~json\n{"ordinary":"escaped\\nvalue"}\n~~~',
    ]) {
      expect(parsePivanQuestionnaireMessageParts(message)).toBeNull();
    }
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

  it("preserves exact text and distinct values across questions and comments", () => {
    const question = tracePayload.questions[0];
    const payload = parseQuestionnairePayload({
      questions: ["custom", "equal", "distinct", "case", "space", "customDistinct", "missing"].map(
        (id) => ({ ...question, id, label: id }),
      ),
    })!;
    const text = "Long **text** [literal] → café\nsecond line";
    expect(
      formatQuestionnaireAnswers(
        payload,
        [
          { id: "custom", label: text, value: text, wasCustom: true },
          { id: "equal", label: "Minimal", value: "Minimal", wasCustom: false },
          { id: "distinct", label: "Minimal implementation", value: "minimal", wasCustom: false },
          { id: "case", label: "Case", value: "case", wasCustom: false },
          { id: "space", label: "Space", value: "Space ", wasCustom: false },
          { id: "customDistinct", label: "Written", value: "written", wasCustom: true },
        ],
        `  ${text}  `,
      ),
    ).toBe(
      `Questionnaire answers:\n- custom (custom): user wrote: ${text}\n- equal (equal): user selected: Minimal\n- distinct (distinct): user selected: Minimal implementation [minimal]\n- case (case): user selected: Case [case]\n- space (space): user selected: Space [Space ]\n- customDistinct (customDistinct): user wrote: Written [written]\n- missing (missing): unanswered\n\nAdditional comments:\n${text}`,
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

  describe("explicit multi-select", () => {
    const multiPayload = (multiSelect: unknown) =>
      parseQuestionnairePayload({
        questions: [
          {
            id: "improvements",
            label: "Improvements",
            prompt: "Which?",
            multiSelect,
            options: [
              { value: "axes", label: "Readable axes" },
              { value: "hover", label: "Hover read-out" },
              "Smoother",
            ],
          },
          { id: "scope", label: "Scope", prompt: "One?", options: ["Minimal"] },
        ],
      })!;

    it("opts in only for boolean true", () => {
      expect(multiPayload(true).questions[0].multiSelect).toBe(true);
      for (const value of [false, undefined, "true", 1, {}, null]) {
        expect(multiPayload(value).questions[0]).not.toHaveProperty("multiSelect");
      }
      expect(multiPayload(true).questions[1]).not.toHaveProperty("multiSelect");
    });

    it("serializes every active selection once in payload order, then Other, mixed with single-choice", () => {
      const payload = multiPayload(true);
      const answer = (value: string, label: string, wasCustom = false) => ({
        id: "improvements",
        value,
        label,
        wasCustom,
      });
      const text = formatQuestionnaireAnswers(
        payload,
        [
          answer("Add a legend\nsecond line", "Add a legend\nsecond line", true),
          answer("Smoother", "Smoother"),
          answer("axes", "Readable axes"),
          { id: "scope", value: "Minimal", label: "Minimal", wasCustom: false },
        ],
        " Looks good ",
      );
      expect(text).toBe(
        [
          "Questionnaire answers:",
          "- Improvements (improvements):",
          "  - user selected: Readable axes [axes]",
          "  - user selected: Smoother",
          "  - user wrote: Add a legend",
          "      second line",
          "- Scope (scope): user selected: Minimal",
          "",
          "Additional comments:",
          "Looks good",
        ].join("\n"),
      );
    });

    it("keeps empty multi-select drafts non-empty only when a selection exists", () => {
      const draft = createEmptyQuestionnaireDraft();
      expect(isEmptyQuestionnaireDraft(draft)).toBe(true);
      expect(
        isEmptyQuestionnaireDraft({
          ...draft,
          multiAnswersByQuestionId: {
            improvements: [
              { id: "improvements", value: "axes", label: "Readable axes", wasCustom: false },
            ],
          },
        }),
      ).toBe(false);
    });
  });
});
