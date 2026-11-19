import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf-8");

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("cockpit widget count tags", () => {
  it.each(["", "warning"])("centers text inside stretched %s tags", (variant) => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    document.body.innerHTML = `<div class="cockpit-session-widget-count-group"><span class="cockpit-session-widget-count ${variant}">Total 73 KB</span></div>`;
    const tag = document.querySelector(".cockpit-session-widget-count")!;
    expect(getComputedStyle(tag).display).toBe("flex");
    expect(getComputedStyle(tag).alignItems).toBe("center");
  });
});
