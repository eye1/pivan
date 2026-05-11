import { describe, it, expect } from "vitest";
import { resolveTerminalCwd, formatTerminalSessionLabel } from "../parsers/terminal-helpers";

// ---------------------------------------------------------------------------
// resolveTerminalCwd
// ---------------------------------------------------------------------------

describe("resolveTerminalCwd", () => {
  it("returns the task directory when a task path is selected", () => {
    const cwd = resolveTerminalCwd("/ws", null, "/ws/epics/E0007/T048/v1/trace.md");
    expect(cwd).toBe("/ws/epics/E0007/T048/v1");
  });

  it("returns workspace root when task path is null", () => {
    const cwd = resolveTerminalCwd("/ws", null, null);
    expect(cwd).toBe("/ws");
  });

  it("returns null when workspace root is null and no task path", () => {
    const cwd = resolveTerminalCwd(null, null, null);
    expect(cwd).toBeNull();
  });

  it("returns workspace root when task path is null and workspace root is set", () => {
    const cwd = resolveTerminalCwd("/home/project", null, null);
    expect(cwd).toBe("/home/project");
  });

  it("prefers task path over workspace root", () => {
    const cwd = resolveTerminalCwd("/ws", null, "/ws/epics/E0007/T068/checklist.md");
    expect(cwd).toBe("/ws/epics/E0007/T068");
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
