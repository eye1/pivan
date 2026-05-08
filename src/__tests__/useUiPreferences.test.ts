import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useUiPreferences } from "../hooks/useUiPreferences";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../parsers", () => ({
  readStoredSidebarView: vi.fn(() => "tasks"),
  readStoredNumber: vi.fn((_key: string, fallback: number) => fallback),
  readStoredBoolean: vi.fn((_key: string, fallback: boolean) => fallback),
  readStoredCockpitRailPanel: vi.fn(() => "checklist"),
}));

// ---------------------------------------------------------------------------
// useUiPreferences
// ---------------------------------------------------------------------------

describe("useUiPreferences", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns default sidebarView 'tasks'", () => {
    const { result } = renderHook(() => useUiPreferences());
    expect(result.current.sidebarView).toBe("tasks");
  });

  it("returns default sidebarWidth 320", () => {
    const { result } = renderHook(() => useUiPreferences());
    expect(result.current.sidebarWidth).toBe(320);
  });

  it("returns default terminalHeight 260", () => {
    const { result } = renderHook(() => useUiPreferences());
    expect(result.current.terminalHeight).toBe(260);
  });

  it("returns default hideDone false", () => {
    const { result } = renderHook(() => useUiPreferences());
    expect(result.current.hideDone).toBe(false);
  });

  it("persists sidebarView to localStorage on change", () => {
    const { result } = renderHook(() => useUiPreferences());
    act(() => result.current.setSidebarView("project"));
    expect(localStorage.getItem("repohub-gui.sidebar-view")).toBe("project");
  });

  it("persists sidebarWidth to localStorage on change", () => {
    const { result } = renderHook(() => useUiPreferences());
    act(() => result.current.setSidebarWidth(400));
    expect(localStorage.getItem("repohub-gui.sidebar-width")).toBe("400");
  });

  it("persists terminalHeight to localStorage on change", () => {
    const { result } = renderHook(() => useUiPreferences());
    act(() => result.current.setTerminalHeight(300));
    expect(localStorage.getItem("repohub-gui.terminal-height")).toBe("300");
  });

  it("persists hideDone to localStorage on toggle", () => {
    const { result } = renderHook(() => useUiPreferences());
    act(() => result.current.setHideDone(true));
    expect(localStorage.getItem("repohub-gui.hide-done")).toBe("true");
  });

  it("persists cockpit rail expanded state", () => {
    const { result } = renderHook(() => useUiPreferences());
    act(() => result.current.setIsCockpitRailExpanded(true));
    expect(localStorage.getItem("repohub-gui.cockpit-rail-expanded")).toBe("true");
  });

  it("persists cockpit rail panel selection", () => {
    const { result } = renderHook(() => useUiPreferences());
    act(() => result.current.setActiveCockpitRailPanel("trace"));
    expect(localStorage.getItem("repohub-gui.cockpit-rail-panel")).toBe("trace");
  });
});
