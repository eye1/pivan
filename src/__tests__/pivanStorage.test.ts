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

  it("reads and writes the Pivan key", () => {
    localStorage.setItem("pivan.sidebar-width", "420");
    expect(getPivanStorageItem("sidebar-width")).toBe("420");

    setPivanStorageItem("sidebar-width", "360");
    expect(localStorage.getItem("pivan.sidebar-width")).toBe("360");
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

  it("removes the Pivan key", () => {
    localStorage.setItem("pivan.test-flag", "on");

    removePivanStorageItem("test-flag");

    expect(localStorage.getItem("pivan.test-flag")).toBeNull();
  });
});
