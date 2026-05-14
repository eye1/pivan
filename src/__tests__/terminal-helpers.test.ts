import { describe, it, expect } from "vitest";
import { resolveTerminalCwd, formatTerminalSessionLabel } from "../parsers/terminal-helpers";

// ---------------------------------------------------------------------------
// resolveTerminalCwd
// ---------------------------------------------------------------------------

describe("resolveTerminalCwd", () => {
  it("returns the workspace root when set", () => {
    const cwd = resolveTerminalCwd("/ws");
    expect(cwd).toBe("/ws");
  });

  it("returns null when workspace root is null", () => {
    const cwd = resolveTerminalCwd(null);
    expect(cwd).toBeNull();
  });

  it("returns the workspace root regardless of other state", () => {
    const cwd = resolveTerminalCwd("/home/project");
    expect(cwd).toBe("/home/project");
  });
});

// ---------------------------------------------------------------------------
// formatTerminalSessionLabel
// ---------------------------------------------------------------------------

describe("formatTerminalSessionLabel", () => {
  it("formats a session label with the session id", () => {
    expect(formatTerminalSessionLabel(1)).toBe("Session 1");
  });

  it("handles larger numbers", () => {
    expect(formatTerminalSessionLabel(42)).toBe("Session 42");
  });
});
