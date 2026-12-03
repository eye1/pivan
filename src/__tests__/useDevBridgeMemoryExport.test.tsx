import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDevBridge } from "../hooks/useDevBridge";
import { getAboutInfo, type AboutInfo } from "../services/about";
import { getMemorySnapshot } from "../services/workspace";
import type { DevBridgeCommand } from "../services/devBridgeEvents";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { createTestStore } from "./factories/store";
import { memorySnapshot } from "./factories/memorySnapshot";
import { renderWithProviders } from "./test-utils";

const bridge = vi.hoisted(() => ({
  handler: null as ((command: DevBridgeCommand) => void) | null,
  report: vi.fn(),
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async (handler) => {
    bridge.handler = handler;
    return vi.fn();
  }),
  reportDevBridgeResult: bridge.report,
}));
vi.mock("../services/about", async (original) => ({
  ...(await original<typeof import("../services/about")>()),
  getAboutInfo: vi.fn(),
}));
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  getMemorySnapshot: vi.fn(),
}));

const about: AboutInfo = {
  appName: "Pivan",
  packageName: "pivan",
  version: "0.1.0",
  buildMode: "development",
  commitSha: "fixture",
  uiReloadCount: 0,
  processUptimeMs: 0,
  workspaceRoot: "/fixture",
  devInstanceId: "memorytest",
  devPort: "15123",
  devBridgePort: "18123",
  os: "macos",
  arch: "aarch64",
  pid: 1234,
  piRuntime: {
    activeSource: "bundled",
    overrideSource: null,
    bundledPackage: "@earendil-works/pi-coding-agent",
    bundledExpectedVersion: "0.81.1",
    bundled: { status: "available", path: "/fixture/pi", version: "0.81.1", reason: null },
    system: { status: "unavailable", path: null, version: null, reason: "fixture" },
    node: { status: "available", path: "/fixture/node", version: "v22.0.0", reason: null },
    npmRole: "npm is not required at runtime",
  },
};

function BridgeOwner() {
  useDevBridge();
  return <main>About is closed</main>;
}

beforeEach(() => {
  vi.clearAllMocks();
  bridge.handler = null;
  vi.mocked(getAboutInfo).mockResolvedValue(about);
  vi.mocked(getMemorySnapshot).mockResolvedValue(memorySnapshot());
});

describe("retained bridge memory export", () => {
  it("samples current review roots after native collection with About closed, preserving privacy and state", async () => {
    const store = createTestStore();
    store.dispatch(piRpcSlice.actions.sessionConnecting("SECRET_SESSION"));
    store.dispatch(
      piRpcSlice.actions.userInputSent({ sessionId: "SECRET_SESSION", text: "SECRET_PROMPT" }),
    );
    renderWithProviders(<BridgeOwner />, { store });
    await waitFor(() => expect(bridge.handler).not.toBeNull());
    let resolveMemory!: (value: ReturnType<typeof memorySnapshot>) => void;
    vi.mocked(getMemorySnapshot).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveMemory = resolve;
      }),
    );
    act(() => bridge.handler!({ type: "memory-diagnostic-export", requestId: "memory-test" }));
    await waitFor(() => expect(getMemorySnapshot).toHaveBeenCalledOnce());
    act(() =>
      store.dispatch(
        tabsSlice.actions.tabOpened({
          id: "project:SECRET_PATH",
          path: "SECRET_PATH",
          name: "SECRET_NAME",
          content: "SECRET_CONTENT",
          savedContent: "SECRET_CONTENT",
          isDirty: false,
          language: "text",
          isMarkdown: false,
          isImage: false,
          imageUrl: null,
          isReadOnly: false,
          kind: "project-file",
        }),
      ),
    );
    const before = store.getState();
    await act(async () => resolveMemory(memorySnapshot()));
    await waitFor(() => expect(bridge.report).toHaveBeenCalledOnce());
    const [request, result] = bridge.report.mock.calls[0];
    expect(request).toBe("memory-test");
    expect(result.ok).toBe(true);
    expect(result.export.schemaVersion).toBe("pivan.memory-diagnostic.v2");
    expect(result.export.generatedVia).toBe("dev-bridge");
    expect(result.export).not.toHaveProperty("profiler");
    expect(result.export.bounds.rawPromptContentIncluded).toBe(false);
    expect(result.export.dom.toolOutputViewports).toEqual([]);
    expect(result.export.dom.lifecycle).toMatchObject({
      piRpcSessionCount: 1,
      activityLogEntryCount: 1,
    });
    expect(result.export.dom.lifecycle.sessionSummaries).toEqual([
      expect.objectContaining({
        ordinal: 1,
        activityLogEntryCount: 1,
        activityLogTypeCounts: [{ value: "user-input", count: 1 }],
      }),
    ]);
    expect(result.export.ownership.editor).toMatchObject({
      tabs: 1,
      contentChars: 14,
      savedContentChars: 14,
      truncated: false,
    });
    expect(result.export.ownership).not.toHaveProperty("agentDiff");
    expect(result.export.ownership).not.toHaveProperty("indexedDiff");
    expect(JSON.stringify(result.export)).not.toMatch(/SECRET|rss/i);
    expect(store.getState()).toEqual(before);
    expect(store.getState().tabs.order).toEqual(["project:SECRET_PATH"]);
    expect(document.querySelector(".about-modal")).toBeNull();
  });

  it("reports native sampling failure without changing the store or opening About", async () => {
    const store = createTestStore();
    const before = store.getState();
    vi.mocked(getMemorySnapshot).mockRejectedValueOnce(new Error("snapshot unavailable"));
    renderWithProviders(<BridgeOwner />, { store });
    await waitFor(() => expect(bridge.handler).not.toBeNull());
    await act(async () =>
      bridge.handler!({ type: "memory-diagnostic-export", requestId: "failure-test" }),
    );
    await waitFor(() => expect(bridge.report).toHaveBeenCalledOnce());
    expect(bridge.report.mock.calls[0][1]).toMatchObject({
      ok: false,
      error: "snapshot unavailable",
    });
    expect(store.getState()).toEqual(before);
    expect(document.querySelector(".about-modal")).toBeNull();
  });
});
