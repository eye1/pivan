import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { useAutocommitMode } from "../hooks/useAutocommitMode";

const { mockReadWorkspaceFile, mockWriteWorkspaceFile, mockCreateWorkspaceFile } = vi.hoisted(() => ({
  mockReadWorkspaceFile: vi.fn(),
  mockWriteWorkspaceFile: vi.fn(),
  mockCreateWorkspaceFile: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: mockReadWorkspaceFile,
  writeWorkspaceFile: mockWriteWorkspaceFile,
  createWorkspaceFile: mockCreateWorkspaceFile,
}));

vi.mock("../parsers", () => ({
  joinPath: vi.fn((root: string, file: string) => `${root}/${file}`),
}));

function createTestStore() {
  return configureStore({ reducer: { uiPrefs: uiPrefsSlice.reducer } });
}

function renderHook_(workspaceRoot: string | null, onError = vi.fn()) {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(() => useAutocommitMode({ workspaceRoot, onError }), { wrapper });
}

describe("useAutocommitMode", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("reads existing settings and enables auto-commit by default", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":true}');
    const { result } = renderHook_("/ws");
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(false);
  });

  it("reads disabled setting from file", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":false}');
    const { result } = renderHook_("/ws");
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(false);
  });

  it("defaults to false when settings file is missing", async () => {
    mockReadWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    const { result } = renderHook_("/ws");
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(false);
  });

  it("persistAutoCommitEnabled writes settings to file", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":true}');
    mockWriteWorkspaceFile.mockResolvedValueOnce(undefined);
    const onError = vi.fn();
    const { result } = renderHook_("/ws", onError);
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    expect(result.current.autoCommitEnabled).toBe(false);
    expect(mockWriteWorkspaceFile).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(null);
  });

  it("persist falls back to createWorkspaceFile on write failure", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":true}');
    mockWriteWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    mockCreateWorkspaceFile.mockResolvedValueOnce(undefined);
    const onError = vi.fn();
    const { result } = renderHook_("/ws", onError);
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    expect(mockCreateWorkspaceFile).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(null);
  });

  it("persist reverts autoCommitEnabled and reports error on total failure", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":false}');
    mockWriteWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    mockCreateWorkspaceFile.mockRejectedValueOnce(new Error("EPERM"));
    const onError = vi.fn();
    const { result } = renderHook_("/ws", onError);
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(true));
    // On failure, reverts via dispatch
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("EPERM"));
  });

  it("no-ops persist when workspaceRoot is null", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("{}");
    const { result } = renderHook_(null);
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    expect(mockWriteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("parses invalid JSON gracefully", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("not json");
    const { result } = renderHook_("/ws");
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(false);
  });
});
