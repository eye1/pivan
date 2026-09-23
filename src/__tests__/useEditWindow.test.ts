import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useEditWindow } from "../shared/ui/useEditWindow";
import { DIFF_EDIT_WINDOW_SIZE } from "../features/cockpit/domain/cockpit";
import type { EditRecord } from "../shared/cockpitFacts";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEdits(count: number): EditRecord[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: 1000 + i * 100,
    before: `before ${i}`,
    after: `after ${i}`,
  }));
}

// ---------------------------------------------------------------------------
// useEditWindow — internal mode
// ---------------------------------------------------------------------------

describe("useEditWindow (internal mode)", () => {
  it("defaults to 'total' for multi-edit files", () => {
    const edits = makeEdits(3);
    const { result } = renderHook(() => useEditWindow(edits));
    expect(result.current.selectedEditIdx).toBe("total");
  });

  it("defaults to latest edit when total mode is disabled", () => {
    const edits = makeEdits(3);
    const { result } = renderHook(() =>
      useEditWindow(edits, undefined, undefined, { allowTotal: false }),
    );
    expect(result.current.selectedEditIdx).toBe(2);
    expect(result.current.original).toBe("before 2");
    expect(result.current.modified).toBe("after 2");
  });

  it("defaults to index 0 for single-edit files", () => {
    const edits = makeEdits(1);
    const { result } = renderHook(() => useEditWindow(edits));
    expect(result.current.selectedEditIdx).toBe(0);
  });

  it("defaults to index 0 for zero edits", () => {
    const { result } = renderHook(() => useEditWindow([]));
    expect(result.current.selectedEditIdx).toBe(0);
  });

  it("windowStart is at newest edits for > window size", () => {
    const edits = makeEdits(10);
    const { result } = renderHook(() => useEditWindow(edits));
    expect(result.current.windowStart).toBe(10 - DIFF_EDIT_WINDOW_SIZE);
  });

  it("windowStart is 0 for ≤ window size", () => {
    const edits = makeEdits(3);
    const { result } = renderHook(() => useEditWindow(edits));
    expect(result.current.windowStart).toBe(0);
  });

  it("'total' mode returns first before and last after", () => {
    const edits = makeEdits(3);
    const { result } = renderHook(() => useEditWindow(edits));
    expect(result.current.original).toBe("before 0");
    expect(result.current.modified).toBe("after 2");
  });

  it("specific index returns that edit's before/after", () => {
    const edits = makeEdits(3);
    const { result } = renderHook(() => useEditWindow(edits));
    act(() => result.current.setSelectedEditIdx!(1));
    expect(result.current.original).toBe("before 1");
    expect(result.current.modified).toBe("after 1");
  });

  it("returns empty strings for out-of-bounds index", () => {
    const edits = makeEdits(2);
    const { result } = renderHook(() => useEditWindow(edits));
    act(() => result.current.setSelectedEditIdx!(5));
    expect(result.current.original).toBe("");
    expect(result.current.modified).toBe("");
  });

  it("setWindowStart changes window", () => {
    const edits = makeEdits(10);
    const { result } = renderHook(() => useEditWindow(edits));
    act(() => result.current.setWindowStart!(2));
    expect(result.current.windowStart).toBe(2);
    expect(result.current.visibleEdits[0].ts).toBe(1200);
  });

  it("olderCount and newerCount are correct in middle of list", () => {
    const edits = makeEdits(10);
    const { result } = renderHook(() => useEditWindow(edits));
    act(() => result.current.setWindowStart!(3));
    expect(result.current.olderCount).toBe(3);
    expect(result.current.newerCount).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// useEditWindow — external mode
// ---------------------------------------------------------------------------

describe("useEditWindow (external mode)", () => {
  it("derives visibleEdits from external state", () => {
    const edits = makeEdits(8);
    const { result } = renderHook(() => useEditWindow(edits, "total", 3));
    expect(result.current.visibleEdits).toHaveLength(5);
    expect(result.current.olderCount).toBe(3);
    expect(result.current.newerCount).toBe(0);
  });

  it("does not expose internal setters in external mode", () => {
    const edits = makeEdits(3);
    const { result } = renderHook(() => useEditWindow(edits, 0, 0));
    expect((result.current as any).selectedEditIdx).toBeUndefined();
    expect((result.current as any).setSelectedEditIdx).toBeUndefined();
  });
});
