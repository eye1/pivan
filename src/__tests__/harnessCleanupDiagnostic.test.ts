import { describe, expect, it } from "vitest";
import { harnessCleanupFailure } from "../features/git/domain/harnessCleanupDiagnostic";

describe("cleanup diagnostic presentation", () => {
  it("keeps actual blocker identity before unrelated trigger and escapes forged lines", () => {
    const message = harnessCleanupFailure(
      'abc123 "Retain 日本語"\nowner E0009/T0006',
      "other/kanban.json\nforged",
    );
    expect(message).toContain('abc123 \\"Retain 日本語\\"\\nowner E0009/T0006');
    expect(message).not.toContain("\n");
    expect(message.indexOf("E0009/T0006")).toBeLessThan(message.indexOf("other/kanban.json"));
    expect(message).toContain("not necessarily the cause");
  });
  it("bounds hostile titles/paths while retaining visible error facts", () => {
    const message = harnessCleanupFailure("actual blocker " + "x".repeat(50000), "y".repeat(5000));
    expect(message).toContain("actual blocker");
    expect(message).toContain("…");
    expect(message.length).toBeLessThan(18500);
  });
});
