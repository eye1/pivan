import { describe, it, expect } from "vitest";
import { cockpitDiffKey, cockpitDiffModelPaths } from "../lib/cockpitDiffModel";

describe("cockpitDiffKey", () => {
  it("produces consistent key strings", () => {
    expect(cockpitDiffKey("t1", 0, "/a.ts")).toBe("t1:0:/a.ts");
    expect(cockpitDiffKey("t1", "total", "/a.ts")).toBe("t1:total:/a.ts");
  });
});

describe("cockpitDiffModelPaths", () => {
  it("returns originalModelPath and modifiedModelPath", () => {
    const result = cockpitDiffModelPaths("t1", 0, "/a.ts");
    expect(result.originalModelPath).toBeTruthy();
    expect(result.modifiedModelPath).toBeTruthy();
    expect(result.originalModelPath).toContain("t1/0//a.ts");
  });
});
