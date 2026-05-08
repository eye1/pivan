import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCockpitLifecycle } from "../hooks/useCockpitLifecycle";
import { makeTaskSummary } from "./factories";
import type { OpenTab, TaskSummary } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const {
  mockReadWorkspaceFile,
} = vi.hoisted(() => ({
  mockReadWorkspaceFile: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  readWorkspaceFile: mockReadWorkspaceFile,
}));

vi.mock("../parsers", () => ({
  joinPath: vi.fn((base: string, ...parts: string[]) => `${base}/${parts.join("/")}`),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderHook_(overrides: Partial<Parameters<typeof useCockpitLifecycle>[0]> = {}) {
  const props: Parameters<typeof useCockpitLifecycle>[0] = {
    openTabs: [],
    setOpenTabs: vi.fn(),
    setActiveTabId: vi.fn(),
    selectedTask: null,
    setWorkspaceError: vi.fn(),
    ...overrides,
  };
  return { ...renderHook(() => useCockpitLifecycle(props)), props };
}

// ---------------------------------------------------------------------------
// useCockpitLifecycle
// ---------------------------------------------------------------------------

describe("useCockpitLifecycle", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("isLiveCockpitOpen returns false when cockpit not in tabs", () => {
    const { result } = renderHook_();
    expect(result.current.isLiveCockpitOpen).toBe(false);
  });

  it("isLiveCockpitOpen returns true when cockpit tab exists", () => {
    const cockpitTab = { id: "task-cockpit:live", kind: "live-cockpit" } as OpenTab;
    const { result } = renderHook_({ openTabs: [cockpitTab] });
    expect(result.current.isLiveCockpitOpen).toBe(true);
  });

  it("openTaskCockpitForTask opens cockpit with correct content", async () => {
    mockReadWorkspaceFile
      .mockResolvedValueOnce("checklist content")
      .mockResolvedValueOnce("trace content");
    const setOpenTabs = vi.fn((fn) => fn([]));
    const setActiveTabId = vi.fn();
    const task = makeTaskSummary({
      id: "T048", path: "/ws/epics/E0007/T048", latestVersion: "v2",
    });

    const { result } = renderHook_({ setOpenTabs, setActiveTabId, selectedTask: task });

    await act(() => result.current.openTaskCockpitForTask(task));

    expect(mockReadWorkspaceFile).toHaveBeenCalledTimes(2);
    expect(setOpenTabs).toHaveBeenCalled();
    expect(setActiveTabId).toHaveBeenCalledWith("task-cockpit:live");
  });

  it("openTaskCockpitForTask handles missing checklist gracefully", async () => {
    mockReadWorkspaceFile
      .mockRejectedValueOnce(new Error("ENOENT"))
      .mockResolvedValueOnce(null); // trace file
    const setOpenTabs = vi.fn((fn) => fn([]));
    const task = makeTaskSummary({ latestVersion: "v1", path: "/ws/epics/E0007/T001" });

    const { result } = renderHook_({ setOpenTabs, selectedTask: task });

    await act(() => result.current.openTaskCockpitForTask(task));

    // Still opens cockpit (checklist read failed but caught)
    expect(setOpenTabs).toHaveBeenCalled();
  });

  it("openTaskCockpitForTask with null task opens empty cockpit", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("");
    const setOpenTabs = vi.fn((fn) => fn([]));

    const { result } = renderHook_({ setOpenTabs });

    await act(() => result.current.openTaskCockpitForTask(null));

    expect(setOpenTabs).toHaveBeenCalled();
  });

  it("openTaskCockpit calls through to openTaskCockpitForTask", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("");
    const setOpenTabs = vi.fn((fn) => fn([]));
    const task = makeTaskSummary();

    const { result } = renderHook_({ setOpenTabs, selectedTask: task });

    await act(() => result.current.openTaskCockpit());

    expect(setOpenTabs).toHaveBeenCalled();
  });
});
