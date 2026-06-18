import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QuestionnaireToolWidget } from "../components/QuestionnaireToolWidget";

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
  type: "repohub-questionnaire",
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
    const onSubmitAnswers = vi.fn();
    render(
      <QuestionnaireToolWidget
        input={input}
        resultContent="Cannot read properties of undefined (reading 'cancelled')"
        isError
        onSubmitAnswers={onSubmitAnswers}
      />,
    );

    expect(screen.getByText("Questionnaire")).toBeInTheDocument();
    expect(screen.queryByText(/RepoHub fallback UI is active/)).not.toBeInTheDocument();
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

  it("supports custom other answers", () => {
    const onSubmitAnswers = vi.fn();
    render(<QuestionnaireToolWidget input={input} onSubmitAnswers={onSubmitAnswers} />);

    fireEvent.click(screen.getByLabelText("Other"));
    fireEvent.change(screen.getByLabelText("Other answer for Shortcuts"), {
      target: { value: "Document only shortcuts from source code comments" },
    });
    fireEvent.click(screen.getByLabelText(/Create and start immediately/));
    fireEvent.click(screen.getByRole("button", { name: "Send answers to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      expect.stringContaining(
        "Shortcuts (shortcut_scope): user wrote: Document only shortcuts from source code comments [Document only shortcuts from source code comments]",
      ),
    );
  });

  it("renders a provided title only in the dialog while keeping the inline label generic", () => {
    render(<QuestionnaireToolWidget input={titledInput} onSubmitAnswers={vi.fn()} />);

    expect(screen.getByText("Questionnaire")).toBeInTheDocument();
    expect(screen.queryByText("Clarify shortcut task scope")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open in dialog" }));

    const dialog = screen.getByRole("dialog", { name: "Clarify shortcut task scope" });
    expect(within(dialog).getByText("Clarify shortcut task scope")).toBeInTheDocument();
    expect(within(dialog).getByText("2 questions")).toBeInTheDocument();
  });

  it("renders confirmation-style questionnaires as Confirm plus comment submission", () => {
    const onSubmitAnswers = vi.fn();
    render(<QuestionnaireToolWidget input={confirmationInput} onSubmitAnswers={onSubmitAnswers} />);

    expect(screen.getByLabelText("Confirmation")).toBeInTheDocument();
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
    const onSubmitAnswers = vi.fn();
    render(<QuestionnaireToolWidget input={confirmationInput} onSubmitAnswers={onSubmitAnswers} />);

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

  it("opens a larger dialog with a fallback title and submits answers from it", () => {
    const onSubmitAnswers = vi.fn();
    render(<QuestionnaireToolWidget input={input} onSubmitAnswers={onSubmitAnswers} />);

    fireEvent.click(screen.getByRole("button", { name: "Open in dialog" }));

    const dialog = screen.getByRole("dialog", { name: "Questionnaire" });
    expect(within(dialog).getByText("2 questions")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Which shortcuts should the ticket require?"),
    ).toBeInTheDocument();

    const actionRow = within(dialog)
      .getByRole("button", { name: "Close" })
      .closest(".modal-actions");
    expect(actionRow).toBeTruthy();
    expect(actionRow?.querySelector("button:nth-of-type(1)")?.textContent).toBe("Close");
    expect(actionRow?.querySelector("button:nth-of-type(2)")?.textContent).toBe(
      "Send answers to Pi",
    );

    fireEvent.click(within(dialog).getByLabelText(/Audit all discoverable shortcuts/));
    fireEvent.click(within(dialog).getByLabelText(/Create and start immediately/));
    fireEvent.click(within(dialog).getByRole("button", { name: "Send answers to Pi" }));

    expect(onSubmitAnswers).toHaveBeenCalledWith(
      "Questionnaire answers:\n- Shortcuts (shortcut_scope): user selected: Audit all discoverable shortcuts [audit_all]\n- Execution (ticket_style): user selected: Create and start immediately [start_immediate]",
    );
    expect(screen.queryByRole("dialog", { name: "Questionnaire" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Answers sent" })).toBeDisabled();
  });
});
