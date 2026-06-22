import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Cockpit Diff layout CSS", () => {
  it("keeps the Diff tab as a left/right split until narrow mobile widths", () => {
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");
    const splitRules = css.match(/\.task-cockpit-split-tab[^@]*?\{[^}]*\}/g)?.join("\n") ?? "";
    const desktopRule = splitRules
      .split("\n")
      .find((rule) => rule.includes("minmax(220px, 280px)"));
    const tabletMedia = css.match(/@media \(max-width: 1100px\) \{[\s\S]*?\n\}/)?.[0] ?? "";
    const mobileMedia = css.match(/@media \(max-width: 900px\) \{[\s\S]*?\n\}/)?.[0] ?? "";

    expect(desktopRule).toContain("minmax(0, 1fr)");
    expect(tabletMedia).toContain("minmax(200px, 240px) minmax(0, 1fr)");
    expect(css).not.toContain("@media (max-width: 1500px)");
    expect(mobileMedia).toContain("grid-template-columns: 1fr;");
  });
});
