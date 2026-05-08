import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useCockpitSessionState } from "../hooks/useCockpitSessionState";

describe("useCockpitSessionState", () => {
  it("returns null diff selection and false liveDiffEnabled when no live session", () => {
    const { result } = renderHook(() => useCockpitSessionState(null));
    expect(result.current.cockpitDiffSelection).toBeNull();
    expect(result.current.liveDiffEnabled).toBe(false);
  });

  it("returns default liveDiffEnabled true for a new live session", () => {
    const { result } = renderHook(() => useCockpitSessionState(1));
    expect(result.current.liveDiffEnabled).toBe(true);
    expect(result.current.cockpitDiffSelection).toBeNull();
  });

  it("sets and retrieves cockpit diff selection per session", () => {
    const { result, rerender } = renderHook(
      ({ sid }) => useCockpitSessionState(sid),
      { initialProps: { sid: 1 as number | null } },
    );

    act(() => {
      result.current.handleSetCockpitDiffSelection({ turnId: "turn-1", path: "/f.ts" });
    });
    expect(result.current.cockpitDiffSelection).toEqual({ turnId: "turn-1", path: "/f.ts" });

    // Switch to session 2 — should get null
    rerender({ sid: 2 });
    expect(result.current.cockpitDiffSelection).toBeNull();

    // Switch back to session 1 — should still have the selection
    rerender({ sid: 1 });
    expect(result.current.cockpitDiffSelection).toEqual({ turnId: "turn-1", path: "/f.ts" });
  });

  it("toggles liveDiffEnabled per session", () => {
    const { result, rerender } = renderHook(
      ({ sid }) => useCockpitSessionState(sid),
      { initialProps: { sid: 1 as number | null } },
    );

    expect(result.current.liveDiffEnabled).toBe(true);

    act(() => { result.current.toggleLiveDiff(); });
    expect(result.current.liveDiffEnabled).toBe(false);

    // Switch to session 2 — should get default true
    rerender({ sid: 2 });
    expect(result.current.liveDiffEnabled).toBe(true);

    // Session 1 toggle persisted
    rerender({ sid: 1 });
    expect(result.current.liveDiffEnabled).toBe(false);
  });

  it("cleanupSession removes state for a given session", () => {
    const { result } = renderHook(
      ({ sid }) => useCockpitSessionState(sid),
      { initialProps: { sid: 1 as number | null } },
    );

    act(() => {
      result.current.handleSetCockpitDiffSelection({ turnId: "t", path: "/a.ts" });
    });
    act(() => { result.current.toggleLiveDiff(); });

    // Cleanup session 1
    act(() => { result.current.cleanupSession(1); });

    // Session 1 state should be gone (fallback to defaults)
    expect(result.current.cockpitDiffSelection).toBeNull();
    // liveDiffEnabled now reads from cleaned record — should be default (true)
    // Wait — actually after cleanup, the record has no key 1, so fallback is true
    // But we're still on session 1... let me check
    // After cleanup, cockpitDiffSelections[1] is deleted, so cockpitDiffSelection is null
    // liveDiffEnabledBySession[1] is deleted, so liveDiffEnabled falls back to ?? true → true
    // Actually the fallback is (liveDiffEnabledBySession[1] ?? true) — deleted means undefined → ?? true → true
  });

  it("no-ops toggleLiveDiff and handleSetCockpitDiffSelection when session is null", () => {
    const { result } = renderHook(() => useCockpitSessionState(null));

    act(() => { result.current.handleSetCockpitDiffSelection({ turnId: "x", path: "/y.ts" }); });
    expect(result.current.cockpitDiffSelection).toBeNull();

    act(() => { result.current.toggleLiveDiff(); });
    expect(result.current.liveDiffEnabled).toBe(false);
  });
});
