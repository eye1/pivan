import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles/70-pi-session-shell.css"), "utf-8");

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("AI sessions sidebar layout CSS", () => {
  it("keeps status and type on the foreground line without blocking the progress fill or pointer", () => {
    const style = document.createElement("style");
    style.textContent = css;
    document.head.append(style);
    document.body.innerHTML = `
      <button class="tree-button pi-session-tab-button pi-session-tab-status-busy active">
        <span class="pi-session-tab-progress-fill" style="width: 43%"></span>
        <span class="pi-session-tab-main">
          <span class="pi-session-tab-label"><span>Session title</span></span>
          <span class="pi-session-tab-subtitle">
            <span class="pi-session-tab-status-dot"></span><span>Running</span>
            <svg class="pi-session-tab-type-icon"></svg>
          </span>
        </span>
      </button>`;
    const styleOf = (selector: string) => getComputedStyle(document.querySelector(selector)!);
    expect(styleOf(".pi-session-tab-progress-fill").zIndex).toBe("0");
    expect(styleOf(".pi-session-tab-progress-fill").opacity).toBe("0.18");
    expect(styleOf(".pi-session-tab-main").zIndex).toBe("1");
    expect(styleOf(".pi-session-tab-subtitle").display).toBe("flex");
    expect(styleOf(".pi-session-tab-type-icon").marginInlineStart).toBe("auto");
    expect(styleOf(".pi-session-tab-type-icon").pointerEvents).toBe("none");
    expect(styleOf(".pi-session-tab-status-dot").display).toBe("block");
  });

  it.each(["", "active"])(
    "removes drag styling and keeps the close cursor ordinary in state %s",
    (state) => {
      const style = document.createElement("style");
      style.textContent = css;
      document.head.append(style);
      document.body.innerHTML = `
        <div class="pi-session-sidebar-list">
          <button class="pi-session-tab-button ${state}">
            <span class="pi-session-close-button" role="button"><span>×</span></span>
          </button>
        </div>`;
      const row = document.querySelector("button")!;
      const close = document.querySelector(".pi-session-close-button")!;
      expect(getComputedStyle(row).cursor).not.toMatch(/grab/);
      expect(css).not.toMatch(/pi-session-tab-(dragging|insert)|user-select: none/);
      expect(getComputedStyle(close).cursor).toBe("default");
      expect(getComputedStyle(close.firstElementChild!).cursor).toBe("default");
    },
  );
});
