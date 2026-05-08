import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useAutocommitMode } from "../hooks/useAutocommitMode";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const {
  mockReadWorkspaceFile,
  mockWriteWorkspaceFile,
  mockCreateWorkspaceFile,
} = vi.hoisted(() => ({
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

// ---------------------------------------------------------------------------
// useAutocommitMode
// ---------------------------------------------------------------------------

describe("useAutocommitMode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads existing settings and enables auto-commit by default", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":true}');
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError: vi.fn() }),
    );
    // Wait for the useEffect to resolve
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(true);
  });

  it("reads disabled setting from file", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":false}');
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError: vi.fn() }),
    );
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(false);
  });

  it("defaults to true when settings file is missing", async () => {
    mockReadWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    mockCreateWorkspaceFile.mockResolvedValueOnce(undefined);
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError: vi.fn() }),
    );
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(true);
  });

  it("persistAutoCommitEnabled writes settings to file", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":true}');
    mockWriteWorkspaceFile.mockResolvedValueOnce(undefined);
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError }),
    );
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
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError }),
    );
    await act(() => Promise.resolve());

    await act(() => result.current.setAutoCommitEnabled(false));

    expect(mockCreateWorkspaceFile).toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(null);
  });

  it("persist reverts autoCommitEnabled and reports error on total failure", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{"autoCommitEnabled":true}');
    mockWriteWorkspaceFile.mockRejectedValueOnce(new Error("ENOENT"));
    mockCreateWorkspaceFile.mockRejectedValueOnce(new Error("EPERM"));
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError }),
    );
    await act(() => Promise.resolve());

    await act(() => result.current.setAutoCommitEnabled(false));

    expect(result.current.autoCommitEnabled).toBe(true); // reverted
    expect(onError).toHaveBeenCalledWith(expect.stringContaining("EPERM"));
  });

  it("no-ops persist when workspaceRoot is null", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce('{}');
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: null, onError: vi.fn() }),
    );
    await act(() => Promise.resolve());

    await act(() => result.current.setAutoCommitEnabled(false));

    expect(mockWriteWorkspaceFile).not.toHaveBeenCalled();
  });

  it("parses invalid JSON gracefully", async () => {
    mockReadWorkspaceFile.mockResolvedValueOnce("not json");
    const { result } = renderHook(() =>
      useAutocommitMode({ workspaceRoot: "/ws", onError: vi.fn() }),
    );
    await act(() => Promise.resolve());
    expect(result.current.autoCommitEnabled).toBe(true); // fallback default
  });
});
