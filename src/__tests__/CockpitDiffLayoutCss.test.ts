import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

describe("Cockpit Diff layout CSS", () => {
  it("keeps Latest AI content scrollable above a non-scrolling footer", () => {
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");
    const bodyRule = css.match(/\.task-cockpit-ai-message-body\s*\{[^}]*\}/)?.[0] ?? "";
    const footerRule = css.match(/\.task-cockpit-ai-message-actions\s*\{[^}]*\}/)?.[0] ?? "";
    const toolBrowserRule = css.match(/\.task-cockpit-ai-tool-call-browser\s*\{[^}]*\}/)?.[0] ?? "";
    const sectionBodyRule =
      css.match(/\.task-cockpit-ai-tool-call-section-body\s*\{[^}]*\}/)?.[0] ?? "";
    const aiPreRule =
      css.match(
        /\.task-cockpit-ai-tool-call-browser \.pi-code-preview,[\s\S]*?\.task-cockpit-ai-tool-call-browser pre\s*\{[^}]*\}/,
      )?.[0] ?? "";
    const generalToolPreRules =
      css
        .match(
          /\.task-cockpit-tool-call-body:not\(\.task-cockpit-ai-tool-call-browser\) pre\s*\{[^}]*\}/g,
        )
        ?.join("\n") ?? "";

    expect(bodyRule).toContain("flex: 1 1 auto;");
    expect(bodyRule).toContain("min-height: 0;");
    expect(bodyRule).toContain("overflow: hidden;");
    expect(footerRule).toContain("flex: 0 0 auto;");
    expect(toolBrowserRule).toContain("grid-template-rows: minmax(0, 1fr) minmax(0, 1fr);");
    expect(toolBrowserRule).toContain("overflow: hidden;");
    expect(sectionBodyRule).toContain("flex: 1 1 auto;");
    expect(sectionBodyRule).toContain("min-height: 0;");
    expect(sectionBodyRule).toContain("overflow: auto;");
    expect(aiPreRule).toContain("max-height: none;");
    expect(generalToolPreRules).toContain("max-height: 180px;");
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
