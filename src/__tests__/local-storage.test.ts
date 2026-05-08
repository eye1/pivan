import { describe, it, expect, beforeEach } from "vitest";
import {
  readStoredBoolean,
  readStoredNumber,
  readStoredSidebarView,
  readStoredCockpitRailPanel,
} from "../parsers/local-storage";

// ---------------------------------------------------------------------------
// local-storage helpers
// ---------------------------------------------------------------------------

describe("localStorage helpers", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  // -- readStoredBoolean ----------------------------------------------------

  describe("readStoredBoolean", () => {
    it("returns true when stored value is 'true'", () => {
      localStorage.setItem("key", "true");
      expect(readStoredBoolean("key", false)).toBe(true);
    });

    it("returns false when stored value is 'false'", () => {
      localStorage.setItem("key", "false");
      expect(readStoredBoolean("key", true)).toBe(false);
    });

    it("returns fallback when key is missing", () => {
      expect(readStoredBoolean("missing", true)).toBe(true);
      expect(readStoredBoolean("missing", false)).toBe(false);
    });

    it("returns fallback when value is not 'true' or 'false'", () => {
      localStorage.setItem("key", "garbage");
      expect(readStoredBoolean("key", true)).toBe(true);
    });
  });

  // -- readStoredNumber -----------------------------------------------------

  describe("readStoredNumber", () => {
    it("returns parsed number", () => {
      localStorage.setItem("key", "42");
      expect(readStoredNumber("key", 0)).toBe(42);
    });

    it("returns fallback for NaN", () => {
      localStorage.setItem("key", "abc");
      expect(readStoredNumber("key", 100)).toBe(100);
    });

    it("returns fallback for zero", () => {
      localStorage.setItem("key", "0");
      expect(readStoredNumber("key", 100)).toBe(100);
    });

    it("returns fallback for negative", () => {
      localStorage.setItem("key", "-5");
      expect(readStoredNumber("key", 100)).toBe(100);
    });

    it("returns fallback for missing key", () => {
      expect(readStoredNumber("missing", 320)).toBe(320);
    });
  });

  // -- readStoredSidebarView -------------------------------------------------

  describe("readStoredSidebarView", () => {
    it("returns 'project' when stored", () => {
      localStorage.setItem("repohub-gui.sidebar-view", "project");
      expect(readStoredSidebarView()).toBe("project");
    });

    it("returns 'tasks' when stored", () => {
      localStorage.setItem("repohub-gui.sidebar-view", "tasks");
      expect(readStoredSidebarView()).toBe("tasks");
    });

    it("returns 'diff' when stored", () => {
      localStorage.setItem("repohub-gui.sidebar-view", "diff");
      expect(readStoredSidebarView()).toBe("diff");
    });

    it("defaults to 'tasks' for invalid value", () => {
      localStorage.setItem("repohub-gui.sidebar-view", "invalid");
      expect(readStoredSidebarView()).toBe("tasks");
    });

    it("defaults to 'tasks' for missing key", () => {
      expect(readStoredSidebarView()).toBe("tasks");
    });
  });

  // -- readStoredCockpitRailPanel --------------------------------------------

  describe("readStoredCockpitRailPanel", () => {
    it("returns 'trace' when stored", () => {
      localStorage.setItem("repohub-gui.cockpit-rail-panel", "trace");
      expect(readStoredCockpitRailPanel()).toBe("trace");
    });

    it("defaults to 'checklist'", () => {
      localStorage.setItem("repohub-gui.cockpit-rail-panel", "unknown");
      expect(readStoredCockpitRailPanel()).toBe("checklist");
    });

    it("defaults to 'checklist' for missing key", () => {
      expect(readStoredCockpitRailPanel()).toBe("checklist");
    });
  });
});
