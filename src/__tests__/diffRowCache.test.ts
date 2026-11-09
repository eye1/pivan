import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDiffRowCache } from "../shared/rendering/diffRowCache";
import * as diffRows from "../shared/rendering/diffRows";

vi.mock("../shared/rendering/diffRows", async (original) => {
  const actual = await original<typeof import("../shared/rendering/diffRows")>();
  return { ...actual, buildDiffRows: vi.fn(actual.buildDiffRows) };
});
beforeEach(() => vi.clearAllMocks());

describe("bounded exact-input diff rows", () => {
  it("skips actual diff work on equal-input A-B-A, with immutable equivalent output", () => {
    const cache = createDiffRowCache();
    const first = cache.get("old\n", "new\n", 3);
    cache.get("other old", "other new", 3);
    const again = cache.get("old\n", "new\n", 3);
    expect(first.status).toBe("miss");
    expect(again.status).toBe("hit");
    expect(again.rows).toBe(first.rows);
    expect(diffRows.buildDiffRows).toHaveBeenCalledTimes(2);
    expect(again.rows).toEqual([
      { kind: "changed", oldLineNumber: 1, newLineNumber: 1, oldText: "old", newText: "new" },
    ]);
    expect(Object.isFrozen(again.rows)).toBe(true);
    expect(Object.isFrozen(again.rows[0])).toBe(true);
    expect(Reflect.set(again.rows[0], "newText", "corrupted")).toBe(false);
  });

  it("uses every consumed input, including same-length bytes and context option", () => {
    const cache = createDiffRowCache();
    const original = "a\nb\nc\nd\ne\n";
    const modified = "a\nb\nC\nd\ne\n";
    for (const [left, right, context] of [
      [original, modified, 0],
      [original, modified, 1],
      [original, modified.replace("C", "X"), 1],
      [original.replace("c", "x"), modified, 1],
    ] as const) {
      const result = cache.get(left, right, context);
      expect(result.status).toBe("miss");
      expect(result.rows).toEqual(
        diffRows.rowsWithContext(diffRows.buildDiffRows(left, right), context),
      );
    }
    expect(cache.get(original, modified, 0).status).toBe("hit");
    expect(cache.get(original, modified, 0).rows).toHaveLength(1);
    expect(cache.get(original, modified, 1).rows).toHaveLength(3);
  });

  it("promotes hits and evicts the least recent at the entry cap", () => {
    const cache = createDiffRowCache({ maxEntries: 2 });
    cache.get("a", "A", 3);
    cache.get("b", "B", 3);
    expect(cache.get("a", "A", 3).status).toBe("hit");
    expect(cache.get("c", "C", 3)).toMatchObject({ entries: 2, evictions: 1 });
    expect(cache.get("a", "A", 3).status).toBe("hit");
    expect(cache.get("b", "B", 3).status).toBe("miss");
  });

  it("bounds retained inputs plus rows by bytes, not just entry count", () => {
    const sample = createDiffRowCache().get("a", "A", 3);
    // 512 entry + full UTF-16 inputs + 160 row + both retained row texts.
    expect(sample.estimatedBytes).toBe(512 + 4 + 160 + 4);
    const cache = createDiffRowCache({ maxBytes: sample.estimatedBytes + 1 });
    cache.get("a", "A", 3);
    const second = cache.get("b", "B", 3);
    expect(second).toMatchObject({
      entries: 1,
      evictions: 1,
      estimatedBytes: sample.estimatedBytes,
    });
    expect(cache.get("a", "A", 3).status).toBe("miss");
  });

  it("bypasses oversized results without evicting useful entries", () => {
    const cache = createDiffRowCache({ maxEntryBytes: 1000 });
    const small = cache.get("a", "A", 3);
    const huge = cache.get("a".repeat(2000), "b".repeat(2000), 3);
    expect(huge).toMatchObject({
      status: "bypass",
      entries: 1,
      evictions: 0,
      estimatedBytes: small.estimatedBytes,
    });
    expect(huge.rows[0].oldText).toBe("a".repeat(2000));
    expect(cache.get("a", "A", 3).status).toBe("hit");
    expect(createDiffRowCache({ maxBytes: 1 }).get("a", "A", 3)).toMatchObject({
      status: "bypass",
      entries: 0,
      estimatedBytes: 0,
    });
    expect(createDiffRowCache({ maxEntries: 0 }).get("a", "A", 3).status).toBe("bypass");
  });
});
