import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, screen, waitFor } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import {
  activityLoaded,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { piRpcHydrateActivityEntry, piRpcLoadSessionActivity } from "../services/piRpc";
import { createTestStore } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

vi.mock("../features/cockpit/hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: () => null,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));
vi.mock("../services/piRpc", async (original) => ({
  ...(await original<typeof import("../services/piRpc")>()),
  piRpcLoadSessionActivity: vi.fn(),
  piRpcHydrateActivityEntry: vi.fn(),
}));

const path = "/synthetic/a.jsonl";
const useRef = { sessionPath: path, lineNumber: 3, toolUseId: "t1" };
const resultRef = { sessionPath: path, lineNumber: 4, toolUseId: "t1" };
const fullInput = {
  type: "tool-use" as const,
  id: "t1",
  name: "bash",
  input: { command: "echo full original input" },
  ts: 1,
};
const fullResult = {
  type: "tool-result" as const,
  toolUseId: "t1",
  toolName: "bash",
  content: "full original result beyond the retained preview",
  isError: false,
  ts: 2,
};
const log: PiRpcActivityEntry[] = [
  {
    type: "compact",
    id: "tool-use:t1",
    originalType: "tool-use",
    toolUseId: "t1",
    toolName: "bash",
    title: "bash",
    detail: "echo preview",
    ts: 1,
    hydrateRef: useRef,
  },
  {
    type: "compact",
    id: "tool-result:t1",
    originalType: "tool-result",
    toolUseId: "t1",
    toolName: "bash",
    title: "Result: bash",
    detail: "preview",
    ts: 2,
    hydrateRef: resultRef,
  },
  {
    type: "compact",
    id: "tool-use:unselected",
    originalType: "tool-use",
    toolUseId: "other",
    toolName: "bash",
    title: "bash",
    detail: "other",
    ts: 0,
    hydrateRef: { sessionPath: path, lineNumber: 1, toolUseId: "other" },
  },
];

function renderPane() {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    uiPrefs: {
      ...defaults.uiPrefs,
      cockpitAiSelection: { sessionId: "rpc-1", sessionPath: path, itemId: "tool:t1" },
      cockpitAiActivityEnabledCategories: {
        assistant: false,
        thinking: false,
        operator: false,
      },
      // bash is classified into the "other" tool group (T1830 replaced the single tool category).
      cockpitAiToolGroups: { read: false, write: false, other: true },
    },
    piRpc: {
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activeQuestion: null,
          error: null,
          activityLog: [],
        },
      },
    },
  });
  act(() => {
    store.dispatch(activityLoaded({ sessionId: "rpc-1", entries: log, sessionPath: path }));
  });
  const view = renderWithProviders(
    <PiSessionShellContext.Provider
      value={createPiSessionShellMock({ canOpenPiSession: false }).value}
    >
      <TaskCockpitPane />
    </PiSessionShellContext.Provider>,
    { store },
  );
  return { ...view, store };
}

describe("Cockpit Debug automatic selected originals (actual pane)", () => {
  beforeEach(() => {
    vi.mocked(piRpcLoadSessionActivity).mockReset();
    vi.mocked(piRpcHydrateActivityEntry).mockReset();
    vi.mocked(piRpcHydrateActivityEntry).mockImplementation(async (ref) => ({
      sessionPath: path,
      entry: ref.lineNumber === 3 ? fullInput : fullResult,
    }));
  });

  it("reads nothing while Debug is inactive, then opens both selected tool halves without a click", async () => {
    const { store } = renderPane();
    expect(piRpcHydrateActivityEntry).not.toHaveBeenCalled();
    act(() => {
      store.dispatch(cockpitRailPanelSet("ai"));
    });
    await screen.findByText("full original result beyond the retained preview");
    expect(screen.getAllByText(/full original input/).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
    expect(piRpcHydrateActivityEntry).toHaveBeenCalledTimes(2);
    expect(piRpcHydrateActivityEntry).toHaveBeenCalledWith(useRef, "tool-use");
    expect(piRpcHydrateActivityEntry).toHaveBeenCalledWith(resultRef, "tool-result");
    // No neighbouring-entry prefetch and no history reads for entries that already carry refs.
    expect(piRpcLoadSessionActivity).not.toHaveBeenCalled();
    const state = () => store.getState().piRpc.sessions["rpc-1"].activityLog;
    const unselected = state().find(
      (entry) => entry.type === "compact" && entry.id === "tool-use:unselected",
    );
    expect(unselected).toBeDefined();
    expect(unselected).not.toHaveProperty("hydratedEntry");
    // Leaving Debug releases the only consumer's bodies.
    act(() => {
      store.dispatch(cockpitRailPanelSet("session"));
    });
    await waitFor(() =>
      expect(
        state().filter((entry) => entry.type === "compact" && entry.hydratedEntry),
      ).toHaveLength(0),
    );
  });
});
