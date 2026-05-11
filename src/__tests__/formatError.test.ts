import { describe, it, expect } from "vitest";
import { formatError } from "../lib/formatError";

// ---------------------------------------------------------------------------
// formatError
// ---------------------------------------------------------------------------

describe("formatError", () => {
  it("formats an Error instance with its message", () => {
    const err = new Error("something went wrong");
    expect(formatError(err, "load file")).toBe("Failed to load file: something went wrong");
  });

  it("formats a string thrown as error", () => {
    expect(formatError("timeout", "connect")).toBe("Failed to connect: timeout");
  });

  it("formats a number thrown as error", () => {
    expect(formatError(404, "fetch resource")).toBe("Failed to fetch resource: 404");
  });

  it("formats an object thrown as error via String()", () => {
    const obj = { code: "ERR_ABORTED" };
    expect(formatError(obj, "process")).toBe("Failed to process: [object Object]");
  });

  it("formats null thrown as error", () => {
    expect(formatError(null, "validate")).toBe("Failed to validate: null");
  });

  it("formats undefined thrown as error", () => {
    expect(formatError(undefined, "compute")).toBe("Failed to compute: undefined");
  });
});
