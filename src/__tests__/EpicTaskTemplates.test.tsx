import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { listEpicTaskTemplates } from "../features/session-launch/adapters/epicTaskTemplates";
import type { EpicTaskTemplateCatalog } from "../features/session-launch/domain/epicTaskTemplates";
import {
  installScrollIntoViewMock,
  makeEpicSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";

vi.mock("../features/session-launch/adapters/epicTaskTemplates", () => ({
  listEpicTaskTemplates: vi.fn(),
}));
vi.mock("../services/piRpc", () => ({
  piRpcListSessionsSnapshot: vi.fn().mockResolvedValue({ sessions: [] }),
  piRpcGetAvailableModelsSnapshot: vi.fn().mockResolvedValue({ models: [] }),
}));
const workspace = makeWorkspaceSummary({
  root: "/workspace",
  epics: [
    makeEpicSummary({ id: "E0005", slug: "pivan", path: "/workspace/epics/E0005-pivan" }),
    makeEpicSummary({ id: "E0006", slug: "empty", path: "/workspace/epics/E0006-empty" }),
  ],
});
const template = makeReleaseTemplate();
const empty = { templates: [], diagnostics: [] };
const loaded = { templates: [template], diagnostics: [] };
function epic(name = "E0005 — pivan") {
  fireEvent.click(screen.getByLabelText("Epic"));
  fireEvent.click(screen.getByRole("option", { name }));
}
function type(name = "Full release of Pivan") {
  fireEvent.click(screen.getByLabelText("Task type"));
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}
function setup(idea = "Plan release, do not execute") {
  const onStart = vi.fn();
  const view = renderWithProviders(
    <NewPiSessionModeDialog workspace={workspace} onStart={onStart} onCancel={() => undefined} />,
  );
  fireEvent.change(screen.getByLabelText("Rough idea"), {
    target: { value: idea },
  });
  return { ...view, onStart };
}
beforeEach(() => {
  localStorage.clear();
  installScrollIntoViewMock();
  vi.mocked(listEpicTaskTemplates)
    .mockReset()
    .mockImplementation(async (_root, id) => (id === "E0005" ? loaded : empty));
});

describe("epic-local task picker", () => {
  it.each(["", " \n "])("launches blank custom input %j with optional guidance", async (idea) => {
    const { onStart } = setup(idea);
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    type();
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue(idea);
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveAttribute(
      "placeholder",
      "Add details, or leave blank to start from the template…",
    );
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        guidedCreateTaskIntake: expect.objectContaining({
          idea,
          category: template.id,
          epicTemplate: template,
          autostartImplementation: false,
        }),
      }),
    );
  });

  it("restores every built-in input requirement without deleting extra text", async () => {
    setup("");
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    for (const category of [
      "General task",
      "friction scan",
      "increase test coverage",
      "improve code abstraction/refactoring",
      "improve documentation",
    ]) {
      type();
      expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
      type(category);
      expect(screen.getByLabelText("Rough idea")).toHaveValue("");
      expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    }
    fireEvent.change(screen.getByLabelText("Rough idea"), {
      target: { value: "Keep these details" },
    });
    type();
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue("Keep these details");
    type("General task");
    expect(screen.getByLabelText("Rough idea")).toHaveValue("Keep these details");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
  });

  it.each(["E0006 — empty", "New epic — clarify with AI"])(
    "invalidates blank template context when target becomes %s",
    async (target) => {
      const { onStart } = setup("");
      epic();
      await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
      type();
      epic(target);
      expect(screen.getByLabelText("Rough idea")).toHaveValue("");
      expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
      expect(screen.getByLabelText("Task type")).toHaveValue(
        "Unavailable epic template — choose a task type",
      );
      expect(onStart).not.toHaveBeenCalled();
    },
  );

  it("adds the pilot after unchanged built-ins and launches its exact snapshot without consent", async () => {
    const { onStart } = setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    fireEvent.click(screen.getByLabelText("Task type"));
    expect(screen.getAllByRole("option")).toHaveLength(6);
    for (const label of [
      "General task",
      "friction scan",
      "increase test coverage",
      "improve code abstraction/refactoring",
      "improve documentation",
      "Full release of Pivan",
    ]) {
      expect(screen.getByRole("option", { name: new RegExp(label) })).toBeInTheDocument();
    }
    fireEvent.click(screen.getByRole("option", { name: /Full release of Pivan/ }));
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        guidedCreateTaskIntake: expect.objectContaining({
          category: template.id,
          epicTemplate: template,
          autostartImplementation: false,
        }),
      }),
    );
  });

  it("tints only loaded rows by identity, preserving filtering, selection and adjacent pickers", async () => {
    const collision = { ...template, name: "improve documentation" };
    vi.mocked(listEpicTaskTemplates).mockResolvedValueOnce({
      templates: [collision],
      diagnostics: [],
    });
    setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    const input = screen.getByLabelText("Task type");
    const inputClass = input.className;
    fireEvent.click(input);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(6);
    for (const option of options.slice(0, 5)) {
      expect(option).not.toHaveClass("guided-create-epic-template-option");
    }
    expect(options[5]).toHaveClass("guided-create-epic-template-option");
    expect(options[5]).not.toHaveClass("selected", "active");
    fireEvent.change(input, { target: { value: "improve documentation" } });
    const filtered = screen.getAllByRole("option");
    expect(filtered).toHaveLength(2);
    expect(filtered[0]).not.toHaveClass("guided-create-epic-template-option");
    expect(filtered[1]).toHaveClass("guided-create-epic-template-option");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(filtered[1]).toHaveClass("active");
    expect(input).toHaveAttribute("aria-activedescendant", filtered[1].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue(collision.name);
    expect(input.className).toBe(inputClass);
    expect(screen.getByText(collision.description)).toBeInTheDocument();

    fireEvent.click(input);
    const selected = screen.getAllByRole("option")[5];
    expect(selected).toHaveClass("guided-create-epic-template-option", "selected", "active");
    expect(selected).toHaveAttribute("aria-selected", "true");
    fireEvent.mouseEnter(screen.getAllByRole("option")[0]);
    expect(selected).not.toHaveClass("active");
    fireEvent.click(selected);
    expect(input.className).toBe(inputClass);

    fireEvent.click(screen.getByLabelText("Epic"));
    for (const option of screen.getAllByRole("option")) {
      expect(option).not.toHaveClass("guided-create-epic-template-option");
    }
    fireEvent.click(screen.getByRole("option", { name: "New epic — clarify with AI" }));
    fireEvent.click(input);
    for (const option of screen.getAllByRole("option")) {
      expect(option).not.toHaveClass("guided-create-epic-template-option");
    }
  });

  it("invalidates custom selection on epic/new-epic changes, preserving built-ins and friction", async () => {
    setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type();
    epic("E0006 — empty");
    expect(screen.getByLabelText("Task type")).toHaveValue(
      "Unavailable epic template — choose a task type",
    );
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    fireEvent.click(screen.getByLabelText("Task type"));
    expect(screen.getAllByRole("option")).toHaveLength(5);
    fireEvent.click(screen.getByRole("option", { name: /friction scan/ }));
    expect(screen.getByLabelText("Recent AI session lookback")).toHaveValue("10");
    epic("New epic — clarify with AI");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    expect(listEpicTaskTemplates).toHaveBeenCalledTimes(2);
  });

  it("ignores a late response from the previous epic", async () => {
    let resolve!: (catalog: EpicTaskTemplateCatalog) => void;
    vi.mocked(listEpicTaskTemplates).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    setup();
    epic();
    expect(screen.getByText("Loading epic task templates…")).toBeInTheDocument();
    epic("E0006 — empty");
    await act(async () => resolve(loaded));
    fireEvent.click(screen.getByLabelText("Task type"));
    expect(screen.queryByRole("option", { name: /Full release/ })).toBeNull();
  });

  it("shows diagnostics and native errors without removing built-ins", async () => {
    vi.mocked(listEpicTaskTemplates).mockResolvedValueOnce({
      ...loaded,
      diagnostics: [{ relativePath: "task-templates/bad.md", message: "Missing name" }],
    });
    setup();
    epic();
    expect(await screen.findByText("task-templates/bad.md: Missing name")).toBeInTheDocument();
    vi.mocked(listEpicTaskTemplates).mockRejectedValueOnce(new Error("Permission denied"));
    epic("E0006 — empty");
    expect(
      await screen.findByText(/Epic templates unavailable:.*Permission denied/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    type("General task");
  });

  it("reloads after reopening and does not retain removed templates", async () => {
    const view = setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type();
    view.rerender(<></>);
    vi.mocked(listEpicTaskTemplates).mockResolvedValueOnce(empty);
    view.rerender(
      <NewPiSessionModeDialog workspace={workspace} onStart={vi.fn()} onCancel={() => undefined} />,
    );
    await waitFor(() => expect(listEpicTaskTemplates).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    fireEvent.click(screen.getByLabelText("Task type"));
    expect(screen.queryByRole("option", { name: /Full release/ })).toBeNull();
  });

  it("does not reuse a selection or late result for the same epic in another workspace", async () => {
    const view = setup("");
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type();
    view.rerender(
      <NewPiSessionModeDialog
        workspace={{ ...workspace, root: "/other" }}
        onStart={view.onStart}
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(screen.getByLabelText("Task type")).toHaveValue(
      "Unavailable epic template — choose a task type",
    );
    expect(view.onStart).not.toHaveBeenCalled();
  });
});
