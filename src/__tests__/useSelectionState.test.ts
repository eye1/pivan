import { describe, it, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSelectionState } from "../hooks/useSelectionState";

// ---------------------------------------------------------------------------
// useSelectionState
// ---------------------------------------------------------------------------

describe("useSelectionState", () => {
  it("initialises with all nulls", () => {
    const { result } = renderHook(() => useSelectionState());
    expect(result.current.selectedEpicId).toBeNull();
    expect(result.current.selectedTaskPath).toBeNull();
    expect(result.current.browsedTaskPath).toBeNull();
  });

  it("setSelectedEpicId sets epic", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => result.current.setSelectedEpicId("E0007"));
    expect(result.current.selectedEpicId).toBe("E0007");
  });

  it("setSelectedEpicId supports function updater", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => result.current.setSelectedEpicId("E0007"));
    act(() => result.current.setSelectedEpicId((prev) => `${prev}-updated`));
    expect(result.current.selectedEpicId).toBe("E0007-updated");
  });

  it("setSelectedTaskPath sets task path", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => result.current.setSelectedTaskPath("/ws/epics/E0007/T048"));
    expect(result.current.selectedTaskPath).toBe("/ws/epics/E0007/T048");
  });

  it("setSelectedTaskPath supports function updater", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => result.current.setSelectedTaskPath("/ws/epics/E0007/T048"));
    act(() => result.current.setSelectedTaskPath((prev) => `${prev}/foo`));
    expect(result.current.selectedTaskPath).toBe("/ws/epics/E0007/T048/foo");
  });

  it("setBrowsedTaskPath sets browsed path", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => result.current.setBrowsedTaskPath("/ws/epics/E0007/T048/v1/plan.md"));
    expect(result.current.browsedTaskPath).toBe("/ws/epics/E0007/T048/v1/plan.md");
  });

  it("setting epic does not clear task", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => result.current.setSelectedTaskPath("/ws/epics/E0007/T048"));
    act(() => result.current.setSelectedEpicId("E0007"));
    expect(result.current.selectedTaskPath).toBe("/ws/epics/E0007/T048");
  });

  it("all three are independent", () => {
    const { result } = renderHook(() => useSelectionState());
    act(() => {
      result.current.setSelectedEpicId("E0007");
      result.current.setSelectedTaskPath("/ws/epics/E0007/T001");
      result.current.setBrowsedTaskPath("/ws/epics/E0007/T001/checklist.md");
    });
    expect(result.current.selectedEpicId).toBe("E0007");
    expect(result.current.selectedTaskPath).toBe("/ws/epics/E0007/T001");
    expect(result.current.browsedTaskPath).toBe("/ws/epics/E0007/T001/checklist.md");
  });
});
