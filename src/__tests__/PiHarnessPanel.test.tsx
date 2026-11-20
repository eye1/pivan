/**
 * Smoke tests for PiHarnessPanel surface.
 *
 * Covers: render without crash in connected/idle/running states,
 * status bar elements, and basic UI structure.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createHash } from "node:crypto";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { flushAnimationFrames, installResizeObserverMock, renderWithProviders } from "./test-utils";
import { createTestStore, makeTaskSummary, makeWorkspaceSummary } from "./factories/index";
import {
  activityLoaded,
  sessionConnecting,
  sessionStatusSnapshotUpdated,
  textReceived,
  turnIdle,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import { ingestDiffBackedActivity, makeActivityDiffRecord } from "./factories/activityDiffRecord";

let triggerContentResize: () => Promise<void>;

afterEach(() => vi.restoreAllMocks());

function setFeedMetrics(feed: HTMLDivElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(feed, "scrollHeight", { value: scrollHeight, configurable: true });
  Object.defineProperty(feed, "clientHeight", { value: clientHeight, configurable: true });
}

function trackFeedScrollTop(feed: HTMLDivElement, initialValue: number) {
  let value = initialValue;
  const setter = vi.fn((nextValue: number) => {
    value = nextValue;
  });
  Object.defineProperty(feed, "scrollTop", {
    configurable: true,
    get: () => value,
    set: setter,
  });
  return {
    setter,
    setValue: (nextValue: number) => {
      value = nextValue;
    },
    getValue: () => value,
  };
}

// ---------------------------------------------------------------------------
// Mocks — hoist before imports that consume them
// ---------------------------------------------------------------------------

const {
  mockSendInput,
  mockSendAnswer,
  mockSendAbort,
  mockSendRaw,
  mockLoadSessionActivity,
  mockHydrateActivityEntry,
  mockReadWorkspaceFile,
  mockScanWorkspace,
  mockUsePiRpcEvents,
  resetPiRpcEventSetters,
  setSettingsDataFromMock,
  setResumeSessionsFromMock,
} = vi.hoisted(() => {
  let latestSetters: {
    setSettingsData?: (data: Record<string, unknown>) => void;
    setCurrentThinkingLevel?: (level: string | null) => void;
    setResumeSessions?: (
      sessions: Array<{ id: string; path: string; label: string; timestamp: string }>,
    ) => void;
  } | null = null;

  return {
    mockSendInput: vi.fn(),
    mockSendAnswer: vi.fn(),
    mockSendAbort: vi.fn(),
    mockSendRaw: vi.fn(),
    mockLoadSessionActivity: vi.fn(),
    mockHydrateActivityEntry: vi.fn(),
    mockReadWorkspaceFile: vi.fn(),
    mockScanWorkspace: vi.fn(),
    mockUsePiRpcEvents: vi.fn((...args: unknown[]) => {
      latestSetters = args[4] as typeof latestSetters;
      return vi.fn();
    }),
    resetPiRpcEventSetters: () => {
      latestSetters = null;
    },
    setSettingsDataFromMock: (data: Record<string, unknown>) => {
      latestSetters?.setSettingsData?.(data);
    },
    setResumeSessionsFromMock: (
      sessions: Array<{ id: string; path: string; label: string; timestamp: string }>,
    ) => {
      latestSetters?.setResumeSessions?.(sessions);
    },
  };
});

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcSendInput: (...args: unknown[]) => mockSendInput(...args),
  piRpcSendAnswer: (...args: unknown[]) => mockSendAnswer(...args),
  piRpcSendAbort: (...args: unknown[]) => mockSendAbort(...args),
  piRpcSendRaw: (...args: unknown[]) => mockSendRaw(...args),
  piRpcSetSessionThinkingLevel: async (sessionId: string, level: string) =>
    mockSendRaw(sessionId, JSON.stringify({ type: "set_thinking_level", level })),
  piRpcSendRawAndWaitForResponse: async (sessionId: string, json: string) => {
    await mockSendRaw(sessionId, json);
  },
  piRpcSendRawAndWaitForResponsePayload: vi.fn(async () => ({
    success: true,
    data: {
      model: { provider: "fixture", id: "saved" },
      thinkingLevel: "off",
      levels: ["off"],
    },
  })),
  piRpcLoadSessionActivity: (...args: unknown[]) => mockLoadSessionActivity(...args),
  piRpcUpdateSessionShellContext: vi.fn(async () => undefined),
  piRpcHydrateActivityEntry: (...args: unknown[]) => mockHydrateActivityEntry(...args),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: () => mockScanWorkspace(),
  readWorkspaceFile: (path: string) => mockReadWorkspaceFile(path),
  openOutsidePreviewInDefaultApp: vi.fn(async () => false),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(vi.fn())),
  emit: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

// Mock sub-components to avoid deep rendering
vi.mock("../features/session-interaction/ui/PiSelectPickerModal", () => ({
  SelectPickerModal: vi.fn(
    ({
      title,
      items,
      onSelect,
    }: {
      title: string;
      items: unknown[];
      onSelect: (item: unknown) => void;
    }) => (
      <div data-testid={`select-picker-${title}`}>
        {items.map((item, index) => (
          <button key={index} onClick={() => onSelect(item)}>
            {(item as { label?: string }).label ?? String(item)}
          </button>
        ))}
      </div>
    ),
  ),
}));
vi.mock("../features/session-interaction/ui/PiModelPickerModal", () => ({
  ModelPickerModal: vi.fn(() => null),
}));
vi.mock("../features/session-interaction/ui/PiSessionTreeModal", () => ({
  SessionTreeModal: vi.fn(() => null),
}));
vi.mock("../features/session-interaction/ui/ActivityFeed", () => ({
  ActivityFeed: vi.fn(() => <div data-testid="activity-feed" />),
}));

// Mock the hooks
vi.mock("../hooks/usePiRpcEvents", () => ({
  usePiRpcEvents: mockUsePiRpcEvents,
}));
vi.mock("../features/session-interaction/hooks/usePiAutocomplete", () => ({
  usePiAutocomplete: vi.fn(() => ({
    showAutocomplete: false,
    autocompleteItems: [],
    autocompleteIdx: -1,
    acRef: { current: null },
    handleAutocompleteKeyDown: vi.fn(() => false),
  })),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface RenderOptions {
  sessionStatus?: "disconnected" | "connecting" | "connected" | "idle" | "running" | "error";
  isRunning?: boolean;
  isConnected?: boolean;
  cockpitSessionId?: number | null;
  onRename?: (name: string) => void;
  isActive?: boolean;
  activityLog?: PiRpcActivityEntry[];
  activityRange?: import("../shared/piActivity").PiSessionActivityRange | null;
  currentModel?: string;
  contextWindow?: number;
  currentThinkingLevel?: string;
}

function createPanelStore(opts: RenderOptions = {}) {
  const { sessionStatus = "idle", isRunning = false, isConnected = true, activityLog = [] } = opts;

  return createTestStore({
    piRpc: {
      sessions: {
        s1: {
          sessionId: "s1",
          isConnected,
          isRunning,
          status: sessionStatus,
          currentModel: opts.currentModel,
          contextWindow: opts.contextWindow,
          currentThinkingLevel: opts.currentThinkingLevel,
          activityLog,
          activityRange: opts.activityRange,
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
}

it("projects live usage tooltip and capacity through the connected Session status bar", () => {
  const { store } = renderPanel({ currentModel: "p/A", contextWindow: 200000 });
  const bar = screen.getByRole("progressbar", { name: "Context used" });
  expect(screen.getByText("200K")).toBeDefined();
  expect(bar).toHaveAttribute("title", "Context used: 0%");
  act(() =>
    store.dispatch(
      sessionStatusSnapshotUpdated({ sessionId: "s1", contextPct: 13.4, contextWindow: 1000000 }),
    ),
  );
  expect(screen.getByText("1M")).toBeDefined();
  expect(bar).toHaveAttribute("title", "Context used: 13%");
  expect(bar).toHaveAttribute("aria-valuenow", "13.4");
  expect(bar).toHaveAttribute("aria-valuetext", "13% used; model context capacity: 1M tokens");
  expect(bar.querySelector(".pi-context-fill")).toHaveStyle({ width: "13.4%" });
  expect(screen.queryByText("13%")).toBeNull();
  act(() =>
    store.dispatch(
      sessionStatusSnapshotUpdated({ sessionId: "s1", currentModel: "p/unknown", contextPct: 100 }),
    ),
  );
  expect(screen.queryByText("1M")).toBeNull();
  expect(bar).toHaveAttribute("title", "Context used: 100%");
  expect(bar).toHaveAttribute("aria-valuetext", "100% used");
  expect(bar.querySelector(".pi-context-fill")).toHaveStyle({ width: "100%" });
});

function renderPanel(opts: RenderOptions = {}) {
  const { cockpitSessionId = null, onRename, isActive = true } = opts;
  const store = createPanelStore(opts);

  const result = renderWithProviders(
    <PiHarnessPanel
      sessionId="s1"
      cockpitSessionId={cockpitSessionId}
      onRename={onRename}
      isActive={isActive}
    />,
    { store },
  );

  return result;
}

it("keeps connected Session diff-backed activity stable after mount and unrelated traffic", () => {
  const record = makeActivityDiffRecord();
  const { store } = renderPanel();
  const feedLog = () => vi.mocked(ActivityFeed).mock.lastCall![0].activityLog;
  expect(feedLog()).toEqual([]);

  act(() => ingestDiffBackedActivity(store.dispatch, "s1", record));
  const projected = feedLog();
  expect(projected).toEqual([
    expect.objectContaining({
      type: "tool-result",
      filePath: record.path,
      toolName: "edit",
      diffRecordId: record.id,
      diffPayload: expect.objectContaining({ before: record.before, after: record.after }),
    }),
  ]);
  const rawLog = store.getState().piRpc.sessions.s1.activityLog;
  expect(rawLog[0]).not.toHaveProperty("diffPayload");
  expect(rawLog[0]).not.toHaveProperty("filePath");
  expect(rawLog[0]).not.toHaveProperty("toolName");

  const before = store.getState();
  act(() => store.dispatch(sessionConnecting("unrelated")));
  act(() =>
    store.dispatch(diffRecordUpserted(makeActivityDiffRecord({ id: "unrelated", sessionId: 2 }))),
  );
  expect(store.getState()).not.toBe(before);
  expect(store.getState().piRpc.sessions.s1.activityLog).toBe(rawLog);
  expect(feedLog()).toBe(projected);
});

describe("connected response measurements", () => {
  it("projects execution-only starts without measurements and hides the last result in the actual Session bar", async () => {
    const {
      toolCallUpdate,
      toolUseStarted,
      toolUseEnded,
      turnRunning,
      responseMeasurementReceived,
    } = await import("../features/session-interaction/state/piRpcSlice");
    const { measurementFixture } = await import("./factories/piResponseMeasurement");
    const { store } = renderPanel({ sessionStatus: "running", isRunning: true });
    act(() => {
      store.dispatch(turnRunning("s1"));
      store.dispatch(toolCallUpdate({ sessionId: "s1", id: "one", name: "bash", input: "{}" }));
    });
    expect(screen.queryByText(/Executing/)).toBeNull();
    act(() =>
      store.dispatch(toolUseStarted({ sessionId: "s1", id: "one", name: "bash", input: {} })),
    );
    const bar = document.querySelector(".pi-status-bar")!;
    expect(bar.querySelector(".pi-status-primary")?.textContent).toContain("Executing 0s");
    act(() =>
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "s1",
          measurement: measurementFixture({ phase: "tools" }),
          receivedAt: Date.now(),
        }),
      ),
    );
    expect(bar.textContent).not.toContain("Tools running");
    expect(
      Array.from(
        bar.querySelectorAll(".pi-response-measurements summary"),
        (node) => node.textContent,
      ).join(""),
    ).toBe("Executing 0s");
    expect(bar.textContent).not.toContain("Last ");
    act(() =>
      store.dispatch(
        toolUseEnded({ sessionId: "s1", toolUseId: "one", content: "ok", isError: false }),
      ),
    );
    expect(bar.textContent).not.toContain("Executing");
    expect(bar.querySelector(".pi-response-measurements")).toBeNull();
    expect(
      store.getState().piRpc.sessions.s1.responseMeasurement?.measurement.completed?.text,
    ).toEqual({
      outputMs: 3000,
      outputTokens: 60,
    });
  });
  it("delivers session-owned measurements to the actual status bar without foreign leakage", async () => {
    const { responseMeasurementReceived } =
      await import("../features/session-interaction/state/piRpcSlice");
    const { measurementFixture } = await import("./factories/piResponseMeasurement");
    const { store } = renderPanel({ sessionStatus: "running", isRunning: true });
    act(() =>
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "s1",
          measurement: measurementFixture(),
          receivedAt: Date.now(),
        }),
      ),
    );
    const bar = document.querySelector(".pi-status-bar");
    expect(bar?.textContent).toContain("Live 36 tok/s");
    expect(bar?.textContent).not.toContain("Last ");
    expect(bar?.textContent).toContain("First 2.0s");
    expect(bar?.querySelector(".pi-status-primary .pi-response-measurements")).toBeTruthy();
    expect(bar?.querySelector(".pi-status-metrics .pi-response-measurements")).toBeNull();
    expect(bar?.querySelectorAll(".pi-response-measurements")).toHaveLength(1);
    act(() =>
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "foreign",
          measurement: measurementFixture({ phase: "retrying" }),
          receivedAt: Date.now(),
        }),
      ),
    );
    expect(bar?.textContent).not.toContain("Retrying");
    for (const [index, phase] of (
      ["tools", "idle", "waiting", "streaming", "unavailable"] as const
    ).entries()) {
      act(() =>
        store.dispatch(
          responseMeasurementReceived({
            sessionId: "s1",
            measurement: measurementFixture({
              sequence: index + 2,
              phase,
              ...(phase === "waiting" ? { firstMs: null, lastMs: null, samples: [] } : {}),
            }),
            receivedAt: Date.now(),
          }),
        ),
      );
      expect(bar?.textContent).not.toContain("Live —");
      if (phase === "streaming") {
        expect(bar?.textContent).toContain("Live 36 tok/s");
        expect(bar?.textContent).not.toContain("Last ");
      } else {
        expect(bar?.textContent).not.toContain("Live ");
      }
      expect(bar?.textContent).not.toContain("Last ");
      if (phase === "waiting") expect(bar?.textContent).toContain("Wait 4.5s");
      if (["tools", "idle", "unavailable"].includes(phase))
        expect(bar?.querySelector(".pi-response-measurements")).toBeNull();
    }
  });
});

describe("tool badge navigation intent", () => {
  it.each([true, false])("only a live session forwards message inspection (live=%s)", (live) => {
    const store = createPanelStore({});
    store.dispatch(
      piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: live ? "s1" : "other" }),
    );
    store.dispatch(userLiveSessionChanged(7));
    renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store });
    const calls = vi.mocked(ActivityFeed).mock.calls;
    act(() =>
      calls[calls.length - 1][0].onInspectMessage?.({
        itemId: "assistant:exact",
        category: "assistant",
      }),
    );
    expect(store.getState().uiPrefs.cockpitAiSelection).toEqual(
      live ? { sessionId: "s1", sessionPath: null, itemId: "assistant:exact" } : null,
    );
  });
  it.each([true, false])(
    "only active live Session forwards its exact tool identity (active=%s)",
    (isActive) => {
      const store = createPanelStore({
        activityLog: [
          {
            type: "tool-result",
            toolUseId: "exact-result-only",
            toolName: "bash",
            content: "done",
            isError: false,
            ts: 1,
          },
        ],
      });
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s1" }));
      store.dispatch(userLiveSessionChanged(7));
      renderWithProviders(<PiHarnessPanel sessionId="s1" isActive={isActive} />, { store });
      if (isActive) {
        const calls = vi.mocked(ActivityFeed).mock.calls;
        act(() => calls[calls.length - 1][0].onInspectTool?.("exact-result-only"));
      } else {
        expect(screen.queryByTestId("activity-feed")).toBeNull();
      }
      expect(store.getState().uiPrefs.cockpitAiSelection).toEqual(
        isActive ? { sessionId: "s1", sessionPath: null, itemId: "tool:exact-result-only" } : null,
      );
      expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe(isActive ? "ai" : "session");
    },
  );
});

// ---------------------------------------------------------------------------
// Smoke — PiHarnessPanel renders without crash
// ---------------------------------------------------------------------------

beforeEach(() => {
  mockSendInput.mockReset();
  mockSendAnswer.mockReset();
  mockSendAbort.mockReset();
  mockSendRaw.mockReset();
  mockLoadSessionActivity.mockReset();
  mockHydrateActivityEntry.mockReset();
  mockReadWorkspaceFile.mockReset();
  mockScanWorkspace.mockReset();
  mockReadWorkspaceFile.mockResolvedValue("# Task artifact");
  mockUsePiRpcEvents.mockClear();
  resetPiRpcEventSetters();
  triggerContentResize = installResizeObserverMock().triggerResize;
});

it("retains native Session-link read rejection and clears it only after a successful open", async () => {
  const path = "/ws/tmp/E0009/T0008/source-worktrees/assessment-workflow/local-code-word.md";
  const { store } = renderPanel({
    activityLog: [{ type: "text", delta: `[Open alias](${path})`, ts: 1 }],
  });
  act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" }))));
  mockReadWorkspaceFile.mockRejectedValueOnce(
    new Error("Path is outside configured preview roots"),
  );
  const open = () => {
    const calls = vi.mocked(ActivityFeed).mock.calls;
    return calls[calls.length - 1][0].onOpenMarkdownLink?.(path);
  };
  await act(async () => {
    await open();
  });
  expect(store.getState().uiPrefs.workspaceError).toContain("outside configured preview roots");
  expect(Object.values(store.getState().tabs.byId)).toHaveLength(0);
  mockReadWorkspaceFile.mockResolvedValueOnce("harmless fixture");
  await act(async () => {
    await open();
  });
  expect(Object.values(store.getState().tabs.byId)).toHaveLength(1);
  expect(store.getState().uiPrefs.workspaceError).toBeNull();
});

describe("PiHarnessPanel — smoke", () => {
  it("renders without crash in idle state", () => {
    renderPanel({ sessionStatus: "idle", isConnected: true, isRunning: false });
    // Activity feed renders
    expect(screen.getByTestId("activity-feed")).toBeDefined();
  });

  it("renders without crash in running state", () => {
    renderPanel({ sessionStatus: "running", isConnected: true, isRunning: true });
    expect(screen.getByTestId("activity-feed")).toBeDefined();
  });

  it("renders without crash in disconnected state", () => {
    renderPanel({ sessionStatus: "disconnected", isConnected: false, isRunning: false });
    expect(screen.getByTestId("activity-feed")).toBeDefined();
  });

  it("renders without crash in connecting state", () => {
    renderPanel({ sessionStatus: "connecting", isConnected: false, isRunning: false });
    expect(screen.getByTestId("activity-feed")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Status bar visibility
// ---------------------------------------------------------------------------

describe("PiHarnessPanel — scroll policy", () => {
  it("skips no-op auto-follow writes when the feed is already at the bottom", async () => {
    renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    const scrollTop = trackFeedScrollTop(feed, 500);

    await act(async () => {
      await flushAnimationFrames();
    });

    expect(scrollTop.setter).not.toHaveBeenCalled();
    expect(scrollTop.getValue()).toBe(500);
  });

  it("coalesces bursty stream updates into one visible scroll write", async () => {
    const { store } = renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    const scrollTop = trackFeedScrollTop(feed, 500);
    await act(async () => {
      await flushAnimationFrames();
    });
    scrollTop.setter.mockClear();

    setFeedMetrics(feed, 1600, 500);
    act(() => {
      for (let i = 0; i < 8; i += 1) {
        store.dispatch(textReceived({ sessionId: "s1", delta: `streamed output ${i}` }));
      }
    });
    await act(async () => {
      await flushAnimationFrames();
    });

    expect(scrollTop.setter).toHaveBeenCalledTimes(1);
    expect(scrollTop.getValue()).toBe(1100);
  });

  it("rechecks one frame later for late WebKit layout growth while pinned", async () => {
    const { store } = renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    const scrollTop = trackFeedScrollTop(feed, 500);
    await act(async () => {
      await flushAnimationFrames();
    });
    scrollTop.setter.mockClear();

    act(() => {
      store.dispatch(textReceived({ sessionId: "s1", delta: "streamed output" }));
    });
    await act(async () => {
      await flushAnimationFrames(1);
    });
    expect(scrollTop.setter).not.toHaveBeenCalled();

    setFeedMetrics(feed, 1600, 500);
    await act(async () => {
      await flushAnimationFrames(1);
    });

    expect(scrollTop.setter).toHaveBeenCalledTimes(1);
    expect(scrollTop.getValue()).toBe(1100);
  });

  it("does not schedule auto-follow writes while the document is hidden", async () => {
    const originalVisibility = document.visibilityState;
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    try {
      const { store } = renderPanel({ sessionStatus: "running", isRunning: true });
      const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

      setFeedMetrics(feed, 1600, 500);
      const scrollTop = trackFeedScrollTop(feed, 500);
      act(() => {
        store.dispatch(textReceived({ sessionId: "s1", delta: "streamed output" }));
      });
      await act(async () => {
        await flushAnimationFrames();
      });

      expect(scrollTop.setter).not.toHaveBeenCalled();
      expect(scrollTop.getValue()).toBe(500);
    } finally {
      Object.defineProperty(document, "visibilityState", {
        value: originalVisibility,
        configurable: true,
      });
    }
  });

  it("does not render an activity feed for inactive hidden sessions", () => {
    renderPanel({ sessionStatus: "running", isRunning: true, isActive: false });

    expect(document.querySelector(".pi-activity-feed")).toBeNull();
    expect(screen.getByText("Inactive AI session paused")).toBeDefined();
  });

  it("follows stable idle content immediately when an inactive session becomes active", async () => {
    const store = createPanelStore({ sessionStatus: "idle", isRunning: false });
    const { rerender } = renderWithProviders(<PiHarnessPanel sessionId="s1" isActive={false} />, {
      store,
    });

    rerender(<PiHarnessPanel sessionId="s1" isActive />);
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
    setFeedMetrics(feed, 1600, 500);
    const scrollTop = trackFeedScrollTop(feed, 300);

    await act(async () => {
      await flushAnimationFrames();
    });

    expect(scrollTop.setter).toHaveBeenCalledTimes(1);
    expect(scrollTop.getValue()).toBe(1100);
  });

  it("follows existing streaming content immediately when an inactive session becomes active", async () => {
    const store = createPanelStore({ sessionStatus: "running", isRunning: true });
    const { rerender } = renderWithProviders(<PiHarnessPanel sessionId="s1" isActive={false} />, {
      store,
    });
    act(() => {
      store.dispatch(textReceived({ sessionId: "s1", delta: "already streaming" }));
    });

    rerender(<PiHarnessPanel sessionId="s1" isActive />);
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
    setFeedMetrics(feed, 1800, 500);
    const scrollTop = trackFeedScrollTop(feed, 400);

    await act(async () => {
      await flushAnimationFrames();
    });

    expect(scrollTop.setter).toHaveBeenCalledTimes(1);
    expect(scrollTop.getValue()).toBe(1300);
  });

  it.each([false, true])(
    "restores manual scrollback on a fresh feed (DOM clamps before detach: %s)",
    async (clampBeforeDetach) => {
      const store = createPanelStore({ sessionStatus: "running", isRunning: true });
      const { rerender } = renderWithProviders(<PiHarnessPanel sessionId="s1" isActive />, {
        store,
      });
      const initialFeed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
      setFeedMetrics(initialFeed, 1000, 500);
      await act(async () => {
        await flushAnimationFrames();
      });

      initialFeed.scrollTop = 500;
      fireEvent.scroll(initialFeed);
      fireEvent.wheel(initialFeed, { deltaY: -20 });
      initialFeed.scrollTop = 300;
      fireEvent.scroll(initialFeed);

      // WebKit can clamp the old DOM when its children disappear, before the
      // parent ref detaches and without another deliberate user scroll.
      if (clampBeforeDetach) initialFeed.scrollTop = 0;
      rerender(<PiHarnessPanel sessionId="s1" isActive={false} />);
      rerender(<PiHarnessPanel sessionId="s1" isActive />);
      const reactivatedFeed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
      setFeedMetrics(reactivatedFeed, 1600, 500);
      expect(reactivatedFeed).not.toBe(initialFeed);
      const scrollTop = trackFeedScrollTop(reactivatedFeed, 0);

      await act(async () => {
        await flushAnimationFrames();
      });

      expect(scrollTop.setter).toHaveBeenCalledTimes(1);
      expect(scrollTop.getValue()).toBe(300);
    },
  );

  it("restores a caret without stealing unrelated focus or overriding later edits", () => {
    const store = createPanelStore({ sessionStatus: "idle", isRunning: false });
    const panel = (active: boolean) => (
      <>
        <button>Other surface</button>
        <PiHarnessPanel sessionId="s1" isActive={active} draftText="draft text" />
      </>
    );
    const { rerender } = renderWithProviders(panel(true), { store });
    const input = document.querySelector("textarea")!;
    input.focus();
    input.setSelectionRange(2, 2);
    fireEvent.select(input);
    rerender(panel(false));
    const other = screen.getByRole("button", { name: "Other surface" });
    other.focus();
    rerender(panel(true));
    const restored = document.querySelector("textarea")!;
    expect(document.activeElement).toBe(other);
    expect([restored.selectionStart, restored.selectionEnd]).toEqual([2, 2]);
    restored.setSelectionRange(5, 5);
    fireEvent.select(restored);
    rerender(panel(true));
    expect([restored.selectionStart, restored.selectionEnd]).toEqual([5, 5]);
  });

  it("clamps an inactive draft selection and forgets it after clearing", () => {
    const store = createPanelStore({ sessionStatus: "idle", isRunning: false });
    const panel = (active: boolean, draft: string) => (
      <PiHarnessPanel sessionId="s1" isActive={active} draftText={draft} />
    );
    const { rerender } = renderWithProviders(panel(true, "long draft"), { store });
    const input = document.querySelector("textarea")!;
    input.focus();
    input.setSelectionRange(4, 9, "backward");
    fireEvent.select(input);
    rerender(panel(false, "long draft"));
    rerender(panel(false, "short"));
    rerender(panel(true, "short"));
    const restored = document.querySelector("textarea")!;
    expect([restored.selectionStart, restored.selectionEnd, restored.selectionDirection]).toEqual([
      4,
      5,
      "backward",
    ]);
    rerender(panel(false, "short"));
    rerender(panel(false, ""));
    rerender(panel(false, "new draft"));
    rerender(panel(true, "new draft"));
    expect(document.querySelector("textarea")!.selectionStart).toBe(0);
  });

  it("observes replacement content and viewport after activation from zero-size layout", async () => {
    const observed = new Map<Element, ResizeObserverCallback>();
    const disconnected: Element[] = [];
    class Observer implements ResizeObserver {
      private targets: Element[] = [];
      constructor(private callback: ResizeObserverCallback) {}
      observe(target: Element) {
        this.targets.push(target);
        observed.set(target, this.callback);
      }
      unobserve() {}
      disconnect() {
        for (const target of this.targets) {
          disconnected.push(target);
          observed.delete(target);
        }
      }
    }
    vi.stubGlobal("ResizeObserver", Observer);
    const store = createPanelStore({ sessionStatus: "idle", isRunning: false });
    const { rerender } = renderWithProviders(<PiHarnessPanel sessionId="s1" isActive />, { store });
    const oldContent = document.querySelector(".pi-activity-feed-content")!;
    rerender(<PiHarnessPanel sessionId="s1" isActive={false} />);
    expect(disconnected).toContain(oldContent);
    rerender(<PiHarnessPanel sessionId="s1" isActive />);
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
    const content = document.querySelector(".pi-activity-feed-content")!;
    setFeedMetrics(feed, 1600, 0);
    await act(async () => {
      await flushAnimationFrames();
    });
    expect(observed.has(content)).toBe(true);
    expect(observed.has(feed)).toBe(true);
    setFeedMetrics(feed, 1600, 500);
    await act(async () => {
      observed.get(feed)!([], {} as ResizeObserver);
      await flushAnimationFrames();
    });
    expect(feed.scrollTop).toBe(1100);
    setFeedMetrics(feed, 1800, 500);
    await act(async () => {
      observed.get(content)!([], {} as ResizeObserver);
      await flushAnimationFrames();
    });
    expect(feed.scrollTop).toBe(1300);
    // No new activity: a hide/show with identical final dimensions still reconciles.
    setFeedMetrics(feed, 1800, 0);
    observed.get(feed)!([], {} as ResizeObserver);
    feed.scrollTop = 0;
    setFeedMetrics(feed, 1800, 500);
    await act(async () => {
      observed.get(feed)!([], {} as ResizeObserver);
      await flushAnimationFrames();
    });
    expect(feed.scrollTop).toBe(1300);
    // The replacement content also owns the live mutation observer.
    setFeedMetrics(feed, 2000, 500);
    await act(async () => {
      content.appendChild(document.createElement("div"));
      await Promise.resolve();
      await flushAnimationFrames();
    });
    expect(feed.scrollTop).toBe(1500);
  });

  it.each(["button", "keyboard"])(
    "resumes follow from scrollback on valid %s prompt send",
    async (method) => {
      const { store } = renderPanel({ sessionStatus: "idle", isRunning: false });
      const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
      setFeedMetrics(feed, 1600, 500);
      await act(async () => {
        await flushAnimationFrames();
      });
      fireEvent.wheel(feed, { deltaY: -20 });
      feed.scrollTop = 300;
      fireEvent.scroll(feed);
      const input = document.querySelector("textarea")!;
      fireEvent.change(input, { target: { value: "continue" } });
      if (method === "keyboard") fireEvent.keyDown(input, { key: "Enter" });
      else fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await act(async () => {
        await flushAnimationFrames();
      });
      expect(mockSendInput).toHaveBeenCalledTimes(1);
      expect(feed.scrollTop).toBe(1100);
      setFeedMetrics(feed, 1800, 500);
      act(() => {
        store.dispatch(textReceived({ sessionId: "s1", delta: "new output" }));
      });
      await act(async () => {
        await flushAnimationFrames();
      });
      expect(feed.scrollTop).toBe(1300);
    },
  );

  it("keeps reading offsets isolated across repeated A/B switches and clamps without enabling follow", async () => {
    const panels = (active: string) => (
      <>
        <PiHarnessPanel key="s1" sessionId="s1" isActive={active === "s1"} />
        <PiHarnessPanel key="s2" sessionId="s2" isActive={active === "s2"} />
      </>
    );
    const { rerender, store } = renderWithProviders(panels("s1"), { store: createPanelStore() });
    const currentFeed = () => document.querySelector(".pi-activity-feed") as HTMLDivElement;
    const pin = async (top: number) => {
      const feed = currentFeed();
      setFeedMetrics(feed, 1600, 500);
      await act(async () => {
        await flushAnimationFrames();
      });
      fireEvent.keyDown(feed, { key: "PageUp" });
      feed.scrollTop = top;
      fireEvent.scroll(feed);
    };
    await pin(300);
    rerender(panels("s2"));
    await pin(600);
    for (const [session, expected] of [
      ["s1", 300],
      ["s2", 600],
      ["s1", 300],
    ] as const) {
      rerender(panels(session));
      const feed = currentFeed();
      expect(document.querySelectorAll(".pi-activity-feed")).toHaveLength(1);
      expect(feed.scrollTop).toBe(0);
      setFeedMetrics(feed, 1800, 500);
      await triggerContentResize();
      expect(feed.scrollTop).toBe(expected);
    }
    rerender(panels("s2"));
    rerender(panels("s1"));
    const feed = currentFeed();
    setFeedMetrics(feed, 600, 500);
    await triggerContentResize();
    expect(feed.scrollTop).toBe(100);
    // Browser scroll delivery after a programmatic clamp must not enable follow.
    fireEvent.scroll(feed);
    setFeedMetrics(feed, 1800, 500);
    act(() => {
      store.dispatch(textReceived({ sessionId: "s1", delta: "later" }));
    });
    await triggerContentResize();
    expect(feed.scrollTop).toBe(100);
  });

  it("does not snap back to bottom after the user scrolls upward near the bottom", async () => {
    const { store } = renderPanel();
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);

    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);

    fireEvent.wheel(feed, { deltaY: -20 });
    feed.scrollTop = 480;
    fireEvent.scroll(feed);

    act(() => {
      store.dispatch(textReceived({ sessionId: "s1", delta: "streamed output" }));
    });

    expect(feed.scrollTop).toBe(480);
  });

  it("resumes auto-follow when the user scrolls back to the bottom", async () => {
    const { store } = renderPanel();
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);

    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);
    fireEvent.wheel(feed, { deltaY: -20 });
    feed.scrollTop = 480;
    fireEvent.scroll(feed);
    fireEvent.wheel(feed, { deltaY: 20 });
    feed.scrollTop = 500;
    fireEvent.scroll(feed);

    act(() => {
      store.dispatch(textReceived({ sessionId: "s1", delta: "streamed output" }));
    });

    expect(feed.scrollTop).toBe(500);
  });

  it("auto-follows when streamed tool-call content grows while pinned", async () => {
    renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);

    setFeedMetrics(feed, 1400, 500);
    await triggerContentResize();

    expect(feed.scrollTop).toBe(900);
  });

  it("follows idle questionnaire DOM growth after layout settles", async () => {
    renderPanel({ sessionStatus: "idle", isRunning: false });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
    const content = document.querySelector(".pi-activity-feed-content") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    const scrollTop = trackFeedScrollTop(feed, 500);
    await act(async () => {
      await flushAnimationFrames();
    });
    scrollTop.setter.mockClear();

    await act(async () => {
      const questionnaire = document.createElement("div");
      questionnaire.className = "pi-questionnaire-widget";
      content.appendChild(questionnaire);
      await Promise.resolve();
    });
    setFeedMetrics(feed, 1400, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    expect(scrollTop.setter).toHaveBeenCalledTimes(1);
    expect(scrollTop.getValue()).toBe(900);
  });

  it("preserves manual scrollback when idle questionnaire DOM grows", async () => {
    renderPanel({ sessionStatus: "idle", isRunning: false });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
    const content = document.querySelector(".pi-activity-feed-content") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);
    fireEvent.wheel(feed, { deltaY: -20 });
    feed.scrollTop = 300;
    fireEvent.scroll(feed);

    await act(async () => {
      const questionnaire = document.createElement("div");
      questionnaire.className = "pi-questionnaire-widget";
      content.appendChild(questionnaire);
      await Promise.resolve();
    });
    setFeedMetrics(feed, 1400, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    expect(feed.scrollTop).toBe(300);
  });

  it("preserves manual scrollback when streamed content grows", async () => {
    renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);
    fireEvent.wheel(feed, { deltaY: -20 });
    feed.scrollTop = 300;
    fireEvent.scroll(feed);

    setFeedMetrics(feed, 1400, 500);
    await triggerContentResize();

    expect(feed.scrollTop).toBe(300);
  });

  it("keeps following when content growth emits a non-user scroll-away event", async () => {
    renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);
    feed.scrollTop = 300;
    fireEvent.scroll(feed);

    setFeedMetrics(feed, 1400, 500);
    await triggerContentResize();

    expect(feed.scrollTop).toBe(900);
  });

  it("keeps following when an interactive child click precedes content growth", async () => {
    renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;
    const activityFeedChild = screen.getByTestId("activity-feed");

    setFeedMetrics(feed, 1000, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);
    fireEvent.pointerDown(activityFeedChild);
    feed.scrollTop = 300;
    fireEvent.scroll(feed);

    setFeedMetrics(feed, 1400, 500);
    await triggerContentResize();

    expect(feed.scrollTop).toBe(900);
  });

  it("treats scrollbar drag as user scroll-away", async () => {
    renderPanel({ sessionStatus: "running", isRunning: true });
    const feed = document.querySelector(".pi-activity-feed") as HTMLDivElement;

    setFeedMetrics(feed, 1000, 500);
    await act(async () => {
      await flushAnimationFrames();
    });

    feed.scrollTop = 500;
    fireEvent.scroll(feed);
    fireEvent.pointerDown(feed);
    feed.scrollTop = 300;
    fireEvent.scroll(feed);
    fireEvent.pointerUp(window);

    setFeedMetrics(feed, 1400, 500);
    await triggerContentResize();

    expect(feed.scrollTop).toBe(300);
  });
});

describe("PiHarnessPanel — input behavior", () => {
  it("keeps Pi RPC event setters stable when parent draft handler identity changes", () => {
    const store = createPanelStore();
    const firstDraftHandler = vi.fn();
    const secondDraftHandler = vi.fn();
    const { rerender } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={firstDraftHandler} />,
      { store },
    );
    const firstSetters =
      mockUsePiRpcEvents.mock.calls[mockUsePiRpcEvents.mock.calls.length - 1]?.[4];

    rerender(<PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={secondDraftHandler} />);
    const secondSetters =
      mockUsePiRpcEvents.mock.calls[mockUsePiRpcEvents.mock.calls.length - 1]?.[4];

    expect(secondSetters).toBe(firstSetters);
  });

  it("uses the latest parent draft handler without rebuilding Pi RPC setters", () => {
    const store = createPanelStore();
    const firstDraftHandler = vi.fn();
    const secondDraftHandler = vi.fn();
    const { rerender } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={firstDraftHandler} />,
      { store },
    );
    const firstSetters =
      mockUsePiRpcEvents.mock.calls[mockUsePiRpcEvents.mock.calls.length - 1]?.[4];

    rerender(<PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={secondDraftHandler} />);
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "kept outside listeners" } });
    const secondSetters =
      mockUsePiRpcEvents.mock.calls[mockUsePiRpcEvents.mock.calls.length - 1]?.[4];

    expect(secondSetters).toBe(firstSetters);
    expect(firstDraftHandler).not.toHaveBeenCalled();
    expect(secondDraftHandler).toHaveBeenCalledWith("kept outside listeners");
  });

  it("recalls the last sent message with ArrowUp for edit and resend", () => {
    const { store } = renderPanel();
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "repeat this" } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(textarea.value).toBe("");

    act(() => {
      store.dispatch(turnIdle("s1"));
    });
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("repeat this");

    fireEvent.change(textarea, { target: { value: "repeat this again" } });
    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(mockSendInput).toHaveBeenNthCalledWith(
      1,
      "s1",
      "repeat this",
      undefined,
      true,
      expect.any(String),
    );
    expect(mockSendInput).toHaveBeenNthCalledWith(
      2,
      "s1",
      "repeat this again",
      undefined,
      true,
      expect.any(String),
    );
    expect(textarea.value).toBe("");
  });

  it("recalls context-derived prompt history after panel remount", () => {
    const store = createPanelStore();
    const firstRender = renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store });

    act(() => {
      store.dispatch(
        activityLoaded({
          sessionId: "s1",
          entries: [
            { type: "user-input", text: "first context prompt", ts: 1 },
            { type: "text", delta: "assistant reply", ts: 2 },
            { type: "user-input", text: "second context prompt", ts: 3 },
          ],
        }),
      );
    });

    let textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("second context prompt");
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("first context prompt");

    firstRender.unmount();
    renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store });
    textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    fireEvent.keyDown(textarea, { key: "ArrowUp" });
    expect(textarea.value).toBe("second context prompt");
  });

  it("clears entry text on Ctrl+C when no selection or running turn exists", () => {
    renderPanel();
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "draft prompt" } });
    textarea.selectionStart = 0;
    textarea.selectionEnd = 0;

    fireEvent.keyDown(textarea, { key: "c", ctrlKey: true });

    expect(textarea.value).toBe("");
    expect(mockSendAbort).not.toHaveBeenCalled();
  });

  it("preserves Ctrl+C copy behavior when textarea text is selected", () => {
    renderPanel();
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "selected prompt" } });
    textarea.selectionStart = 0;
    textarea.selectionEnd = 8;

    fireEvent.keyDown(textarea, { key: "c", ctrlKey: true });

    expect(textarea.value).toBe("selected prompt");
    expect(mockSendAbort).not.toHaveBeenCalled();
  });

  it("uses Ctrl+C as interrupt while a turn is running", () => {
    const { store } = renderPanel({ sessionStatus: "running", isRunning: true });
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;

    fireEvent.keyDown(textarea, { key: "c", ctrlKey: true });

    expect(mockSendAbort).toHaveBeenCalledWith("s1");
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(false);
  });

  it("sizes a restored draft on mount and unchanged-text reactivation", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches(".pi-panel") ? 240 : 0;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(84);
    const draftText = "one\ntwo\nthree";
    const { rerender } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText={draftText} />,
    );
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).style.height).toBe("84px");
    for (let i = 0; i < 2; i++) {
      rerender(<PiHarnessPanel sessionId="s1" draftText={draftText} isActive={false} />);
      expect(screen.queryByRole("textbox")).toBeNull();
      rerender(<PiHarnessPanel sessionId="s1" draftText={draftText} />);
      const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
      expect(textarea.value).toBe(draftText);
      expect(textarea.style.height).toBe("84px");
      expect(textarea.style.overflowY).toBe("hidden");
    }
  });

  it("recovers from hidden geometry, responds to panel size, and shrinks on clear", async () => {
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(0);
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(0);
    const content = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(300);
    const observers = installResizeObserverMock();
    const { rerender, unmount } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="long wrapped draft" />,
    );
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.style.height).toBe("");
    height.mockImplementation(function (this: HTMLElement) {
      return this.matches(".pi-panel") ? 240 : 0;
    });
    width.mockReturnValue(400);
    await observers.triggerResize();
    expect(textarea.style.height).toBe("120px");
    expect(textarea.style.overflowY).toBe("auto");
    height.mockImplementation(function (this: HTMLElement) {
      return this.matches(".pi-panel") ? 800 : 0;
    });
    width.mockReturnValue(600);
    await observers.triggerResize();
    expect(textarea.style.height).toBe("300px");
    expect(textarea.style.overflowY).toBe("hidden");
    content.mockReturnValue(20);
    rerender(<PiHarnessPanel sessionId="s1" draftText="" />);
    expect(textarea.style.height).toBe("32px");
    expect(textarea.style.overflowY).toBe("hidden");
    unmount();
  });

  it("includes textarea borders so uncapped multiline content needs no scrolling", () => {
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.matches(".pi-panel") ? 240 : 30;
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32);
    vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(84);
    renderWithProviders(<PiHarnessPanel sessionId="s1" draftText="one\ntwo\nthree" />);
    const textarea = screen.getByRole("textbox") as HTMLTextAreaElement;
    expect(textarea.style.height).toBe("86px");
    expect(textarea.style.overflowY).toBe("hidden");
  });

  it("grows multiline input up to half of the Pi Harness height", () => {
    renderPanel();
    const panel = document.querySelector(".pi-panel") as HTMLDivElement;
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    Object.defineProperty(panel, "clientHeight", { value: 240, configurable: true });
    Object.defineProperty(panel, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(textarea, "scrollHeight", { value: 300, configurable: true });

    fireEvent.change(textarea, { target: { value: "one\ntwo\nthree\nfour\nfive" } });

    expect(textarea.style.height).toBe("120px");
    expect(textarea.style.overflowY).toBe("auto");
  });
});

describe("PiHarnessPanel — manual /resume task association", () => {
  const task = makeTaskSummary({
    id: "T0356",
    slug: "pi-resume-task-cockpit-selection",
    path: "/ws/epics/E0007-repohub-gui/T0356-pi-resume-task-cockpit-selection",
  });
  const workspace = makeWorkspaceSummary({
    root: "/ws",
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [task],
      },
    ],
  });

  it("associates a recognized resumed session with cockpit task context without overriding its Pi name", async () => {
    const onRename = vi.fn();
    mockScanWorkspace.mockResolvedValue(workspace);
    const { store } = renderPanel({ cockpitSessionId: 7, onRename });
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s1" }));
    store.dispatch(userLiveSessionChanged(7));
    mockLoadSessionActivity.mockResolvedValue({
      sessionPath: "/tmp/session.jsonl",
      entries: [{ type: "user-input", text: "prior input", ts: 1 }],
    });

    act(() => {
      setResumeSessionsFromMock([
        {
          id: "session-1",
          path: "/tmp/session.jsonl",
          label: "T0356 workflow-20260622 pi-resume-task-cockpit-selection",
          timestamp: "2026-06-22T08:57:00Z",
        },
      ]);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /T0356 workflow/ }));
    });

    expect(mockSendRaw.mock.calls.map(([sid, json]) => [sid, JSON.parse(json)])).toContainEqual([
      "s1",
      { type: "switch_session", sessionPath: "/tmp/session.jsonl", id: expect.any(String) },
    ]);
    const requests = mockSendRaw.mock.calls.map(([, json]) => JSON.parse(json).type);
    const statsIndex = requests.lastIndexOf("get_session_stats");
    expect(statsIndex).toBeGreaterThan(requests.indexOf("switch_session"));
    expect(requests[statsIndex - 1]).toBe("get_state");
    expect(store.getState().piRpc.sessions.s1.isRestoringSession).toBe(false);
    expect(mockSendInput).not.toHaveBeenCalled();
    expect(onRename).not.toHaveBeenCalled();
    expect(store.getState().sessions.byId[7]?.taskPath).toBe(task.path);
    expect(store.getState().sessions.byId[7]?.cockpitChecklistPath).toBe(
      `${task.path}/checklist.md`,
    );
    expect(store.getState().uiPrefs.cockpitVisible).toBe(false);
    expect(store.getState().tabs.activeTabId).not.toBe("task-cockpit:live");
  });

  it("clears stale cockpit task artifacts without renaming unmatched resumed sessions", async () => {
    const onRename = vi.fn();
    mockScanWorkspace.mockResolvedValue(workspace);
    const { store } = renderPanel({ cockpitSessionId: 7, onRename });
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s1" }));
    store.dispatch(userLiveSessionChanged(7));
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 7, taskPath: task.path },
    });
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 7,
        checklistPath: `${task.path}/checklist.md`,
        checklistContent: "stale checklist",
        tracePath: `${task.path}/trace.md`,
        traceContent: "stale trace",
        frictionPath: `${task.path}/friction.md`,
        frictionContent: "stale friction",
        planPath: `${task.path}/plan.md`,
        planContent: "stale plan",
      },
    });
    mockLoadSessionActivity.mockResolvedValue({
      sessionPath: "/tmp/scratch.jsonl",
      entries: [{ type: "user-input", text: "scratch", ts: 1 }],
    });

    act(() => {
      setResumeSessionsFromMock([
        {
          id: "scratch",
          path: "/tmp/scratch.jsonl",
          label: "scratch exploration",
          timestamp: "2026-06-22T08:57:00Z",
        },
      ]);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "scratch exploration" }));
    });

    expect(onRename).not.toHaveBeenCalled();
    expect(store.getState().sessions.byId[7]?.taskPath).toBeNull();
    expect(store.getState().sessions.byId[7]?.cockpitChecklistContent).toBe("");
    expect(mockSendInput).not.toHaveBeenCalled();
  });

  it("preserves the current tab label for ambiguous resumed task references", async () => {
    const onRename = vi.fn();
    const ambiguousWorkspace = makeWorkspaceSummary({
      root: "/ws",
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [task],
        },
        {
          id: "E0008",
          slug: "other",
          path: "/ws/epics/E0008-other",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T0356",
              slug: "other-task",
              path: "/ws/epics/E0008-other/T0356-other-task",
            }),
          ],
        },
      ],
    });
    mockScanWorkspace.mockResolvedValue(ambiguousWorkspace);
    const { store } = renderPanel({ cockpitSessionId: 7, onRename });
    store.dispatch(workspaceLoaded(ambiguousWorkspace));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s1" }));
    store.dispatch(userLiveSessionChanged(7));
    mockLoadSessionActivity.mockResolvedValue({
      sessionPath: "/tmp/ambiguous.jsonl",
      entries: [{ type: "user-input", text: "prior input", ts: 1 }],
    });

    act(() => {
      setResumeSessionsFromMock([
        {
          id: "ambiguous",
          path: "/tmp/ambiguous.jsonl",
          label: "T0356 old run",
          timestamp: "2026-06-22T08:57:00Z",
        },
      ]);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "T0356 old run" }));
    });

    expect(onRename).not.toHaveBeenCalled();
    expect(store.getState().sessions.byId[7]?.taskPath).toBeNull();
    expect(mockSendInput).not.toHaveBeenCalled();
  });
});

describe("PiHarnessPanel — compact activity hydration", () => {
  it.each(["manual", "kanban-dispatcher"] as const)(
    "hydrates %s initial as stored user and rejects late history-replaced results",
    async (source) => {
      const { store } = renderPanel({ sessionStatus: "idle", isConnected: true, isRunning: false });
      const text = "# Exact original λ\n\n  keep  spaces\n".repeat(40);
      const operatorKey = createHash("sha256").update(text).digest("hex");
      const compact: PiRpcActivityEntry = {
        type: "compact",
        id: "operator",
        title: "Initial prompt",
        originalType: "initial-prompt",
        ts: 1,
        operatorKey,
        initialPrompt: { source },
        hydrateRef: { sessionPath: "/tmp/session.jsonl", messageId: "initial" },
      };
      act(() => {
        store.dispatch(
          activityLoaded({
            sessionId: "s1",
            sessionPath: "/tmp/session.jsonl",
            entries: [compact],
          }),
        );
      });
      mockHydrateActivityEntry.mockResolvedValueOnce({
        sessionPath: "/tmp/session.jsonl",
        entry: { type: "user-input", text, operatorKey, ts: 1 },
      });
      const props = () => vi.mocked(ActivityFeed).mock.calls.at(-1)?.[0];
      await act(async () => {
        props()?.onHydrateCompactEntry?.("operator");
      });
      expect(mockHydrateActivityEntry).toHaveBeenLastCalledWith(compact.hydrateRef, "user-input");
      expect(store.getState().piRpc.sessions.s1.activityLog[0]).toMatchObject({
        hydratedEntry: { type: "initial-prompt", source, text },
      });
      act(() => {
        props()?.onReleaseCompactEntry?.("operator");
      });
      let resolve!: (result: unknown) => void;
      mockHydrateActivityEntry.mockReturnValueOnce(
        new Promise((done) => {
          resolve = done;
        }),
      );
      act(() => {
        props()?.onHydrateCompactEntry?.("operator");
      });
      act(() => {
        store.dispatch(
          activityLoaded({
            sessionId: "s1",
            sessionPath: "/tmp/session.jsonl",
            entries: [compact],
          }),
        );
      });
      await act(async () => {
        resolve({
          sessionPath: "/tmp/session.jsonl",
          entry: { type: "user-input", text, operatorKey, ts: 1 },
        });
      });
      expect(store.getState().piRpc.sessions.s1.activityLog[0]).not.toHaveProperty("hydratedEntry");
    },
  );
  it("recovers a missing compact hydrate ref from durable session history before hydrating", async () => {
    const { store } = renderPanel({ sessionStatus: "idle", isConnected: true, isRunning: false });
    act(() => {
      store.dispatch(
        activityLoaded({
          sessionId: "s1",
          sessionPath: "/tmp/session.jsonl",
          entries: [
            {
              type: "compact",
              id: "text:1",
              title: "Assistant",
              detail: "recoverable preview",
              meta: "1 line · 19 chars",
              originalType: "text",
              ts: 1,
            },
          ],
        }),
      );
    });
    mockLoadSessionActivity.mockResolvedValue({
      sessionPath: "/tmp/session.jsonl",
      entries: [
        {
          type: "text",
          delta: "recoverable preview",
          ts: 1,
          hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 8, messageId: "m1" },
        },
      ],
    });
    mockHydrateActivityEntry.mockResolvedValue({
      entry: { type: "text", delta: "full durable original", ts: 1 },
    });

    const activityFeedCalls = vi.mocked(ActivityFeed).mock.calls;
    const feedProps = activityFeedCalls[activityFeedCalls.length - 1]?.[0];
    await act(async () => {
      feedProps?.onHydrateCompactEntry?.("text:1");
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockLoadSessionActivity).toHaveBeenCalledWith("/tmp/session.jsonl");
    expect(mockHydrateActivityEntry).toHaveBeenCalledWith(
      { sessionPath: "/tmp/session.jsonl", lineNumber: 8, messageId: "m1" },
      "text",
    );
    expect(store.getState().piRpc.sessions.s1.activityLog[0]).toMatchObject({
      type: "compact",
      hydrateStatus: "loaded",
      hydratedEntry: { type: "text", delta: "full durable original" },
    });
  });
});

describe("PiHarnessPanel — status bar", () => {
  it("renders the status bar container", () => {
    renderPanel();
    const statusBar = document.querySelector(".pi-status-bar");
    expect(statusBar).toBeDefined();
  });

  it("requests non-thinking display configuration when connected", () => {
    renderPanel();

    expect(mockSendRaw).toHaveBeenCalledWith("s1", JSON.stringify({ type: "get_settings" }));
  });

  it("hides the thinking-level indicator until runtime state is known", () => {
    renderPanel();

    expect(screen.queryByText(/^Think:/)).toBeNull();
  });

  it("hides the elapsed indicator while the session has no activity timestamps", () => {
    renderPanel({ activityLog: [] });

    expect(screen.queryByText(/^Elapsed /)).toBeNull();
  });

  it("shows session-wide elapsed independently of the truncated activity log", () => {
    renderPanel({
      activityRange: {
        sessionId: "saved",
        stopMessageId: null,
        complete: true,
        startMs: 1000,
        endMs: 54_627_787,
        activityCount: 2400,
      },
      activityLog: [
        { type: "status", status: "connected", ts: 1_000 },
        { type: "user-input", text: "hello", ts: 10_000 },
      ],
    });

    expect(screen.getByText("Elapsed 15h 10m")).toBeDefined();
  });

  it("hides the elapsed indicator when only one reliable timestamp exists", () => {
    renderPanel({ activityLog: [{ type: "status", status: "connected", ts: 1_000 }] });

    expect(screen.queryByText(/^Elapsed /)).toBeNull();
  });

  it("preserves runtime thinking across divergent global configuration replies", () => {
    renderPanel({ currentThinkingLevel: "off" });
    act(() => setSettingsDataFromMock({ thinkingLevel: "high" }));
    expect(screen.getByRole("button", { name: "Think: off" })).toBeDefined();
    expect(screen.queryByText("Think: high")).toBeNull();
  });

  it("opens the dedicated supported picker and sends only a live thinking command", async () => {
    renderPanel({ currentThinkingLevel: "high", currentModel: "p/model" });
    mockSendRaw.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Think: high" }));
    await waitFor(() =>
      expect(screen.getByTestId("select-picker-Session thinking level")).toBeDefined(),
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "off" })).toBeDefined());
    fireEvent.click(screen.getByRole("button", { name: "off" }));
    expect(mockSendRaw).toHaveBeenCalledWith(
      "s1",
      JSON.stringify({ type: "set_thinking_level", level: "off" }),
    );
    expect(mockSendRaw).not.toHaveBeenCalledWith("s1", JSON.stringify({ type: "get_settings" }));
    expect(screen.getByRole("button", { name: "Think: high" })).toBeDefined(); // confirmation owns the new indicator
  });

  it("rejects delayed capabilities after model changes and never revives A→B→A intent", async () => {
    const { piRpcGetAvailableThinkingLevels } = await import("../services/piRpc");
    let resolve!: (value: { levels: string[] }) => void;
    vi.mocked(piRpcGetAvailableThinkingLevels).mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const { store } = renderPanel({ currentThinkingLevel: "high", currentModel: "p/A" });
    fireEvent.click(screen.getByRole("button", { name: "Think: high" }));
    act(() =>
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "s1", currentModel: "p/B" })),
    );
    act(() =>
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "s1", currentModel: "p/A" })),
    );
    await act(async () => resolve({ levels: ["max"] }));
    expect(store.getState().piRpc.sessions.s1.thinkingCapabilities?.status).not.toBe("ready");
    expect(screen.queryByTestId("select-picker-Session thinking level")).toBeNull();
    expect(
      mockSendRaw.mock.calls.some(([, json]) => String(json).includes("set_thinking_level")),
    ).toBe(false);
  });

  it("routes /settings to the single App Settings Pi subsection without RPC", () => {
    const { store } = renderPanel();
    mockSendRaw.mockClear();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "/settings" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(store.getState().uiPrefs.appSettingsSection).toBe("pi");
    expect(mockSendRaw).not.toHaveBeenCalled();
  });

  it("renders the input textarea", () => {
    renderPanel();
    const textarea = document.querySelector(".pi-input-textarea");
    expect(textarea).toBeDefined();
  });

  it("shows compaction status and disables send for /compact", () => {
    renderPanel();
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    const sendButton = screen.getByRole("button", { name: "Send" });

    fireEvent.change(textarea, { target: { value: "/compact" } });
    fireEvent.click(sendButton);

    const compactRequest = JSON.parse(mockSendRaw.mock.calls.at(-1)![1]);
    expect(compactRequest).toEqual({ type: "compact", id: expect.any(String) });
    expect(mockSendRaw.mock.calls.at(-1)![0]).toBe("s1");
    expect(screen.getByRole("status").textContent).toContain("Compacting context...");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("dispatches running state immediately on send and disables the button", () => {
    const { store } = renderPanel();
    const textarea = document.querySelector(".pi-input-textarea") as HTMLTextAreaElement;
    const sendButton = screen.getByRole("button", { name: "Send" });

    fireEvent.change(textarea, { target: { value: "hello pi" } });
    expect(sendButton).not.toHaveAttribute("disabled");

    fireEvent.click(sendButton);

    expect(mockSendInput).toHaveBeenCalledWith(
      "s1",
      "hello pi",
      undefined,
      true,
      store.getState().piRpc.sessions.s1.pendingInputId,
    );
    expect(store.getState().piRpc.sessions.s1.pendingInputId).toEqual(expect.any(String));
    expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });
});
