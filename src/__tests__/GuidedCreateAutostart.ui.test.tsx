import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DisplayedPiSessionTab } from "../features/session-launch/domain/shellModel";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { listenDutyChanged, readDuty } from "../services/duty";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import { guidedCreateAutostartChosen } from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";
import {
  installScrollIntoViewMock,
  makeEpicSummary,
  makeWorkspaceSummary,
  renderWithProviders,
} from "./test-utils";

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: vi.fn(),
  piRpcListSessionsSnapshot: vi.fn(async () => ({ sessions: [] })),
}));
vi.mock("../services/duty", () => ({ readDuty: vi.fn(), listenDutyChanged: vi.fn() }));
vi.mock("../features/session-launch/adapters/epicTaskTemplates", () => ({
  listEpicTaskTemplates: vi.fn(async () => ({ templates: [], diagnostics: [] })),
}));
const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ id: "E0005", slug: "test" })] });
let dutyChanged: () => void;
beforeEach(() => {
  localStorage.clear();
  installScrollIntoViewMock();
  vi.mocked(readDuty).mockResolvedValue(true);
  vi.mocked(listenDutyChanged).mockImplementation(async (refresh) => {
    dutyChanged = refresh;
    return () => undefined;
  });
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
    models: [{ provider: "fixture", id: "planner", thinkingLevels: ["low", "high"] }],
  });
});
function setup(remembered = false, openTabs?: DisplayedPiSessionTab[]) {
  const store = createTestStore();
  store.dispatch(guidedCreateAutostartChosen(remembered));
  const onStart = vi.fn();
  const onCancel = vi.fn();
  renderWithProviders(
    <NewPiSessionModeDialog
      workspace={workspace}
      openTabs={openTabs}
      onStart={onStart}
      onCancel={onCancel}
    />,
    { store },
  );
  fireEvent.click(screen.getByRole("radio", { name: /Create task/ }));
  fireEvent.click(screen.getByLabelText("Epic"));
  fireEvent.click(screen.getByRole("option", { name: "E0005 — test" }));
  fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "A real task" } });
  return { store, onStart, onCancel };
}
const autostart = { name: "Autostart implementation" };
const planning = () => within(screen.getByRole("group", { name: "Planning session overrides" }));
async function choosePlanner() {
  const button = planning().getByRole("button", { name: "Choose model override" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.click(screen.getByText("fixture/planner"));
}

describe("guided Create launch choices", () => {
  it("shows the model refusal and keeps the draft available to retry", async () => {
    const { onStart } = setup();
    onStart.mockRejectedValueOnce({
      message: "Could not set fixture/planner. Pi: Model not found",
      modelRefused: true,
    });
    await choosePlanner();
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not set fixture/planner. Pi: Model not found",
    );
    expect(screen.getByLabelText("Rough idea")).toHaveValue("A real task");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
  });

  it("submits the planner choice and operator Autostart without changing model defaults", async () => {
    const { onStart, store } = setup();
    fireEvent.click(await screen.findByRole("button", autostart));
    await choosePlanner();
    fireEvent.click(planning().getByRole("button", { name: "Choose thinking override" }));
    fireEvent.click(screen.getByText("low"));
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(onStart.mock.calls[0][0]).toMatchObject({
      overrides: { model: { provider: "fixture", id: "planner" }, thinkingLevel: "low" },
      guidedCreateTaskIntake: { autostartImplementation: true },
    });
    expect(store.getState().uiPrefs.aiSessionDefaults).toEqual({
      planner: { model: null, thinking: null },
      implementation: { model: null, thinking: null },
      epic: { model: null, thinking: null },
    });
  });

  it("hides Autostart when Duty turns off and keeps the remembered choice", async () => {
    const { onStart, store } = setup(true);
    expect(await screen.findByRole("button", autostart)).toHaveAttribute("aria-pressed", "true");
    vi.mocked(readDuty).mockResolvedValue(false);
    await act(async () => dutyChanged());
    expect(screen.queryByRole("button", autostart)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(onStart.mock.calls[0][0].guidedCreateTaskIntake.autostartImplementation).toBe(false);
    expect(store.getState().uiPrefs.guidedCreateAutostart).toBe(true);
  });

  it.each([
    ["Release assistant", "assistant"],
    ["Duty session", "duty"],
  ])(
    "offers only open assistants of the selected epic and enables Autostart for %s with Duty off",
    async (label, sessionId) => {
      vi.mocked(readDuty).mockResolvedValue(false);
      const assistant = {
        sessionId: "assistant",
        cockpitSessionId: 1,
        displayRole: "epic",
        groupId: "E0005",
        label: "Release assistant",
      } as const;
      const { onStart } = setup(true, [
        assistant,
        {
          ...assistant,
          sessionId: "other",
          cockpitSessionId: 2,
          groupId: "E0006",
          label: "Other assistant",
        },
        { ...assistant, sessionId: "pending", cockpitSessionId: null, label: "Pending assistant" },
        {
          ...assistant,
          sessionId: "duty",
          cockpitSessionId: 3,
          displayRole: "duty",
          label: "Duty session",
        },
      ]);
      const picker = screen.getByRole("combobox", { name: "Looked after by" });
      expect(picker).toHaveValue("Duty (off)");
      expect(screen.queryByRole("button", autostart)).toBeNull();
      fireEvent.click(picker);
      expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
        "Duty (off)",
        "Release assistant",
        "Duty session",
      ]);
      fireEvent.click(screen.getByRole("option", { name: label }));
      expect(await screen.findByRole("button", autostart)).toHaveAttribute("aria-pressed", "true");
      fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      expect(onStart.mock.calls[0][0].guidedCreateTaskIntake).toMatchObject({
        assistantId: sessionId,
        autostartImplementation: true,
      });
    },
  );

  it("Escape dismisses the planning picker before the parent dialog", async () => {
    const { onCancel } = setup();
    await choosePlanner();
    fireEvent.click(planning().getByRole("button", { name: "Choose thinking override" }));
    fireEvent.keyDown(screen.getByRole("textbox", { name: /Filter Choose .* thinking/ }), {
      key: "Escape",
    });
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: /Choose .* thinking/ })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
