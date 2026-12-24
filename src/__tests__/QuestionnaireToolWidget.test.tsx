import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuestionnaireToolWidget } from "../features/session-interaction/ui/QuestionnaireToolWidget";
import { createPiMarkdownFileReferenceResolver } from "../features/session-interaction/domain/piMarkdown";
import {
  createEmptyQuestionnaireDraft,
  type QuestionnaireDraft,
} from "../features/session-interaction/domain/questionnaire";

const input = {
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
    {
      id: "ticket_style",
      label: "Execution",
      prompt: "Backlog or immediate?",
      options: [{ value: "start_immediate", label: "Create and start immediately" }],
      allowOther: false,
    },
  ],
};

const titledInput = {
  title: "Clarify shortcut task scope",
  questions: input.questions,
};

const confirmationInput = {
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
};

describe("QuestionnaireToolWidget", () => {
  it("renders questions and sends selected answers to Pi", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(
      <QuestionnaireToolWidget
        input={input}
        resultContent="Cannot read properties of undefined (reading 'cancelled')"
        isError
        onSubmitAnswers={onSubmitAnswers}
      />,
    );

    expect(screen.queryByText(/Pivan fallback UI is active/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Native tool error:/)).not.toBeInTheDocument();
    expect(screen.getByText("Which shortcuts should the ticket require?")).toBeInTheDocument();

    const send = screen.getByRole("button", { name: "Send answers to Pi" });
    expect(send).toBeDisabled();

    fireEvent.click(screen.getByLabelText(/Global app shortcuts only/));
    fireEvent.click(screen.getByLabelText(/Create and start immediately/));
    expect(send).not.toBeDisabled();
    fireEvent.click(send);

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): user selected: Global app shortcuts only [global_only]\n- Execution (ticket_style): user selected: Create and start immediately [start_immediate]",
    );
    expect(screen.getByRole("button", { name: "Answers sent" })).toBeDisabled();
  });

  it("keeps confirmation and its comment disabled during a running turn", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(
      <QuestionnaireToolWidget
        input={confirmationInput}
        isRunning
        onSubmitAnswers={onSubmitAnswers}
      />,
    );
    expect(screen.getByRole("textbox")).toBeDisabled();
    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(onSubmitAnswers).not.toHaveBeenCalled();
  });

  it.each(["choice", "other"])(
    "submits a single yes/no clarification as ordinary answers once (%s)",
    (answer) => {
      const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
      render(
        <QuestionnaireToolWidget
          input={{
            type: "pivan-questionnaire",
            title: "Clarify analytics scope",
            questions: [
              {
                id: "scope",
                label: "Scope",
                prompt: "Use retained timestamps for analytics only?",
                options: [
                  { value: "analytics_only", label: "Yes — analytics only" },
                  { value: "revise", label: "No — revise the scope" },
                ],
                allowOther: true,
              },
            ],
          }}
          onSubmitAnswers={onSubmitAnswers}
        />,
      );
      expect(screen.queryByLabelText("Confirmation")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Additional comments (optional)")).toBeInTheDocument();
      const send = screen.getByRole("button", { name: "Send answers to Pi" });
      expect(send).toBeDisabled();
      fireEvent.click(screen.getByLabelText("Other"));
      expect(send).toBeDisabled();
      fireEvent.change(screen.getByLabelText("Other answer for Scope"), {
        target: { value: "Keep safeguards unchanged" },
      });
      if (answer === "choice") {
        fireEvent.click(screen.getByLabelText("Yes — analytics only"));
      }
      fireEvent.click(send);
      fireEvent.click(screen.getByRole("button", { name: "Answers sent" }));
      expect(onSubmitAnswers).toHaveBeenCalledExactlyOnceWith(
        answer === "choice"
          ? "Questionnaire answers:\n- Scope (scope): user selected: Yes — analytics only [analytics_only]"
          : "Questionnaire answers:\n- Scope (scope): user wrote: Keep safeguards unchanged",
      );
      expect(screen.getByRole("button", { name: "Answers sent" })).toBeDisabled();
    },
  );

  it.each([false, true])(
    "sends optional comments once with required answers (controlled=%s)",
    (controlled) => {
      const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
      function Widget() {
        const [draft, setDraft] = useState(createEmptyQuestionnaireDraft);
        return (
          <QuestionnaireToolWidget
            input={input}
            onSubmitAnswers={onSubmitAnswers}
            {...(controlled ? { draft, onDraftChange: setDraft } : {})}
          />
        );
      }
      render(<Widget />);
      const comment = screen.getByRole("textbox", { name: "Additional comments (optional)" });
      const send = screen.getByRole("button", { name: "Send answers to Pi" });
      fireEvent.change(comment, {
        target: { value: "  Context **only**.\n→ Keep keyboard behavior.  " },
      });
      fireEvent.keyDown(comment, { key: "Enter", code: "Enter" });
      expect(send).toBeDisabled();
      expect(onSubmitAnswers).not.toHaveBeenCalled();
      fireEvent.click(screen.getByLabelText("Other"));
      fireEvent.click(screen.getByLabelText(/Create and start immediately/));
      fireEvent.change(screen.getByLabelText("Other answer for Shortcuts"), {
        target: { value: "  " },
      });
      expect(send).toBeDisabled();
      fireEvent.click(screen.getByLabelText(/Global app shortcuts only/));
      fireEvent.click(send);
      fireEvent.click(screen.getByRole("button", { name: "Answers sent" }));
      expect(onSubmitAnswers).toHaveBeenCalledExactlyOnceWith(
        "Questionnaire answers:\n- Shortcuts (shortcut_scope): user selected: Global app shortcuts only [global_only]\n- Execution (ticket_style): user selected: Create and start immediately [start_immediate]\n\nAdditional comments:\nContext **only**.\n→ Keep keyboard behavior.",
      );
      expect(comment).toBeDisabled();
      expect(screen.getByLabelText(/Global app shortcuts only/)).toBeDisabled();
    },
  );

  it("disables comments with the widget and omits whitespace-only comments", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    const { rerender } = render(
      <QuestionnaireToolWidget input={input} disabled onSubmitAnswers={onSubmitAnswers} />,
    );
    expect(screen.getByRole("textbox", { name: "Additional comments (optional)" })).toBeDisabled();
    rerender(<QuestionnaireToolWidget input={input} onSubmitAnswers={onSubmitAnswers} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Additional comments (optional)" }), {
      target: { value: " \n\t " },
    });
    fireEvent.click(screen.getByLabelText(/Global app shortcuts only/));
    fireEvent.click(screen.getByLabelText(/Create and start immediately/));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    expect(onSubmitAnswers).toHaveBeenCalledExactlyOnceWith(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): user selected: Global app shortcuts only [global_only]\n- Execution (ticket_style): user selected: Create and start immediately [start_immediate]",
    );
  });

  it("preserves long legacy copy and optional descriptions without changing answer meaning", () => {
    const prompt = "Which records should the report include? ".repeat(12);
    const label = "ArchiveReference".repeat(30);
    const description = "Include older records; this may take longer. ".repeat(20);
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(
      <QuestionnaireToolWidget
        input={{
          questions: [
            {
              id: "scope",
              label: "Report scope",
              prompt,
              options: [
                { value: "archive", label, description },
                { value: "recent", label: "Recent records" },
              ],
              allowOther: true,
            },
          ],
        }}
        onSubmitAnswers={onSubmitAnswers}
      />,
    );
    expect(document.querySelector(".pi-questionnaire-prompt")?.textContent).toBe(prompt);
    expect(screen.getByText(label).textContent).toBe(label);
    expect(document.querySelector(".pi-questionnaire-option small")?.textContent).toBe(description);
    expect(document.querySelectorAll(".pi-questionnaire-option small")).toHaveLength(1);
    expect(screen.getByRole("group", { name: /Report scope/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: `${label}${description.trim()}` }));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    expect(onSubmitAnswers).toHaveBeenCalledExactlyOnceWith(
      `Questionnaire answers:\n- Report scope (scope): user selected: ${label} [archive]`,
    );
  });

  it("supports custom other answers", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(<QuestionnaireToolWidget input={input} onSubmitAnswers={onSubmitAnswers} />);

    fireEvent.click(screen.getByLabelText("Other"));
    fireEvent.change(screen.getByLabelText("Other answer for Shortcuts"), {
      target: { value: "Document only shortcuts from source code comments" },
    });
    fireEvent.click(screen.getByLabelText(/Create and start immediately/));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      expect.stringContaining(
        "Shortcuts (shortcut_scope): user wrote: Document only shortcuts from source code comments",
      ),
    );
  });

  it("submits identical string options without a redundant value", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(
      <QuestionnaireToolWidget
        input={{
          questions: [{ id: "scope", label: "Scope", prompt: "Choose", options: ["Minimal"] }],
        }}
        onSubmitAnswers={onSubmitAnswers}
      />,
    );
    fireEvent.click(screen.getByLabelText("Minimal"));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    expect(onSubmitAnswers).toHaveBeenCalledExactlyOnceWith(
      "Questionnaire answers:\n- Scope (scope): user selected: Minimal",
    );
  });

  it("restores cached Other text without submitting it while a predefined option is active", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(<QuestionnaireToolWidget input={input} onSubmitAnswers={onSubmitAnswers} />);

    fireEvent.click(screen.getByLabelText("Other"));
    fireEvent.change(screen.getByLabelText("Other answer for Shortcuts"), {
      target: { value: "Keep this custom draft" },
    });
    fireEvent.click(screen.getByLabelText(/Global app shortcuts only/));

    expect(screen.getByLabelText("Other answer for Shortcuts")).toHaveValue(
      "Keep this custom draft",
    );

    fireEvent.click(screen.getByLabelText("Other"));
    expect(screen.getByLabelText("Other answer for Shortcuts")).toHaveValue(
      "Keep this custom draft",
    );

    fireEvent.click(screen.getByLabelText(/Global app shortcuts only/));
    fireEvent.click(screen.getByLabelText(/Create and start immediately/));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): user selected: Global app shortcuts only [global_only]\n- Execution (ticket_style): user selected: Create and start immediately [start_immediate]",
    );
    expect(onSubmitAnswers.mock.calls[0][0]).not.toContain("Keep this custom draft");
  });

  it("retains controlled answers, confirmation comments, and submitted state across remounts", () => {
    function ControlledWidget({ mode }: { mode: "questions" | "confirmation" }) {
      const [draft, setDraft] = useState<QuestionnaireDraft>(() => createEmptyQuestionnaireDraft());
      return (
        <QuestionnaireToolWidget
          input={mode === "questions" ? input : confirmationInput}
          onSubmitAnswers={() => true}
          draft={draft}
          onDraftChange={setDraft}
        />
      );
    }

    const questionsView = render(<ControlledWidget mode="questions" />);
    fireEvent.click(screen.getByLabelText(/Global app shortcuts only/));
    fireEvent.click(screen.getByLabelText(/Create and start immediately/));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));
    questionsView.rerender(<ControlledWidget mode="questions" />);

    expect(screen.getByLabelText(/Global app shortcuts only/)).toBeChecked();
    expect(screen.getByRole("button", { name: "Answers sent" })).toBeDisabled();

    questionsView.unmount();

    const confirmationView = render(<ControlledWidget mode="confirmation" />);
    fireEvent.change(screen.getByPlaceholderText("Type requested edits instead of confirming…"), {
      target: { value: "Keep my comment" },
    });
    confirmationView.rerender(<ControlledWidget mode="confirmation" />);

    expect(screen.getByPlaceholderText("Type requested edits instead of confirming…")).toHaveValue(
      "Keep my comment",
    );
  });

  it("keeps a provided title out of the inline widget", () => {
    render(<QuestionnaireToolWidget input={titledInput} onSubmitAnswers={vi.fn()} />);

    expect(screen.getByText("Questionnaire")).toBeInTheDocument();
    expect(screen.queryByText("Clarify shortcut task scope")).not.toBeInTheDocument();
  });

  it("renders confirmation-style questionnaires as Confirm plus comment submission", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(<QuestionnaireToolWidget input={confirmationInput} onSubmitAnswers={onSubmitAnswers} />);

    expect(screen.getByLabelText("Confirmation")).toBeInTheDocument();
    expect(screen.queryByLabelText("Additional comments (optional)")).not.toBeInTheDocument();
    expect(screen.getByText("Create the task ticket as drafted?")).toBeInTheDocument();
    expect(
      screen.getByText("Sends: Confirmation: create the task ticket as drafted."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Confirmation: create the task ticket as drafted.",
    );
    expect(screen.getByRole("button", { name: "Response sent" })).toBeDisabled();
  });

  it("sends confirmation comments as normal Pi input without implying confirmation", () => {
    const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
    render(<QuestionnaireToolWidget input={confirmationInput} onSubmitAnswers={onSubmitAnswers} />);

    expect(screen.queryByLabelText("Additional comments (optional)")).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("Type requested edits instead of confirming…"), {
      target: { value: "Please make the slug shorter before creating it." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send comment to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Please make the slug shorter before creating it.",
    );
    expect(onSubmitAnswers).not.toHaveBeenCalledWith(
      "Confirmation: create the task ticket as drafted.",
    );
    expect(screen.getByRole("button", { name: "Response sent" })).toBeDisabled();
  });

  describe("multi-select questions", () => {
    const multiInput = {
      questions: [
        {
          id: "improvements",
          label: "Improvements",
          prompt: "Which improvements?",
          multiSelect: true,
          options: [
            { value: "axes", label: "Readable axes" },
            { value: "hover", label: "Hover read-out" },
            { value: "look", label: "Smoother look" },
          ],
          allowOther: true,
        },
        {
          id: "scope",
          label: "Scope",
          prompt: "One scope?",
          options: [
            { value: "min", label: "Minimal" },
            { value: "full", label: "Full" },
          ],
          allowOther: false,
        },
      ],
    };

    it("renders independent checkboxes beside radios and gates on at least one selection", () => {
      const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
      render(<QuestionnaireToolWidget input={multiInput} onSubmitAnswers={onSubmitAnswers} />);

      expect(screen.getByLabelText(/Readable axes/)).toHaveAttribute("type", "checkbox");
      expect(screen.getByLabelText("Other")).toHaveAttribute("type", "checkbox");
      expect(screen.getByLabelText(/Minimal/)).toHaveAttribute("type", "radio");
      expect(screen.getByText(/Select all that apply/)).toBeInTheDocument();

      const send = screen.getByRole("button", { name: "Send answers to Pi" });
      fireEvent.click(screen.getByLabelText(/Minimal/));
      expect(send).toBeDisabled();

      fireEvent.click(screen.getByLabelText(/Readable axes/));
      fireEvent.click(screen.getByLabelText(/Smoother look/));
      expect(screen.getByLabelText(/Readable axes/)).toBeChecked();
      expect(screen.getByLabelText(/Smoother look/)).toBeChecked();
      expect(send).toBeEnabled();

      fireEvent.click(screen.getByLabelText(/Readable axes/));
      fireEvent.click(screen.getByLabelText(/Smoother look/));
      expect(send).toBeDisabled();

      fireEvent.click(screen.getByLabelText(/Smoother look/));
      fireEvent.click(screen.getByLabelText(/Hover read-out/));
      fireEvent.click(send);
      expect(onSubmitAnswers).toHaveBeenCalledExactlyOnceWith(
        [
          "Questionnaire answers:",
          "- Improvements (improvements):",
          "  - user selected: Hover read-out [hover]",
          "  - user selected: Smoother look [look]",
          "- Scope (scope): user selected: Minimal [min]",
        ].join("\n"),
      );
      fireEvent.click(screen.getByRole("button", { name: "Answers sent" }));
      expect(onSubmitAnswers).toHaveBeenCalledTimes(1);
    });

    it("combines listed choices with Other, blocks blank Other and excludes deselected text", () => {
      const onSubmitAnswers = vi.fn<(message: string) => boolean>().mockReturnValue(true);
      render(<QuestionnaireToolWidget input={multiInput} onSubmitAnswers={onSubmitAnswers} />);
      const other = screen.getByLabelText("Other answer for Improvements");
      const send = screen.getByRole("button", { name: "Send answers to Pi" });
      fireEvent.click(screen.getByLabelText(/Minimal/));

      expect(other).toBeDisabled();
      fireEvent.click(screen.getByLabelText(/Readable axes/));
      fireEvent.click(screen.getByLabelText("Other"));
      expect(other).toBeEnabled();
      expect(screen.getByText("Type a custom answer or clear Other.")).toBeVisible();
      expect(send).toBeDisabled();

      fireEvent.change(other, { target: { value: "   " } });
      expect(send).toBeDisabled();
      fireEvent.change(other, { target: { value: "Add a legend" } });
      expect(send).toBeEnabled();

      fireEvent.click(screen.getByLabelText("Other"));
      expect(other).toBeDisabled();
      expect(other).toHaveValue("Add a legend");
      fireEvent.click(screen.getByLabelText("Other"));
      expect(other).toHaveValue("Add a legend");
      fireEvent.click(screen.getByLabelText("Other"));

      fireEvent.click(send);
      const message = onSubmitAnswers.mock.calls[0][0] as string;
      expect(message).toContain("  - user selected: Readable axes [axes]");
      expect(message).not.toContain("Add a legend");
    });

    it("allows Other alone and keeps selections across controlled remounts", () => {
      function Controlled() {
        const [draft, setDraft] = useState<QuestionnaireDraft>(() =>
          createEmptyQuestionnaireDraft(),
        );
        return (
          <QuestionnaireToolWidget
            input={multiInput}
            onSubmitAnswers={vi.fn()}
            draft={draft}
            onDraftChange={setDraft}
          />
        );
      }
      const first = render(<Controlled />);
      fireEvent.click(screen.getByLabelText("Other"));
      fireEvent.change(screen.getByLabelText("Other answer for Improvements"), {
        target: { value: "Only mine" },
      });
      fireEvent.click(screen.getByLabelText(/Minimal/));
      expect(screen.getByRole("button", { name: "Send answers to Pi" })).toBeEnabled();
      first.rerender(<Controlled />);
      expect(screen.getByLabelText("Other")).toBeChecked();
      expect(screen.getByLabelText("Other answer for Improvements")).toHaveValue("Only mine");
    });

    it("keeps the draft state of a disabled widget untouched", () => {
      render(<QuestionnaireToolWidget input={multiInput} onSubmitAnswers={vi.fn()} disabled />);
      expect(screen.getByLabelText(/Readable axes/)).toBeDisabled();
      expect(screen.getByLabelText("Other")).toBeDisabled();
    });

    it("does not turn confirmation questionnaires into multi-select", () => {
      render(
        <QuestionnaireToolWidget
          input={{
            ...confirmationInput,
            questions: [{ ...confirmationInput.questions[0], multiSelect: true }],
          }}
          onSubmitAnswers={vi.fn()}
        />,
      );
      expect(screen.getByRole("button", { name: "Confirm" })).toBeEnabled();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });
  });

  describe("file and web links in prompts and descriptions", () => {
    const mockupHref = "scratch.noindex/E0005/T2072/mockup.png";
    const linkedInput = {
      questions: [
        {
          id: "pick_mockup",
          label: "Mockup",
          prompt: `Compare [the mockup](${mockupHref}) before choosing.`,
          options: [
            { value: "a", label: "Option A", description: "See [A mockup](scratch.noindex/a.png)" },
            { value: "b", label: "Option B" },
          ],
          allowOther: false,
        },
      ],
    };
    const linkedMultiInput = {
      questions: [
        {
          id: "pick_many",
          label: "Multi",
          prompt: "Review checklist.md first.",
          multiSelect: true,
          options: [{ value: "x", label: "Item X", description: "Visit https://example.com/docs" }],
          allowOther: false,
        },
      ],
    };
    const resolver = createPiMarkdownFileReferenceResolver(["/fixture/checklist.md"]);

    it("renders a link in a single-choice prompt and in an option description", () => {
      const onOpen = vi.fn();
      render(
        <QuestionnaireToolWidget
          input={linkedInput}
          onSubmitAnswers={vi.fn()}
          onOpenMarkdownLink={onOpen}
          resolveFileReference={resolver}
        />,
      );

      expect(screen.getByRole("button", { name: "the mockup" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "A mockup" })).toBeInTheDocument();
    });

    it("renders a link in a multi-select prompt and a web link in a description", () => {
      render(
        <QuestionnaireToolWidget
          input={linkedMultiInput}
          onSubmitAnswers={vi.fn()}
          onOpenMarkdownLink={vi.fn()}
          resolveFileReference={resolver}
        />,
      );

      expect(screen.getByRole("button", { name: "checklist.md" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "https://example.com/docs" })).toBeInTheDocument();
    });

    it("calls the link handler with the href and leaves selection and submit state unchanged", () => {
      const onOpen = vi.fn();
      const onSubmit = vi.fn();
      render(
        <QuestionnaireToolWidget
          input={linkedInput}
          onSubmitAnswers={onSubmit}
          onOpenMarkdownLink={onOpen}
          resolveFileReference={resolver}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "A mockup" }));

      expect(onOpen).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenCalledWith("scratch.noindex/a.png");
      expect(screen.getByLabelText(/Option A/)).not.toBeChecked();
      expect(screen.getByLabelText(/Option B/)).not.toBeChecked();
      expect(screen.getByRole("button", { name: "Send answers to Pi" })).toBeDisabled();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it("does not toggle a multi-select option when its description link is clicked", () => {
      const onOpen = vi.fn();
      const onSubmit = vi.fn();
      render(
        <QuestionnaireToolWidget
          input={linkedMultiInput}
          onSubmitAnswers={onSubmit}
          onOpenMarkdownLink={onOpen}
          resolveFileReference={resolver}
        />,
      );

      fireEvent.click(screen.getByRole("button", { name: "https://example.com/docs" }));

      expect(onOpen).toHaveBeenCalledWith("https://example.com/docs");
      expect(screen.getByLabelText(/Item X/)).not.toBeChecked();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it("keeps plain prompts and descriptions as plain text without handlers", () => {
      render(<QuestionnaireToolWidget input={input} onSubmitAnswers={vi.fn()} />);

      expect(screen.getByText("Which shortcuts should the ticket require?")).toBeInTheDocument();
      expect(screen.getByText("Examples.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /Examples/ })).not.toBeInTheDocument();
    });
  });

  it("disables auto-capitalization, autocorrect, and spellcheck on Other inputs and comment textareas", () => {
    const mixedInput = {
      questions: [
        input.questions[0],
        {
          id: "improvements",
          label: "Improvements",
          prompt: "Which improvements?",
          multiSelect: true,
          options: [{ value: "axes", label: "Readable axes" }],
          allowOther: true,
        },
      ],
    };

    const { rerender } = render(
      <QuestionnaireToolWidget input={mixedInput} onSubmitAnswers={vi.fn()} />,
    );

    const ordinaryFields = [
      screen.getByLabelText("Other answer for Shortcuts"),
      screen.getByLabelText("Other answer for Improvements"),
      screen.getByRole("textbox", { name: "Additional comments (optional)" }),
    ];

    for (const field of ordinaryFields) {
      expect(field).toHaveAttribute("autocapitalize", "off");
      expect(field).toHaveAttribute("autocorrect", "off");
      expect(field).toHaveAttribute("spellcheck", "false");
    }

    rerender(<QuestionnaireToolWidget input={confirmationInput} onSubmitAnswers={vi.fn()} />);

    const confirmationComment = screen.getByRole("textbox", { name: "Comment / request changes" });
    expect(confirmationComment).toHaveAttribute("autocapitalize", "off");
    expect(confirmationComment).toHaveAttribute("autocorrect", "off");
    expect(confirmationComment).toHaveAttribute("spellcheck", "false");
  });
});
