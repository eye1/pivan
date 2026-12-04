import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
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
vi.mock("../features/session-launch/adapters/epicTaskTemplates", () => ({
  listEpicTaskTemplates: vi.fn(async () => ({ templates: [], diagnostics: [] })),
}));
const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ id: "E0005", slug: "test" })] });
beforeEach(() => {
  localStorage.clear();
  installScrollIntoViewMock();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockResolvedValue({
    models: [
      { provider: "fixture", id: "planner", thinkingLevels: ["low", "high"] },
      { provider: "fixture", id: "worker", thinkingLevels: ["adaptive", "high"] },
      { provider: "fixture", id: "unknown", reasoning: true },
    ],
  });
});
function setup(frictionScan = false) {
  const store = createTestStore();
  const onStart = vi.fn();
  const onCancel = vi.fn();
  const dialog = () => (
    <NewPiSessionModeDialog workspace={workspace} onStart={onStart} onCancel={onCancel} />
  );
  const view = renderWithProviders(dialog(), { store });
  fireEvent.click(screen.getByLabelText("Epic"));
  fireEvent.click(screen.getByRole("option", { name: "E0005 — test" }));
  if (frictionScan) {
    fireEvent.click(screen.getByLabelText("Task type"));
    fireEvent.click(screen.getByRole("option", { name: "Friction scan" }));
  }
  fireEvent.change(screen.getByLabelText(frictionScan ? "Rough idea (optional)" : "Rough idea"), {
    target: { value: "Separate choices" },
  });
  return { ...view, store, onStart, onCancel, dialog };
}
const group = (name: "Planning session overrides" | "Implementation autostart overrides") =>
  within(screen.getByRole("group", { name }));
async function chooseModel(
  name: "Planning session overrides" | "Implementation autostart overrides",
  model: string,
) {
  await waitFor(() =>
    expect(group(name).getByRole("button", { name: "Choose model override" })).toBeEnabled(),
  );
  fireEvent.click(group(name).getByRole("button", { name: "Choose model override" }));
  fireEvent.click(screen.getByText(`fixture/${model}`));
}
function chooseThinking(
  name: "Planning session overrides" | "Implementation autostart overrides",
  level: string,
) {
  fireEvent.click(group(name).getByRole("button", { name: "Choose thinking override" }));
  fireEvent.click(screen.getByText(level));
}
describe("guided implementation selections", () => {
  it.each([false, true])(
    "submits independent choices without persisting them and resets on a fresh dialog (Friction scan=%s)",
    async (frictionScan) => {
      const { onStart, store, rerender, dialog } = setup(frictionScan);
      expect(
        group("Implementation autostart overrides").getByRole("button", {
          name: "Choose model override",
        }),
      ).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox", { name: "Autostart implementation" }));
      await chooseModel("Planning session overrides", "planner");
      chooseThinking("Planning session overrides", "low");
      await chooseModel("Implementation autostart overrides", "worker");
      chooseThinking("Implementation autostart overrides", "adaptive");
      fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      expect(onStart.mock.calls[0][0]).toMatchObject({
        overrides: { model: { provider: "fixture", id: "planner" }, thinkingLevel: "low" },
        implementationOverrides: {
          model: { provider: "fixture", id: "worker" },
          thinkingLevel: "adaptive",
        },
      });
      expect(store.getState().uiPrefs.defaultPiModel).toBeNull();
      expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
      expect(JSON.stringify(localStorage)).not.toMatch(/worker|planner|adaptive/);
      rerender(<></>);
      rerender(dialog());
      await waitFor(() =>
        expect(
          group("Implementation autostart overrides").getByRole("button", {
            name: "Choose model override",
          }),
        ).toBeEnabled(),
      );
      expect(
        group("Implementation autostart overrides").getByRole("button", {
          name: "Choose model override",
        }),
      ).toHaveTextContent("Use Pi default");
      expect(
        group("Planning session overrides").getByRole("button", { name: "Choose model override" }),
      ).toHaveTextContent("Use Pi default");
    },
  );
  it.each(["Planning session overrides", "Implementation autostart overrides"] as const)(
    "Escape dismisses %s picker, not the parent",
    async (name) => {
      const { onCancel } = setup();
      fireEvent.click(screen.getByRole("checkbox", { name: "Autostart implementation" }));
      await chooseModel(name, name === "Planning session overrides" ? "planner" : "worker");
      fireEvent.click(group(name).getByRole("button", { name: "Choose thinking override" }));
      fireEvent.keyDown(screen.getByRole("textbox", { name: /Filter Choose .* thinking/ }), {
        key: "Escape",
      });
      expect(onCancel).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog", { name: /Choose .* thinking/ })).toBeNull();
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onCancel).toHaveBeenCalledOnce();
    },
  );
  it("clears only implementation thinking when its model changes and omits choices on opt-out", async () => {
    const { onStart } = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Autostart implementation" }));
    await chooseModel("Planning session overrides", "planner");
    chooseThinking("Planning session overrides", "low");
    await chooseModel("Implementation autostart overrides", "worker");
    chooseThinking("Implementation autostart overrides", "adaptive");
    await chooseModel("Implementation autostart overrides", "unknown");
    expect(
      group("Implementation autostart overrides").getByRole("button", {
        name: "Choose thinking override",
      }),
    ).toBeEnabled();
    expect(
      group("Implementation autostart overrides").getByRole("button", {
        name: "Choose thinking override",
      }),
    ).toHaveTextContent("Use Pi default");
    expect(
      group("Implementation autostart overrides").getByText(/Unverified preferences/),
    ).toBeVisible();
    expect(
      group("Planning session overrides").getByRole("button", { name: "Choose thinking override" }),
    ).toHaveTextContent("low");
    fireEvent.click(
      group("Implementation autostart overrides").getByRole("button", { name: "Clear" }),
    );
    expect(
      group("Planning session overrides").getByRole("button", { name: "Choose model override" }),
    ).toHaveTextContent("fixture/planner");
    fireEvent.click(screen.getByRole("checkbox", { name: "Autostart implementation" }));
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(onStart.mock.calls[0][0].implementationOverrides).toBeUndefined();
  });
  it("submits an unverified implementation preference independently of exact planning choices", async () => {
    const { onStart, rerender, dialog, store } = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Autostart implementation" }));
    await chooseModel("Planning session overrides", "planner");
    chooseThinking("Planning session overrides", "low");
    await chooseModel("Implementation autostart overrides", "unknown");
    chooseThinking("Implementation autostart overrides", "high");
    rerender(dialog());
    await act(async () => {});
    expect(
      group("Implementation autostart overrides").getByRole("button", {
        name: "Choose thinking override",
      }),
    ).toHaveTextContent("high");
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(onStart.mock.calls[0][0]).toMatchObject({
      overrides: { model: { provider: "fixture", id: "planner" }, thinkingLevel: "low" },
      implementationOverrides: {
        model: { provider: "fixture", id: "unknown" },
        thinkingLevel: "high",
      },
    });
    expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
  });
  it.each(["loading", "failed"])(
    "permits default-only planning with %s model discovery",
    async (state) => {
      if (state === "loading")
        vi.mocked(piRpcGetAvailableModelsSnapshot).mockReturnValue(new Promise(() => {}));
      else vi.mocked(piRpcGetAvailableModelsSnapshot).mockRejectedValue(new Error("offline"));
      const { onStart, onCancel } = setup();
      fireEvent.click(screen.getByRole("checkbox", { name: "Autostart implementation" }));
      await act(async () => {});
      expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
      fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
      await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
      expect(onStart.mock.calls[0][0].implementationOverrides).toBeUndefined();
      expect(onCancel).not.toHaveBeenCalled();
    },
  );
});
