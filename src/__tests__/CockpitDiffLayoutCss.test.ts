import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Cockpit Diff layout CSS", () => {
  it("lets narrow Indicators columns contain their widgets before the grid scrolls", () => {
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");
    const mobile = css.match(/@media \(max-width: 900px\) \{[\s\S]*?\n\}/)?.[0] ?? "";
    const column = mobile.match(/\.task-cockpit-general-column\s*\{[^}]*\}/)?.[0] ?? "";
    expect(column).toContain("min-height: auto;");
    expect(column).toContain("overflow: visible;");
  });
  it("keeps Latest AI content flexible above a non-scrolling footer", () => {
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");
    const bodyRule = css.match(/\.task-cockpit-ai-message-body\s*\{[^}]*\}/)?.[0] ?? "";
    const footerRule = css.match(/\.task-cockpit-ai-message-actions\s*\{[^}]*\}/)?.[0] ?? "";
    const toolBrowserRule = css.match(/\.task-cockpit-ai-tool-call-browser\s*\{[^}]*\}/)?.[0] ?? "";
    const inputSectionRule =
      css.match(
        /\.task-cockpit-ai-tool-call-browser\s*>\s*\.task-cockpit-tool-call-section:not\(\.task-cockpit-tool-call-result\)\s*\{[^}]*\}/,
      )?.[0] ?? "";
    const toolResultRule =
      css.match(
        /\.task-cockpit-ai-tool-call-browser > \.task-cockpit-tool-call-result\s*\{[^}]*\}/,
      )?.[0] ?? "";

    expect(bodyRule).toContain("flex: 1 1 auto;");
    expect(bodyRule).toContain("min-height: 0;");
    expect(bodyRule).toContain("overflow: hidden;");
    expect(footerRule).toContain("flex: 0 0 auto;");
    expect(toolBrowserRule).toContain("overflow: hidden;");
    expect(inputSectionRule).toContain("flex: 0 0 auto;");
    expect(inputSectionRule).toContain("max-height: 50%;");
    expect(inputSectionRule).toContain("overflow: auto;");
    expect(toolResultRule).toContain("flex: 1 1 auto;");
    expect(toolResultRule).toContain("overflow: hidden;");
  });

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
