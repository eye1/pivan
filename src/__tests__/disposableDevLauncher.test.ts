import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("disposable dev launcher", () => {
  it("isolates child routing, checks readiness and cleans only owned processes", () => {
    const result = spawnSync(
      "python3",
      ["-I", "-B", "scripts/tests/test_dev_smoke_launch.py", "-v"],
      { encoding: "utf8", timeout: 120_000 },
    );
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
  }, 125_000);
});
