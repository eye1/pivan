import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { aiSessionDefaultChanged, newSessionEpicChosen } from "../store/slices/uiPrefsSlice";
import { piRpcListSessionsSnapshot } from "../services/piRpc";
import { selectionSlice } from "../features/workspace/state/selectionSlice";
import { workspaceLoaded, summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import type { WorkspaceSummary } from "../types";
import { createTestStore } from "./factories/store";
import {
  installScrollIntoViewMock,
  makeEpicSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";

vi.mock("../services/piRpc", () => ({
  piRpcListSessionsSnapshot: vi.fn().mockResolvedValue({ sessions: [] }),
  piRpcGetAvailableModelsSnapshot: vi.fn().mockResolvedValue({ models: [] }),
}));

vi.mock("../features/session-launch/adapters/epicTaskTemplates", () => ({
  listEpicTaskTemplates: vi.fn().mockResolvedValue({ templates: [], diagnostics: [] }),
}));

const workspaceA = makeWorkspaceSummary({
  root: "/workspace-a",
  epics: [
    makeEpicSummary({ id: "E0001", slug: "first", path: "/workspace-a/epics/E0001-first" }),
    makeEpicSummary({ id: "E0002", slug: "second", path: "/workspace-a/epics/E0002-second" }),
  ],
});
const workspaceB = makeWorkspaceSummary({
  root: "/workspace-b",
  epics: workspaceA.epics.map((epic) => ({
    ...epic,
    path: epic.path.replace("workspace-a", "workspace-b"),
  })),
});

beforeEach(() => {
  localStorage.clear();
  installScrollIntoViewMock();
  vi.mocked(piRpcListSessionsSnapshot).mockClear();
});

function chooseEpic(label: string) {
  fireEvent.click(screen.getByLabelText("Epic"));
  fireEvent.click(screen.getByRole("option", { name: label }));
}

function switchMode(mode: "Create task" | "Epic assistant") {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(mode) }));
}

function setup(workspace: WorkspaceSummary | null = workspaceA) {
  const store = createTestStore();
  const onStart = vi.fn();
  const onCancel = vi.fn(() => view.rerender(<></>));
  const dialog = (summary = workspace) => (
    <NewPiSessionModeDialog workspace={summary} onStart={onStart} onCancel={onCancel} />
  );
  const view = renderWithProviders(dialog(), { store });
  return { ...view, store, onStart, onCancel, dialog };
}

describe("New AI Session epic memory", () => {
  it("opens on Epic assistant with no epic yet, in the agreed order, on every open", async () => {
    const { dialog, onStart, rerender } = setup();
    const root = screen.getByRole("dialog", { name: "New AI Session" });
    const footer = root.lastElementChild!;
    expect(screen.getAllByRole("radio").map((radio) => radio.getAttribute("value"))).toEqual([
      "epic-assistant",
      "create-task",
      "resume",
      "plain",
    ]);
    expect(screen.getByLabelText(/Epic assistant/)).toBeChecked();
    expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
    expect(screen.getByRole("button", { name: "Start epic assistant" })).toBeEnabled();
    switchMode("Create task");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(footer).toHaveClass("new-pi-session-mode-actions");
    const toggle = await screen.findByRole("button", { name: "Autostart implementation" });
    expect(footer.querySelectorAll("input, button")).toHaveLength(3);
    expect(footer.firstElementChild).toContainElement(toggle);
    for (const [label, mode] of [
      [/Resume existing session/, "resume"],
      [/Epic assistant/, "epic-assistant"],
      [/Plain session/, "plain"],
    ] as const) {
      const radio = screen.getByRole("radio", { name: label });
      fireEvent.click(radio);
      expect(radio).toBeChecked();
      expect(root).toHaveAttribute("data-mode", mode);
      expect(screen.queryByRole("button", { name: "Autostart implementation" })).toBeNull();
      expect(root.lastElementChild).toHaveClass("new-pi-session-mode-actions");
    }
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(dialog());
    expect(screen.getByLabelText(/Epic assistant/)).toBeChecked();
    expect(onStart).not.toHaveBeenCalled();
  });

  it("shows the launch group’s defaults in each fresh mode", async () => {
    const { store } = setup();
    const model = () => screen.getByRole("button", { name: /Choose model override/ });
    const thinking = () => screen.getByRole("button", { name: /Choose thinking override/ });
    const expectDefaults = (modelValue: string, thinkingValue: string) => {
      expect(model()).toHaveTextContent(`Default: ${modelValue}`);
      expect(thinking()).toHaveTextContent(`Default: ${thinkingValue}`);
    };
    expectDefaults("Pi chooses", "Pi chooses");
    act(() => {
      store.dispatch(
        aiSessionDefaultChanged({
          role: "epic",
          field: "model",
          value: { provider: "fixture", id: "assistant" },
        }),
      );
      store.dispatch(aiSessionDefaultChanged({ role: "epic", field: "thinking", value: "high" }));
      store.dispatch(
        aiSessionDefaultChanged({
          role: "planner",
          field: "model",
          value: { provider: "fixture", id: "planner" },
        }),
      );
      store.dispatch(aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "low" }));
    });
    expectDefaults("fixture/assistant", "high");
    chooseEpic("E0001 — first");
    expectDefaults("fixture/assistant", "high");
    switchMode("Create task");
    expectDefaults("fixture/planner", "low");
    fireEvent.click(screen.getByRole("radio", { name: /Plain session/ }));
    expectDefaults("fixture/planner", "low");
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    await screen.findByText("No E0001 sessions are available to resume.");
    expect(screen.queryByRole("button", { name: /Choose model override/ })).toBeNull();
  });

  it("keeps a plain name draft inside the current dialog and out of Create and Resume", async () => {
    const { dialog, onStart, rerender } = setup();
    const nameField = () => screen.queryByRole("textbox", { name: "Name (optional)" });
    const choosePlain = () => fireEvent.click(screen.getByRole("radio", { name: /Plain session/ }));
    choosePlain();
    expect(nameField()).toHaveValue("");
    expect(nameField()).toHaveAttribute("autocapitalize", "off");
    fireEvent.change(nameField()!, { target: { value: "Release prep" } });
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    expect(nameField()).not.toBeInTheDocument();
    await screen.findByText("No recent AI sessions are available to resume.");
    choosePlain();
    expect(nameField()).toHaveValue("Release prep");
    switchMode("Create task");
    expect(nameField()).not.toBeInTheDocument();
    chooseEpic("E0001 — first");
    fireEvent.change(screen.getByRole("textbox", { name: "Rough idea" }), {
      target: { value: "Independent task" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onStart).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ mode: "create-task", sessionName: undefined }),
    );
    rerender(<></>);
    rerender(dialog());
    choosePlain();
    expect(nameField()).toHaveValue("");
    fireEvent.change(nameField()!, { target: { value: "Notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Start plain session" }));
    expect(onStart).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "plain", sessionName: "Notes" }),
    );
  });

  it("filters intake options, keeps the capped field order and submits the literal brief", async () => {
    const { onStart } = setup(
      makeWorkspaceSummary({
        epics: [
          makeEpicSummary({ id: "E0002", slug: "cli-harness", statusText: "✅ Done" }),
          makeEpicSummary({ id: "E0010", slug: "recent-operator-flow" }),
          makeEpicSummary({ id: "E0007", slug: "repohub-gui" }),
        ],
      }),
    );
    switchMode("Create task");
    const category = screen.getByRole("combobox", { name: "Task type" });
    const epic = screen.getByRole("combobox", { name: "Epic" });
    const idea = screen.getByRole("textbox", { name: "Rough idea" });
    const proceed = screen.getByRole("button", { name: "Proceed" });
    expect(category).toHaveValue("General task (no template)");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("group", { name: "Planning session overrides" })).toBeVisible();
    const help = document.querySelector(".guided-create-task-category-help")!;
    fireEvent.click(category);
    fireEvent.change(category, { target: { value: "zzzz" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(category).toHaveValue("zzzz");
    for (const [query, label, description] of [
      ["documentation", "Improve documentation", "Shrink documentation within size limits"],
      ["optimize", "Optimize CI", "Choose one evidence-led CI investment"],
      ["dormant", "Remove dormant code", "Find unused code, tools and CI jobs worth deleting."],
    ]) {
      fireEvent.change(category, { target: { value: query } });
      const option = screen.getByRole("option", { name: label });
      expect(screen.getAllByRole("option")).toEqual([option]);
      fireEvent.click(option);
      expect(category).toHaveValue(label);
      expect(help).toHaveTextContent(description);
      expect(proceed).toBeDisabled();
      expect(screen.queryByRole("listbox")).toBeNull();
      fireEvent.click(category);
    }
    fireEvent.click(epic);
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "E0010 — recent-operator-flow",
      "E0007 — repohub-gui",
      "E0002 — cli-harness",
    ]);
    fireEvent.change(epic, { target: { value: "missing" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(proceed).toBeDisabled();
    fireEvent.change(epic, { target: { value: "repohub" } });
    fireEvent.click(screen.getByRole("option", { name: "E0007 — repohub-gui" }));
    fireEvent.click(category);
    fireEvent.click(screen.getByRole("option", { name: "Optimize CI" }));
    const fields = [epic, category, help, idea];
    fields.slice(1).forEach((field, index) => {
      expect(
        fields[index].compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
    const authored = "Clarify unified Create task intake.\nAdd enough detail to grow.";
    const style = window.getComputedStyle;
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const result = style(element);
      if (element === idea) Object.defineProperty(result, "maxHeight", { value: "180px" });
      return result;
    });
    Object.defineProperty(idea, "scrollHeight", { configurable: true, value: 240 });
    try {
      fireEvent.change(idea, { target: { value: authored } });
      await waitFor(() => expect(idea).toHaveStyle({ height: "180px", overflowY: "auto" }));
    } finally {
      styles.mockRestore();
    }
    fireEvent.click(proceed);
    expect(screen.getByLabelText("Rough idea (optional)")).toHaveValue(authored);
    expect(onStart).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mode: "create-task",
        guidedCreateTaskIntake: expect.objectContaining({
          epicId: "E0007",
          category: "optimize-ci",
          idea: authored,
        }),
      }),
    );
  });

  it("selects Epic retrospective by keyboard and launches a blank review only for an existing epic", () => {
    const { onStart } = setup();
    switchMode("Create task");
    const category = screen.getByRole("combobox", { name: "Task type" });
    fireEvent.click(category);
    fireEvent.change(category, { target: { value: "epic-retro" } });
    expect(screen.getByRole("option", { name: "Epic retrospective" })).toBeVisible();
    fireEvent.keyDown(category, { key: "ArrowDown" });
    fireEvent.keyDown(category, { key: "Enter" });
    expect(category).toHaveValue("Epic retrospective");
    const proceed = screen.getByRole("button", { name: "Proceed" });
    expect(proceed).toBeDisabled();
    expect(screen.getByText("Select an existing epic.")).toBeVisible();
    chooseEpic("E0002 — second");
    expect(screen.getByRole("textbox", { name: "Rough idea (optional)" })).toHaveValue("");
    expect(screen.getByText("Follow-up tickets require your agreement.")).toBeVisible();
    fireEvent.click(proceed);
    expect(onStart).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        guidedCreateTaskIntake: expect.objectContaining({
          category: "epic-retrospective",
          idea: "",
          epicId: "E0002",
        }),
      }),
    );
  });

  it("defaults Resume to the remembered epic and keeps choosing All local to Resume", async () => {
    const { store, onStart, onCancel } = setup();
    chooseEpic("E0002 — second");
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    await waitFor(() =>
      expect(piRpcListSessionsSnapshot).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({
          workspaceRoot: workspaceA.root,
          epicFilter: { kind: "epic", epicId: "E0002" },
        }),
      ),
    );
    const chooser = screen.getByLabelText("Epic");
    fireEvent.click(chooser);
    expect(chooser).toHaveAttribute("placeholder", "Search by epic ID, slug or All…");
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "All",
      "E0002 — second",
      "E0001 — first",
    ]);
    fireEvent.keyDown(chooser, { key: "Escape" });
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.click(chooser);
    fireEvent.change(chooser, { target: { value: "all" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.click(screen.getByRole("option", { name: "All" }));
    expect(screen.getByLabelText("Search all local sessions")).toBeEnabled();
    await waitFor(() =>
      expect(piRpcListSessionsSnapshot).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ workspaceRoot: workspaceA.root, epicFilter: { kind: "all" } }),
      ),
    );
    expect(store.getState().uiPrefs.newSessionEpic?.epicId).toBe("E0002");
    switchMode("Create task");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    expect(onStart).not.toHaveBeenCalled();
  });

  it("falls back to the single All option when the remembered epic disappears", async () => {
    const { dialog, rerender } = setup();
    chooseEpic("E0001 — first");
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    rerender(dialog({ ...workspaceA, epics: [] }));
    const chooser = screen.getByLabelText("Epic");
    expect(chooser).toHaveValue("All");
    fireEvent.click(chooser);
    expect(screen.getAllByRole("option")).toEqual([screen.getByRole("option", { name: "All" })]);
    await screen.findByText("No recent AI sessions are available to resume.");
  });

  it("disables footer autostart without a workspace", () => {
    setup(null);
    switchMode("Create task");
    expect(screen.getByRole("button", { name: "Autostart implementation" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
  });

  it("disables footer controls during startup and restores them below a start error", async () => {
    const { onStart } = setup();
    switchMode("Create task");
    switchMode("Create task");
    let rejectStart!: (reason: Error) => void;
    onStart.mockImplementation(
      () =>
        new Promise<void>((_, reject) => {
          rejectStart = reject;
        }),
    );
    chooseEpic("E0001 — first");
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "Footer smoke" } });
    const checkbox = await screen.findByRole("button", { name: "Autostart implementation" });
    const cancel = screen.getByRole("button", { name: "Cancel" });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(checkbox).toBeDisabled();
    expect(cancel).toBeDisabled();
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    expect(onStart.mock.calls[0][0].guidedCreateTaskIntake.autostartImplementation).toBe(false);

    await act(async () => rejectStart(new Error("Safe test startup failure")));
    const error = screen.getByRole("alert");
    const footer = checkbox.closest(".new-pi-session-mode-actions");
    expect(error).toHaveTextContent("Safe test startup failure");
    expect(error.nextElementSibling).toBe(footer);
    expect(screen.getByRole("dialog").lastElementChild).toBe(footer);
    expect(checkbox).toBeEnabled();
    expect(cancel).toBeEnabled();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
  });

  it("shares Create autostart globally, captures it, and restores it in a fresh store", async () => {
    const { rerender, dialog, onStart } = setup();
    switchMode("Create task");
    const toggle = () => screen.findByRole("button", { name: "Autostart implementation" });
    expect(await toggle()).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(await toggle());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    rerender(dialog());
    switchMode("Create task");
    expect(await toggle()).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem("pivan.guided-create-autostart")).toBe("true");
    expect(createTestStore().getState().uiPrefs.guidedCreateAutostart).toBe(true);
    expect(onStart).not.toHaveBeenCalled();
    rerender(dialog(workspaceB));
    expect(await toggle()).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(await toggle());
    rerender(dialog(workspaceA));
    expect(await toggle()).toHaveAttribute("aria-pressed", "false");
    expect(createTestStore().getState().uiPrefs.guidedCreateAutostart).toBe(false);
    fireEvent.click(await toggle());
    switchMode("Epic assistant");
    expect(screen.queryByRole("button", { name: "Autostart implementation" })).toBeNull();
    switchMode("Create task");
    chooseEpic("E0001 — first");
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "Background work" } });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalled());
    expect(onStart.mock.calls[0][0].guidedCreateTaskIntake.autostartImplementation).toBe(true);
    expect(createTestStore().getState().uiPrefs.guidedCreateAutostart).toBe(true);
  });
  it.each(["Cancel", "Escape"])(
    "persists autostart immediately across %s dismissal",
    async (close) => {
      const { rerender, dialog, onStart } = setup();
      switchMode("Create task");
      fireEvent.click(await screen.findByRole("button", { name: "Autostart implementation" }));
      if (close === "Cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      else fireEvent.keyDown(window, { key: "Escape" });
      rerender(dialog());
      switchMode("Create task");
      expect(
        await screen.findByRole("button", { name: "Autostart implementation" }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(createTestStore().getState().uiPrefs.guidedCreateAutostart).toBe(true);
      expect(onStart).not.toHaveBeenCalled();
    },
  );

  it("starts blank in both modes regardless of global selection and shares explicit choices", async () => {
    const { store, onStart } = setup();
    switchMode("Create task");
    act(() => store.dispatch(selectionSlice.actions.epicSelected("E0002")));
    expect(screen.getByLabelText("Epic")).toHaveValue("None");
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
    switchMode("Create task");
    chooseEpic("E0001 — first");
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0001 — first");
    chooseEpic("E0002 — second");
    switchMode("Create task");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "Remember epic" } });
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() =>
      expect(onStart).toHaveBeenCalledWith(
        expect.objectContaining({
          guidedCreateTaskIntake: expect.objectContaining({
            epicId: "E0002",
          }),
        }),
      ),
    );
    expect(store.getState().selection.epicId).toBe("E0002");
  });

  it.each(["Cancel", "Escape"])(
    "remembers immediately across %s and remount, not filter text",
    (close) => {
      const { rerender, dialog, onCancel, store } = setup();
      chooseEpic("E0001 — first");
      fireEvent.click(screen.getByLabelText("Epic"));
      fireEvent.change(screen.getByLabelText("Epic"), { target: { value: "no match" } });
      fireEvent.keyDown(screen.getByLabelText("Epic"), { key: "Escape" });
      expect(onCancel).not.toHaveBeenCalled();
      if (close === "Cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      else fireEvent.keyDown(window, { key: "Escape" });
      expect(onCancel).toHaveBeenCalledTimes(1);
      rerender(dialog());
      expect(screen.getByLabelText("Epic")).toHaveValue("E0001 — first");
      expect(store.getState().selection.epicId).toBeNull();
    },
  );

  it.each([false, true])("retains choice after launch (failed: %s) and reopen", async (failed) => {
    const { onStart, rerender, dialog } = setup();
    onStart.mockImplementation(() =>
      failed ? Promise.reject(new Error("launch failed")) : Promise.resolve(),
    );
    switchMode("Epic assistant");
    chooseEpic("E0002 — second");
    fireEvent.click(screen.getByRole("button", { name: "Start epic assistant" }));
    await waitFor(() =>
      expect(onStart).toHaveBeenCalledWith(expect.objectContaining({ epic: workspaceA.epics[1] })),
    );
    if (failed) expect(await screen.findByText("launch failed")).toBeInTheDocument();
    rerender(<></>);
    rerender(dialog());
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
  });

  it.each([false, true])(
    "permanently resets A → B → A while closed (B choice: %s)",
    (chooseInB) => {
      const { rerender, dialog, store } = setup();
      act(() => store.dispatch(workspaceLoaded(workspaceA)));
      chooseEpic("E0001 — first");
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
      act(() => store.dispatch(workspaceLoaded(workspaceB)));
      expect(store.getState().uiPrefs.newSessionEpic).toBeNull();
      expect(localStorage.getItem("pivan.new-session-epic")).toBeNull();
      rerender(dialog(workspaceB));
      expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
      if (chooseInB) chooseEpic("E0002 — second");
      rerender(<></>);
      act(() => store.dispatch(workspaceLoaded(workspaceA)));
      rerender(dialog(workspaceA));
      expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
      expect(createTestStore().getState().uiPrefs.newSessionEpic).toBeNull();
    },
  );

  it("restores both modes in a fresh store without activating global selection", () => {
    const { unmount } = setup();
    switchMode("Epic assistant");
    chooseEpic("E0002 — second");
    unmount();
    const store = createTestStore();
    expect(store.getState().workspace.summary).toBeNull();
    store.dispatch(workspaceLoaded(workspaceA));
    store.dispatch(summaryRefreshed({ ...workspaceA, epics: [...workspaceA.epics] }));
    renderWithProviders(
      <NewPiSessionModeDialog workspace={workspaceA} onStart={vi.fn()} onCancel={vi.fn()} />,
      { store },
    );
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    expect(store.getState().selection.epicId).toBeNull();
    expect(store.getState().selection.taskPath).toBeNull();
  });

  it("projects missing epics to blank and blocks stale payloads as membership changes", () => {
    const { rerender, dialog, onStart } = setup();
    switchMode("Create task");
    chooseEpic("E0002 — second");
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "Valid idea" } });
    rerender(dialog({ ...workspaceA, epics: [workspaceA.epics[0]] }));
    expect(screen.getByLabelText("Epic")).toHaveValue("None");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
    rerender(dialog(null));
    expect(screen.getByRole("button", { name: "Start epic assistant" })).toBeDisabled();
    expect(onStart).not.toHaveBeenCalled();
    rerender(dialog(workspaceA));
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
  });

  it("starts without an epic when asked, leaving the remembered epic alone", async () => {
    const { rerender, dialog, onStart, store } = setup();
    chooseEpic("E0001 — first");
    chooseEpic("No epic yet");
    switchMode("Create task");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0001 — first");
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
    fireEvent.click(screen.getByRole("button", { name: "Start epic assistant" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(onStart.mock.calls[0][0]).toMatchObject({ mode: "epic-assistant", epic: undefined });
    expect(store.getState().uiPrefs.newSessionEpic?.epicId).toBe("E0001");
    rerender(<></>);
    rerender(dialog());
    expect(screen.getByLabelText("Epic")).toHaveValue("E0001 — first");
  });

  it("offers an epic assistant in a workspace with no epics", () => {
    setup({ ...workspaceA, epics: [] });
    expect(screen.getByLabelText("Epic")).toHaveValue("No epic yet");
    expect(screen.getByRole("button", { name: "Start epic assistant" })).toBeEnabled();
    switchMode("Create task");
    expect(screen.getByLabelText("Epic")).toBeDisabled();
  });

  it("remembers an epic chosen in Resume across reopen and a fresh store, and later modes follow it", async () => {
    const { store, rerender, dialog } = setup();
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    chooseEpic("E0002 — second");
    await waitFor(() =>
      expect(piRpcListSessionsSnapshot).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ epicFilter: { kind: "epic", epicId: "E0002" } }),
      ),
    );
    const preference = { workspaceRoot: workspaceA.root, epicId: "E0002" };
    expect(store.getState().uiPrefs.newSessionEpic).toEqual(preference);
    expect(createTestStore().getState().uiPrefs.newSessionEpic).toEqual(preference);
    rerender(<></>);
    rerender(dialog());
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    switchMode("Create task");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
    switchMode("Epic assistant");
    expect(screen.getByLabelText("Epic")).toHaveValue("E0002 — second");
  });

  it("keeps All local to Resume: the remembered epic is unchanged and used on the next open", async () => {
    const { store, rerender, dialog } = setup();
    chooseEpic("E0001 — first");
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    fireEvent.click(screen.getByLabelText("Epic"));
    fireEvent.click(screen.getByRole("option", { name: "All" }));
    await waitFor(() =>
      expect(piRpcListSessionsSnapshot).toHaveBeenCalledWith(
        undefined,
        expect.objectContaining({ epicFilter: { kind: "all" } }),
      ),
    );
    expect(store.getState().uiPrefs.newSessionEpic).toEqual({
      workspaceRoot: workspaceA.root,
      epicId: "E0001",
    });
    rerender(<></>);
    rerender(dialog());
    fireEvent.click(screen.getByRole("radio", { name: /Resume existing session/ }));
    expect(screen.getByLabelText("Epic")).toHaveValue("E0001 — first");
  });

  it("persists only the last choice immediately; invalid writes are ignored", () => {
    const store = createTestStore();
    const write = vi.spyOn(Storage.prototype, "setItem");
    store.dispatch(newSessionEpicChosen({ workspaceRoot: workspaceA.root, epicId: "E0001" }));
    store.dispatch(newSessionEpicChosen({ workspaceRoot: "", epicId: "E0002" }));
    store.dispatch(newSessionEpicChosen({ workspaceRoot: workspaceA.root, epicId: "" }));
    const preference = { workspaceRoot: workspaceA.root, epicId: "E0001" };
    expect(store.getState().uiPrefs.newSessionEpic).toEqual(preference);
    expect(createTestStore().getState().uiPrefs.newSessionEpic).toEqual(preference);
    expect(write).toHaveBeenCalledWith("pivan.new-session-epic", JSON.stringify(preference));
    store.dispatch(newSessionEpicChosen({ workspaceRoot: workspaceB.root, epicId: "E0002" }));
    expect(createTestStore().getState().uiPrefs.newSessionEpic).toEqual({
      workspaceRoot: workspaceB.root,
      epicId: "E0002",
    });
    expect(sessionStorage.getItem("pivan.new-session-epic")).toBeNull();
    write.mockRestore();
  });
});
