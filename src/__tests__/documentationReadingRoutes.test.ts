import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const overviewPath = "docs/pivan-overview.md";
const overview = readFileSync(overviewPath, "utf8");
const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, "")
    .replace(/\s/g, "-");

// Navigation contracts, not a snapshot of every sentence or implementation inventory.
describe("task-specific documentation routes", () => {
  it("resolves entry-router document sections and concrete code/test pointers", () => {
    for (const [, target] of overview.matchAll(/\]\(([^)]+)\)/g)) {
      const [file, anchor] = target.split("#");
      const path = resolve(dirname(overviewPath), file);
      expect(existsSync(path), target).toBe(true);
      if (anchor) {
        const text = readFileSync(path, "utf8");
        const anchors = [...text.matchAll(/^#{1,6} (.+)$/gm)].map((match) => slug(match[1]));
        expect(anchors.includes(anchor) || text.includes(`id="${anchor}"`), target).toBe(true);
      }
    }
    for (const [, path] of overview.matchAll(
      /`((?:src\/|src-tauri\/|scripts\/|tooling\/|\.github\/)[^` ]+)`/g,
    )) {
      expect(existsSync(path), path).toBe(true);
    }
  });
});
