import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPivanStorageItem,
  removePivanStorageItem,
  setPivanStorageItem,
} from "../lib/pivanStorage";

describe("Pivan storage namespace", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("prefers the Pivan key when both namespaces exist", () => {
    localStorage.setItem("pivan.sidebar-width", "420");
    localStorage.setItem("repohub-gui.sidebar-width", "310");

    expect(getPivanStorageItem("sidebar-width")).toBe("420");
  });

  it("migrates a legacy value to the Pivan namespace", () => {
    localStorage.setItem("repohub-gui.hide-done", "true");

    expect(getPivanStorageItem("hide-done")).toBe("true");
    expect(localStorage.getItem("pivan.hide-done")).toBe("true");
    expect(localStorage.getItem("repohub-gui.hide-done")).toBeNull();
  });

  it("writes only the Pivan key and removes a legacy duplicate", () => {
    localStorage.setItem("repohub-gui.default-pi-model", '"legacy"');

    setPivanStorageItem("default-pi-model", '"current"');

    expect(localStorage.getItem("pivan.default-pi-model")).toBe('"current"');
    expect(localStorage.getItem("repohub-gui.default-pi-model")).toBeNull();
  });

  it("keeps preference updates usable when storage access is denied", () => {
    const storage = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Storage denied", "SecurityError");
    });
    try {
      expect(() => setPivanStorageItem("test", "current")).not.toThrow();
      expect(() => removePivanStorageItem("test")).not.toThrow();
      expect(getPivanStorageItem("test")).toBeNull();
    } finally {
      storage.mockRestore();
    }
  });

  it("removes both namespaces so a disabled legacy flag cannot be resurrected", () => {
    localStorage.setItem("pivan.ui-blocking-profiler", "on");
    localStorage.setItem("repohub-gui.ui-blocking-profiler", "on");

    removePivanStorageItem("ui-blocking-profiler");

    expect(localStorage.getItem("pivan.ui-blocking-profiler")).toBeNull();
    expect(localStorage.getItem("repohub-gui.ui-blocking-profiler")).toBeNull();
  });
});
