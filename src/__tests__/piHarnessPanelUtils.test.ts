import { describe, it, expect } from "vitest";
import { truncateJson, isDiffContent } from "../lib/piHarnessPanelUtils";

describe("truncateJson", () => {
  it("returns short strings unchanged", () => {
    expect(truncateJson("hello")).toBe("hello");
  });

  it("truncates long strings at default 80 chars", () => {
    const long = "a".repeat(100);
    expect(truncateJson(long)).toBe("a".repeat(80) + "...");
  });

  it("accepts custom maxLen", () => {
    const long = "a".repeat(100);
    expect(truncateJson(long, 50)).toBe("a".repeat(50) + "...");
  });

  it("returns short objects unchanged", () => {
    expect(truncateJson({ a: 1 })).toBe('{"a":1}');
  });

  it("truncates long objects", () => {
    const obj = { key: "a".repeat(100) };
    const result = truncateJson(obj, 30);
    expect(result).toHaveLength(33); // 30 + "..."
    expect(result.endsWith("...")).toBe(true);
  });

  it("handles non-string scalars", () => {
    expect(truncateJson(123)).toBe("123");
    expect(truncateJson(true)).toBe("true");
  });
});

describe("isDiffContent", () => {
  it("returns false for short text", () => {
    expect(isDiffContent("hello")).toBe(false);
    expect(isDiffContent("a")).toBe(false);
  });

  it("detects pi CLI format (+/- with line numbers)", () => {
    expect(isDiffContent("+ 1 added line\n  2 context\n- 3 removed line")).toBe(true);
    expect(isDiffContent("+ 42 new content\n  43 context")).toBe(true);
    expect(isDiffContent("- 99 old content\n  100 context")).toBe(true);
  });

  it("detects unified diff format (@@ hunks)", () => {
    expect(isDiffContent("@@ -1,3 +1,4 @@\n context\n+added\n-removed")).toBe(true);
  });

  it("returns false for regular text that happens to have +/-", () => {
    expect(isDiffContent("+ just a plus sign")).toBe(false);
    expect(isDiffContent("regular\nmultiline\ntext")).toBe(false);
  });

  it("returns false for empty string", () => {
    expect(isDiffContent("")).toBe(false);
  });
});
