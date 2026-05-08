import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useTabFileOpening } from "../hooks/useTabFileOpening";
import { makeTaskSummary } from "./factories";
import type { OpenTab, TaskSummary } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const {
  mockReadWorkspaceFile,
  mockReadWorkspaceAssetDataUrl,
  mockOpenWorkspacePathInDefaultApp,
} = vi.hoisted(() => ({
  mockReadWorkspaceFile: vi.fn(),
  mockReadWorkspaceAssetDataUrl: vi.fn(),
  mockOpenWorkspacePathInDefaultApp: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  readWorkspaceFile: mockReadWorkspaceFile,
  readWorkspaceAssetDataUrl: mockReadWorkspaceAssetDataUrl,
  openWorkspacePathInDefaultApp: mockOpenWorkspacePathInDefaultApp,
}));

vi.mock("../parsers", () => ({
  buildTabId: vi.fn((path: string, source: string) => `${source}:${path}`),
  inferLanguage: vi.fn(() => "typescript"),
  isImagePath: vi.fn((path: string) => path.endsWith(".png") || path.endsWith(".jpg")),
  isTextPreviewPath: vi.fn((path: string) => !path.endsWith(".bin")),
  joinPath: vi.fn((base: string, ...parts: string[]) => `${base}/${parts.join("/")}`),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderHook_(overrides: Partial<Parameters<typeof useTabFileOpening>[0]> = {}) {
  const props: Parameters<typeof useTabFileOpening>[0] = {
    openTabs: [],
    setOpenTabs: vi.fn(),
    setActiveTabId: vi.fn(),
    setWorkspaceError: vi.fn(),
    ...overrides,
  };
  return { ...renderHook(() => useTabFileOpening(props)), props };
}

// ---------------------------------------------------------------------------
// useTabFileOpening
// ---------------------------------------------------------------------------

describe("useTabFileOpening", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -- openFile: text file --------------------------------------------------

  it("openFile opens a text file as a project tab", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("file content");
    const setOpenTabs = vi.fn((fn) => fn([]));
    const setActiveTabId = vi.fn();

    const { result } = renderHook_({ setOpenTabs, setActiveTabId });

    await act(() => result.current.openFile("/ws/src/App.tsx"));

    expect(mockReadWorkspaceFile).toHaveBeenCalledWith("/ws/src/App.tsx");
    expect(setOpenTabs).toHaveBeenCalled();
  });

  // -- openFile: existing tab ------------------------------------------------

  it("openFile activates existing tab instead of reopening", async () => {
    const existingTab = { id: "project:/ws/src/App.tsx", path: "/ws/src/App.tsx" } as OpenTab;
    const setActiveTabId = vi.fn();

    const { result } = renderHook_({ openTabs: [existingTab], setActiveTabId });

    await act(() => result.current.openFile("/ws/src/App.tsx"));

    expect(setActiveTabId).toHaveBeenCalledWith("project:/ws/src/App.tsx");
  });

  // -- openFile: image file --------------------------------------------------

  it("openFile opens image file with data URL", async () => {
    mockReadWorkspaceAssetDataUrl.mockResolvedValueOnce("data:image/png;base64,abc");
    const setOpenTabs = vi.fn((fn) => fn([]));

    const { result } = renderHook_({ setOpenTabs });

    await act(() => result.current.openFile("/ws/src/screenshot.png"));

    expect(mockReadWorkspaceAssetDataUrl).toHaveBeenCalled();
    expect(setOpenTabs).toHaveBeenCalled();
  });

  // -- openFile: binary file -------------------------------------------------

  it("openFile opens non-previewable files in default app", async () => {
    mockOpenWorkspacePathInDefaultApp.mockResolvedValueOnce(undefined);
    const setWorkspaceError = vi.fn();

    const { result } = renderHook_({ setWorkspaceError });

    await act(() => result.current.openFile("/ws/src/data.bin"));

    expect(mockOpenWorkspacePathInDefaultApp).toHaveBeenCalledWith("/ws/src/data.bin");
    expect(setWorkspaceError).toHaveBeenCalledWith(null);
  });

  // -- openFile: error -------------------------------------------------------

  it("openFile sets workspace error on failure", async () => {
    mockReadWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    const setWorkspaceError = vi.fn();

    const { result } = renderHook_({ setWorkspaceError });

    await act(() => result.current.openFile("/ws/src/missing.ts"));

    expect(setWorkspaceError).toHaveBeenCalledWith(expect.stringContaining("ENOENT"));
  });

  // -- openTaskArtifactForTask: checklist ------------------------------------

  it("openTaskArtifactForTask opens checklist from task path", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("checklist content");
    const setOpenTabs = vi.fn((fn) => fn([]));
    const task = makeTaskSummary({ path: "/ws/epics/E0007/T001" });

    const { result } = renderHook_({ setOpenTabs });

    await act(() => result.current.openTaskArtifactForTask(task, "checklist.md"));

    expect(mockReadWorkspaceFile).toHaveBeenCalledWith("/ws/epics/E0007/T001/checklist.md");
  });

  // -- openTaskArtifactForTask: plan/trace with version -----------------------

  it("openTaskArtifactForTask opens plan from latest version folder", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("plan content");
    const setOpenTabs = vi.fn((fn) => fn([]));
    const task = makeTaskSummary({ path: "/ws/epics/E0007/T001", latestVersion: "v2" });

    const { result } = renderHook_({ setOpenTabs });

    await act(() => result.current.openTaskArtifactForTask(task, "plan.md"));

    expect(mockReadWorkspaceFile).toHaveBeenCalledWith("/ws/epics/E0007/T001/v2/plan.md");
  });

  // -- openTaskArtifactForTask: no version -----------------------------------

  it("openTaskArtifactForTask returns early when no latestVersion for non-checklist", async () => {
    const task = makeTaskSummary({ path: "/ws/epics/E0007/T001", latestVersion: null });

    const { result } = renderHook_();

    await act(() => result.current.openTaskArtifactForTask(task, "plan.md"));

    expect(mockReadWorkspaceFile).not.toHaveBeenCalled();
  });
});
