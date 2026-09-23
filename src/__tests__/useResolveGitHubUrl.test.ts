import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useResolveGitHubUrl } from "../features/workspace/hooks/useResolveGitHubUrl";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockResolveGitHubUrl } = vi.hoisted(() => ({
  mockResolveGitHubUrl: vi.fn(),
}));
vi.mock("../services/git", () => ({
  resolveGitHubUrl: mockResolveGitHubUrl,
}));

// ---------------------------------------------------------------------------
// useResolveGitHubUrl
// ---------------------------------------------------------------------------

describe("useResolveGitHubUrl", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves a path to a GitHub URL", async () => {
    mockResolveGitHubUrl.mockResolvedValueOnce(
      "https://github.com/user/repo/blob/main/src/App.tsx",
    );
    const { result } = renderHook(() => useResolveGitHubUrl());

    const url = await act(() => result.current.resolve("/ws/repos/repo/src/App.tsx"));

    expect(url).toBe("https://github.com/user/repo/blob/main/src/App.tsx");
  });

  it("returns null when resolveGitHubUrl returns null", async () => {
    mockResolveGitHubUrl.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useResolveGitHubUrl());

    const url = await act(() => result.current.resolve("/ws/repos/repo/src/App.tsx"));

    expect(url).toBeNull();
  });

  it("returns null when service throws", async () => {
    mockResolveGitHubUrl.mockRejectedValueOnce(new Error("no remote"));
    const { result } = renderHook(() => useResolveGitHubUrl());

    const url = await act(() => result.current.resolve("/ws/repos/repo/src/App.tsx"));

    expect(url).toBeNull();
  });

  it("discards stale results when newer request started", async () => {
    // First call is slow, second call returns fast with a different result
    let resolveFirst!: (value: string | null) => void;
    const firstPromise = new Promise<string | null>((resolve) => {
      resolveFirst = resolve;
    });
    mockResolveGitHubUrl
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce("https://github.com/user/repo/blob/main/src/bar.ts");

    const { result } = renderHook(() => useResolveGitHubUrl());

    // Start first request (don't await) — capture promise inside sync act callback to avoid async-act warning
    let firstResult!: Promise<string | null>;
    act(() => {
      firstResult = result.current.resolve("/ws/repos/repo/src/foo.ts");
    });

    // Start second request before first resolves
    const secondResult = await act(() => result.current.resolve("/ws/repos/repo/src/bar.ts"));
    expect(secondResult).toBe("https://github.com/user/repo/blob/main/src/bar.ts");

    // Now resolve the first (stale) request
    resolveFirst!("https://github.com/user/repo/blob/main/src/foo.ts");
    const staleResult = await firstResult;
    expect(staleResult).toBeNull(); // stale result discarded
  });
});
