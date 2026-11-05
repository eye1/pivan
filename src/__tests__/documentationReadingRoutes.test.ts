import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const bundle = "src-tauri/harness-skills/.agents/skills";
const routeOwners = [
  "docs/pivan-overview.md",
  "docs/development-testing.md",
  "docs/bundled-harness-skills.md",
  `${bundle}/rh-task/SKILL.md`,
  `${bundle}/rh-task/task-state.md`,
  `${bundle}/rh-task/task-lifecycle.md`,
  `${bundle}/delivery-engineering/SKILL.md`,
  `${bundle}/rh-gh-git/SKILL.md`,
];
const slug = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_\-\s]/gu, "")
    .replace(/\s/g, "-");

// Navigation contracts, not a snapshot of every sentence or implementation inventory.
describe("task-specific documentation routes", () => {
  it.each(routeOwners)("resolves canonical-owner links and code pointers in %s", (owner) => {
    const text = readFileSync(owner, "utf8");
    // Fenced examples contain task-relative template links, not owner navigation.
    const navigation = text.replace(/^```[^\n]*\n[\s\S]*?^```\s*$/gm, "");
    for (const [, target] of navigation.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:\/\//.test(target)) continue;
      const [file, anchor] = target.split("#");
      const path = file ? resolve(dirname(owner), file) : resolve(owner);
      expect(existsSync(path), target).toBe(true);
      if (anchor) {
        const text = readFileSync(path, "utf8");
        const anchors = [...text.matchAll(/^#{1,6} (.+)$/gm)].map((match) => slug(match[1]));
        expect(anchors.includes(anchor) || text.includes(`id="${anchor}"`), target).toBe(true);
      }
    }
    // Only the entry router declares inline paths as concrete source/test pointers.
    const pointers = owner === "docs/pivan-overview.md" ? text : "";
    for (const [, path] of pointers.matchAll(
      /`((?:src\/|src-tauri\/|scripts\/|tooling\/|\.github\/)[^` ]+)`/g,
    )) {
      expect(existsSync(path), path).toBe(true);
    }
  });
});
