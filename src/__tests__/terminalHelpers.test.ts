import { describe, expect, it } from "vitest";
import { formatTerminalSessionLabel } from "../parsers/terminal-helpers";

describe("formatTerminalSessionLabel", () => {
  it("formats a session id into the sidebar label", () => {
    expect(formatTerminalSessionLabel(12)).toBe("Session 12");
  });
});
