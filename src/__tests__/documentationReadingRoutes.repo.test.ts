import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the source guide's inline code pointers lead contributors to existing implementations", () => {
  const text = readFileSync("docs/pivan-overview.md", "utf8");
  for (const [, path] of text.matchAll(
    /`((?:src\/|src-tauri\/|scripts\/|tooling\/|\.github\/)[^` ]+)`/g,
  )) {
    expect(existsSync(path), path).toBe(true);
  }
});
