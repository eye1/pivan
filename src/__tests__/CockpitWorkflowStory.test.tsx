import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import {
  processTaskActivatedForLivePiRpcSession,
  refreshCockpitContentForTouchedFiles,
  processPiRpcFileEdited,
} from "../store/thunks/harnessThunks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { cockpitAiMessageInspected, cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { sessionConnecting, textReceived } from "../features/session-interaction/state/piRpcSlice";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

const services = vi.hoisted(() => ({
  scan: vi.fn(),
  read: vi.fn(),
  context: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => services.scan(),
  readWorkspaceFile: (path: string) => services.read(path),
}));
vi.mock("../services/piRpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/piRpc")>()),
  piRpcUpdateSessionShellContext: (...args: unknown[]) => services.context(...args),
}));
// The native session portal is outside this artifact/inspection story. Its DOM
// identity remains real and kept mounted; no Cockpit policy/parser/selector is doubled.
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => (
    <details data-testid="session-dock">
      <summary>Session disclosure</summary>Retained session
    </details>
  ),
}));

const first = "/ws/epics/E0001-example/T0001-first";
const second = "/ws/epics/E0001-example/T0002-second";
const workspace = makeWorkspaceSummary({
  root: "/ws",
  epics: [
    {
      id: "E0001",
      slug: "example",
      path: "/ws/epics/E0001-example",
      statusText: "In progress",
      tasks: [first, second].map((path, index) => ({
        id: index ? "T0002" : "T0001",
        slug: index ? "second" : "first",
        path,
        hasChecklist: true,
        statusText: "In progress",
        progressText: "10%",
        progressPercent: 10,
        lock: null,
      })),
    },
  ],
});

function selectTab(name: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
}

describe("connected Cockpit assignment, artifacts and inspection", () => {
  it("preserves ownership, read-only fallback, pins and the hidden dock across late reads and a task/session switch", async () => {
    services.scan.mockResolvedValue(workspace);
    services.read.mockImplementation(async (path: string) => {
      if (
        path.endsWith("friction.md") ||
        (path.startsWith(second) && path.endsWith("tech-spec.md"))
      )
        throw new Error("missing");
      if (path.endsWith("checklist.md"))
        return path.startsWith(first)
          ? "# First\n\n## Phases\n\n### Phase 1 — Work\n- [ ] Protected first item"
          : "Unstructured second checklist";
      return path.endsWith("tech-spec.md") ? "First technical specification" : "Artifact text";
    });
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch({
      type: "harness/piRpcSessionRegistered",
      payload: { cockpitSessionId: 1, rpcSessionId: "rpc-1" },
    });
    store.dispatch({ type: "harness/liveSessionChanged", payload: 1 });
    store.dispatch(sessionConnecting("rpc-1"));
    store.dispatch(textReceived({ sessionId: "rpc-1", delta: "Protected assistant message" }));
    const initialUi = store.getState().uiPrefs;
    const initialSelection = store.getState().selection;
    await store
      .dispatch(processTaskActivatedForLivePiRpcSession({ sessionId: 1, taskPath: first }))
      .unwrap();
    expect(store.getState().uiPrefs).toEqual(initialUi);
    expect(store.getState().selection).toEqual(initialSelection);
    const view = renderWithProviders(
      <PiSessionShellContext.Provider
        value={createPiSessionShellMock({ canOpenPiSession: false }).value}
      >
        <TaskCockpitPane />
      </PiSessionShellContext.Provider>,
      { store },
    );
    const dock = screen.getByTestId("session-dock");
    dock.setAttribute("open", "");
    selectTab("Checklist");
    expect(screen.getByText("Protected first item")).toBeInTheDocument();
    selectTab("Tech Spec");
    expect(screen.getByText("First technical specification")).toBeInTheDocument();
    selectTab("Debug");
    expect(screen.getByText("Protected assistant message")).toBeInTheDocument();
    await act(async () => {
      await store
        .dispatch(
          processPiRpcFileEdited({
            sessionId: 1,
            rpcSessionId: "rpc-1",
            filePath: "/ws/tmp/E0001/T0996/source-worktree/file.ts",
            diffPayload: { before: "old", after: "new", source: "pi-rpc-tool-result-diff" },
          }),
        )
        .unwrap();
    });
    selectTab("Diff");
    expect(screen.getByLabelText("Session diff files")).toHaveTextContent("file.ts");
    expect(store.getState().sessions.byId[1].cockpitDiffSelection?.path).toBe(
      "/ws/tmp/E0001/T0996/source-worktree/file.ts",
    );
    let release!: (value: string) => void;
    services.read.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          release = resolve;
        }),
    );
    const late = store.dispatch(
      refreshCockpitContentForTouchedFiles({ sessionId: 1, filePaths: [`${first}/checklist.md`] }),
    );
    await act(async () => {
      await store
        .dispatch(processTaskActivatedForLivePiRpcSession({ sessionId: 1, taskPath: second }))
        .unwrap();
      release("Stale first checklist");
      await late.unwrap();
    });
    expect(store.getState().sessions.byId[1].taskPath).toBe(second);
    expect(store.getState().sessions.byId[1].cockpitChecklistContent).toBe(
      "Unstructured second checklist",
    );
    expect(store.getState().sessions.byId[1].cockpitTechSpecContent).toBeNull();
    expect(store.getState().harness.liveCockpitSessionId).toBe(1);
    expect(store.getState().selection).toEqual(initialSelection);
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("diff");
    expect(screen.queryByRole("button", { name: /Tech Spec/ })).toBeNull();
    selectTab("Checklist");
    expect(screen.getByText("Unstructured second checklist")).toBeInTheDocument();
    expect(view.container.querySelector("textarea")).toBeNull();
    act(() =>
      store.dispatch(
        cockpitAiMessageInspected({
          sessionId: "foreign-rpc",
          sessionPath: null,
          itemId: "assistant:foreign",
          category: "assistant",
        }),
      ),
    );
    expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument();
    act(() => {
      store.dispatch({
        type: "harness/piRpcSessionRegistered",
        payload: { cockpitSessionId: 2, rpcSessionId: "rpc-2" },
      });
      store.dispatch({ type: "harness/liveSessionChanged", payload: 2 });
    });
    await waitFor(() =>
      expect(screen.getByText(/Selected activity is unavailable/)).toBeInTheDocument(),
    );
    act(() => store.dispatch(cockpitRailPanelSet("session")));
    expect(screen.getByTestId("session-dock")).toBe(dock);
    expect(dock).toHaveAttribute("open");
    expect(store.getState().sessions.byId[1].taskPath).toBe(second);
  });
});
