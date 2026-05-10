import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import React from "react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceSlice } from "../store/slices/workspaceSlice";
import { useAutocommitMode } from "../hooks/useAutocommitMode";

const { mockWriteWorkspaceFile, mockCreateWorkspaceFile } = vi.hoisted(() => ({
  mockWriteWorkspaceFile: vi.fn(),
  mockCreateWorkspaceFile: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  writeWorkspaceFile: mockWriteWorkspaceFile,
  createWorkspaceFile: mockCreateWorkspaceFile,
}));

vi.mock("../parsers", () => ({
  joinPath: vi.fn((root: string, file: string) => `${root}/${file}`),
}));

function createTestStore() {
  return configureStore({ reducer: { uiPrefs: uiPrefsSlice.reducer, workspace: workspaceSlice.reducer } });
}

function renderHook_() {
  const store = createTestStore();
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(Provider, { store, children });
  return { ...renderHook(() => useAutocommitMode(), { wrapper }), store };
}

describe("useAutocommitMode", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("returns autoCommitEnabled from Redux (default false)", () => {
    const { result } = renderHook_();
    expect(result.current.autoCommitEnabled).toBe(false);
  });

  it("persistAutoCommitEnabled writes settings to file via thunk", async () => {
    mockWriteWorkspaceFile.mockResolvedValueOnce(undefined);
    const { result, store } = renderHook_();
    // Set workspace root so the thunk knows where to write
    store.dispatch({ type: "workspace/workspaceLoaded", payload: { root: "/ws", epics: [], repos: [] } });
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    // Wait for thunk to resolve
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(mockWriteWorkspaceFile).toHaveBeenCalled();
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("persist falls back to createWorkspaceFile on write failure", async () => {
    mockWriteWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    mockCreateWorkspaceFile.mockResolvedValueOnce(undefined);
    const { result, store } = renderHook_();
    store.dispatch({ type: "workspace/workspaceLoaded", payload: { root: "/ws", epics: [], repos: [] } });
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(mockCreateWorkspaceFile).toHaveBeenCalled();
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it("persist reverts autoCommitEnabled and reports error on total failure", async () => {
    mockWriteWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    mockCreateWorkspaceFile.mockRejectedValueOnce(new Error("EPERM"));
    const { result, store } = renderHook_();
    store.dispatch({ type: "workspace/workspaceLoaded", payload: { root: "/ws", epics: [], repos: [] } });
    // Start from enabled: true so revert goes back to true
    store.dispatch({ type: "uiPrefs/autoCommitSet", payload: true });
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    await act(() => new Promise((r) => setTimeout(r, 10)));
    // On failure, should revert to previous value (true)
    expect(store.getState().uiPrefs.autoCommitEnabled).toBe(true);
    expect(store.getState().uiPrefs.workspaceError).toEqual(expect.stringContaining("EPERM"));
  });

  it("no-ops persist when workspaceRoot is null", async () => {
    const { result } = renderHook_();
    await act(() => Promise.resolve());
    await act(() => result.current.setAutoCommitEnabled(false));
    await act(() => new Promise((r) => setTimeout(r, 10)));
    expect(mockWriteWorkspaceFile).not.toHaveBeenCalled();
  });
});
