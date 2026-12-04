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
const builtInLabels = [
  "General task",
  "Friction scan",
  "Improve code abstraction/refactoring",
  "Improve documentation",
  "Improve architectural guardrails",
  "Optimize CI",
  "Remove dormant code",
  "Dependency audit",
];
function epic(name = "E0005 — pivan") {
  fireEvent.click(screen.getByLabelText("Epic"));
  fireEvent.click(screen.getByRole("option", { name }));
}
function type(name = "Full release of Pivan") {
  fireEvent.click(screen.getByLabelText("Task type"));
  fireEvent.click(screen.getByRole("option", { name: new RegExp(name) }));
}
function setup() {
  const onStart = vi.fn();
  const view = renderWithProviders(
    <NewPiSessionModeDialog workspace={workspace} onStart={onStart} onCancel={() => undefined} />,
  );
  fireEvent.change(screen.getByLabelText("Rough idea"), {
    target: { value: "Plan release, do not execute" },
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
  it("allows blank/whitespace template intake only after explicit Proceed, without autostart", async () => {
    const { onStart } = setup();
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: " \n " } });
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type();
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue(" \n ");
    expect(screen.getByText(/Selection is not implementation consent/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Rough idea (optional)"), { target: { value: "" } });
    const proceed = screen.getByRole("button", { name: "Proceed" });
    fireEvent.click(proceed);
    expect(proceed).toBeDisabled();
    fireEvent.click(proceed);
    expect(onStart).toHaveBeenCalledOnce();
    expect(onStart).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "create-task",
        guidedCreateTaskIntake: expect.objectContaining({
          idea: "",
          epicTemplate: template,
          autostartImplementation: false,
        }),
      }),
    );
  });

  it("recalculates blank eligibility without losing additional text on category changes", async () => {
    const { onStart } = setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type();
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue(
      "Plan release, do not execute",
    );
    type("General task");
    expect(screen.getByLabelText("Rough idea")).toHaveValue("Plan release, do not execute");
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "" } });
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    type();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    epic("E0006 — empty");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(screen.queryByLabelText("Rough idea (optional)")).toBeNull();
    expect(onStart).not.toHaveBeenCalled();
  });

  it("updates built-in optionality across task types and epic targets without losing the draft", async () => {
    const { onStart } = setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type("Remove dormant code");
    const optionalIdea = screen.getByLabelText("Rough idea (optional)");
    expect(optionalIdea).toHaveValue("Plan release, do not execute");
    expect(optionalIdea).toHaveAttribute("placeholder", "Add a focus area or constraints…");
    expect(screen.getByText("Pi will start from the selected task type.")).toBeInTheDocument();

    epic("New epic — clarify with AI");
    expect(screen.getByLabelText("Rough idea")).toHaveValue("Plan release, do not execute");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    type("General task");
    expect(screen.getByLabelText("Rough idea")).toHaveValue("Plan release, do not execute");
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "" } });

    const proceed = screen.getByRole("button", { name: "Proceed" });
    for (const category of builtInLabels) {
      type(category);
      expect(screen.getByLabelText("Rough idea")).toHaveValue("");
      expect(proceed).toBeDisabled();
    }
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    for (const category of builtInLabels.slice(1)) {
      type(category);
      expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue("");
      expect(proceed).toBeEnabled();
    }
    type("General task");
    expect(screen.getByLabelText("Rough idea")).toHaveValue("");
    expect(proceed).toBeDisabled();
    expect(onStart).not.toHaveBeenCalled();
  });

  it("cancels template-only intake without a launch", async () => {
    const onStart = vi.fn();
    const onCancel = vi.fn();
    renderWithProviders(
      <NewPiSessionModeDialog workspace={workspace} onStart={onStart} onCancel={onCancel} />,
    );
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    type();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onStart).not.toHaveBeenCalled();
  });

  it("adds the pilot after unchanged built-ins and launches its exact snapshot without consent", async () => {
    const { onStart } = setup();
    epic();
    await waitFor(() => expect(screen.queryByText("Loading epic task templates…")).toBeNull());
    fireEvent.click(screen.getByLabelText("Task type"));
    expect(screen.getAllByRole("option")).toHaveLength(builtInLabels.length + 1);
    for (const label of [...builtInLabels, "Full release of Pivan"]) {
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
    const collision = { ...template, name: "Improve documentation" };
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
    expect(options).toHaveLength(builtInLabels.length + 1);
    for (const option of options.slice(0, builtInLabels.length)) {
      expect(option).not.toHaveClass("guided-create-epic-template-option");
    }
    expect(options[builtInLabels.length]).toHaveClass("guided-create-epic-template-option");
    expect(options[builtInLabels.length]).not.toHaveClass("selected", "active");
    fireEvent.change(input, { target: { value: "Improve documentation" } });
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
    const selected = screen.getAllByRole("option")[builtInLabels.length];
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
    expect(screen.getAllByRole("option")).toHaveLength(builtInLabels.length);
    fireEvent.click(screen.getByRole("option", { name: /Friction scan/ }));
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
    const view = setup();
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
