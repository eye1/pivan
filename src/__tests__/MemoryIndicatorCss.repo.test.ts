import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("shares the decorative separator and spacing between Frontend and CLI metrics", () => {
  const css = readFileSync(resolve(__dirname, "../styles/40-editor-toolbar.css"), "utf-8");
  expect(css).toMatch(
    /\.memory-metric--frontend,\s*\.memory-metric--cli\s*\{\s*border-left:\s*1px solid var\(--border-strong\);\s*padding-left:\s*14px;\s*\}/,
  );
});
