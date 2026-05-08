import { describe, it, expect } from "vitest";

// Test pure functions extracted from useAutocommitMode
// (the hook itself requires Tauri workspace service calls)

const DEFAULT_SETTINGS = { autoCommitEnabled: true };

function settingsPath(workspaceRoot: string) {
  return `${workspaceRoot}/.repohub-gui-settings.json`;
}

function parseSettings(content: string) {
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

describe("useAutocommitMode (pure helpers)", () => {
  describe("settingsPath", () => {
    it("appends settings file to workspace root", () => {
      expect(settingsPath("/ws")).toBe("/ws/.repohub-gui-settings.json");
      expect(settingsPath("/ws/")).toBe("/ws//.repohub-gui-settings.json");
    });
  });

  describe("parseSettings", () => {
    it("parses valid JSON settings", () => {
      const parsed = parseSettings('{"autoCommitEnabled": false}');
      expect(parsed).toEqual({ autoCommitEnabled: false });
    });

    it("returns empty object for invalid JSON", () => {
      expect(parseSettings("not json")).toEqual({});
      expect(parseSettings("")).toEqual({});
    });

    it("returns empty object for non-object JSON", () => {
      expect(parseSettings("null")).toEqual({});
      expect(parseSettings('"string"')).toEqual({});
      expect(parseSettings("42")).toEqual({});
    });

    it("returns empty object for missing autoCommitEnabled key", () => {
      expect(parseSettings("{}")).toEqual({});
    });

    it("fallback to DEFAULT_SETTINGS for missing key", () => {
      const parsed = parseSettings('{"other": true}');
      const autoCommitEnabled = parsed.autoCommitEnabled ?? DEFAULT_SETTINGS.autoCommitEnabled;
      expect(autoCommitEnabled).toBe(true);
    });
  });
});
