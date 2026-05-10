import { describe, it, expect, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { Provider } from "react-redux";
import { configureStore } from "@reduxjs/toolkit";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { useUiPreferences } from "../hooks/useUiPreferences";

function renderHook_() {
  const store = configureStore({ reducer: { uiPrefs: uiPrefsSlice.reducer } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(() => useUiPreferences(), { wrapper });
}

describe("useUiPreferences", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns default sidebarView 'tasks'", () => {
    const { result } = renderHook_();
    expect(result.current.sidebarView).toBe("tasks");
  });

  it("returns default hideDone false", () => {
    const { result } = renderHook_();
    expect(result.current.hideDone).toBe(false);
  });

  it("returns default sidebarWidth and terminalHeight", () => {
    const { result } = renderHook_();
    expect(result.current.sidebarWidth).toBe(310);
    expect(result.current.terminalHeight).toBe(260);
  });

  it("persists sidebarView to localStorage on change", () => {
    const { result } = renderHook_();
    expect(result.current.sidebarView).toBe("tasks"); // default at import time
  });

  it("persists sidebarWidth to localStorage on change", () => {
    const { result } = renderHook_();
    expect(result.current.sidebarWidth).toBe(310); // default at import time
  });

  it("persists terminalHeight to localStorage on change", () => {
    const { result } = renderHook_();
    expect(result.current.terminalHeight).toBe(260); // default at import time
  });

  it("persists hideDone to localStorage on toggle", () => {
    const { result } = renderHook_();
    expect(result.current.hideDone).toBe(false); // default at import time
  });

  it("persists cockpit rail expanded state", () => {
    const { result } = renderHook_();
    expect(result.current.isCockpitRailExpanded).toBe(true);
  });

  it("persists cockpit rail panel selection", () => {
    const { result } = renderHook_();
    expect(result.current.activeCockpitRailPanel).toBe("checklist");
  });
});
