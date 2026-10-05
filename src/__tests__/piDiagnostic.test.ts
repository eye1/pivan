import { describe, expect, it } from "vitest";
import { assistantOutcome, sanitizePiDiagnostic } from "../lib/piDiagnostic";
import diagnosticCases from "../../src-tauri/test-fixtures/pi_diagnostic_cases.json";

describe("Pi diagnostic boundary", () => {
  it("classifies protocol failures rather than prose", () => {
    expect(assistantOutcome({ role: "assistant", content: "An error occurred" })).toBeNull();
    expect(
      assistantOutcome({ role: "assistant", stopReason: "error", content: [] })?.failure,
    ).toContain("without details");
    expect(
      assistantOutcome({ role: "assistant", stopReason: "aborted", errorMessage: "cancelled" })
        ?.failure,
    ).toBeNull();
  });
  it("bounds and redacts diagnostic text without losing the incident retry duration", () => {
    const quota = "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min.";
    expect(sanitizePiDiagnostic(quota)).toBe(quota);
    expect(sanitizePiDiagnostic("Provided authentication token is expired.")).toBe(
      "Provided authentication token is expired.",
    );
    for (const marker of ["Authorization: Bearer", "api_key=", "access_token=", 'token":']) {
      expect(sanitizePiDiagnostic(`Failure ${marker} sample-secret`)).not.toContain(
        "sample-secret",
      );
    }
    expect(sanitizePiDiagnostic("\u001b[31mFailure\u001b[0m\0")).toBe("Failure");
    expect(sanitizePiDiagnostic("x".repeat(10000)).length).toBeLessThanOrEqual(601);
  });
  it.each(diagnosticCases)("masks only credential values: %s", (input, expected) => {
    expect(sanitizePiDiagnostic(input)).toBe(expected);
    expect(sanitizePiDiagnostic(expected)).toBe(expected);
    expect(
      assistantOutcome({ role: "assistant", stopReason: "error", errorMessage: expected })?.failure,
    ).toBe(expected);
  });
  it("retains the existing UTF-16 display and input bounds", () => {
    expect(sanitizePiDiagnostic("🦀".repeat(9000))).toBe(`${"🦀".repeat(300)}…`);
    expect(sanitizePiDiagnostic(`token="${"x".repeat(9000)}"; outside input`)).toBe(
      'token="[redacted]',
    );
  });
  it("distinguishes attempts but coalesces identical envelopes", () => {
    const message = {
      role: "assistant",
      stopReason: "error",
      timestamp: 1,
      errorMessage: "Rejected",
    };
    expect(assistantOutcome(message)).toEqual(assistantOutcome({ ...message }));
    expect(assistantOutcome(message)?.outcomeKey).not.toBe(
      assistantOutcome({ ...message, timestamp: 2 })?.outcomeKey,
    );
  });
});
