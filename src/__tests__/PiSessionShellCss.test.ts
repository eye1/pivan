import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles/70-pi-session-shell.css"), "utf-8");

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

describe("AI sessions sidebar cursor CSS", () => {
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
