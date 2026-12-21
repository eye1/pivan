import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function withStyles(
  file: string,
  markup: string,
  check: (fixture: HTMLElement) => void,
): void {
  withStylesheet(readFileSync(resolve(__dirname, "../../styles", file), "utf8"), markup, check);
}

export function withStylesheet(
  css: string,
  markup: string,
  check: (fixture: HTMLElement, sheet: CSSStyleSheet) => void,
): void {
  const style = document.createElement("style");
  style.textContent = css;
  const fixture = document.createElement("div");
  fixture.innerHTML = markup;
  document.head.append(style);
  document.body.append(fixture);
  try {
    if (!style.sheet) throw new Error("Fixture stylesheet did not parse");
    check(fixture, style.sheet);
  } finally {
    fixture.remove();
    style.remove();
  }
}
