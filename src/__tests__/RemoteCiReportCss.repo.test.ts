import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

it("places each protected-CI run link on its own line without stretching its click target", () => {
  const css = readFileSync(resolve(__dirname, "../styles/40-editor-toolbar.css"), "utf-8");
  const rule = css.match(/\.remote-ci-run-links\s*\{[^}]*\}/)?.[0];
  expect(rule).toContain("display: flex;");
  expect(rule).toContain("flex-direction: column;");
  expect(rule).toContain("align-items: flex-start;");
  expect(rule).not.toContain("flex-wrap: wrap;");
});
