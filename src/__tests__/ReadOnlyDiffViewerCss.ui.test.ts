import { expect, it } from "vitest";
import { withStyles } from "./fixtures/cssFixture";

it("wraps long lines without wrapping the gutter only in the Git diff viewer", () => {
  withStyles(
    "90-pi-panel.css",
    `<div class="read-only-diff-viewer">
      <table><tbody><tr>
        <td class="read-only-diff-gutter">42</td><td class="read-only-diff-marker">+</td>
        <td class="read-only-diff-text"><pre>long_source_line</pre></td>
      </tr></tbody></table>
    </div>`,
    (fixture) => {
      const viewer = fixture.firstElementChild!;
      const pre = viewer.querySelector("pre")!;
      expect(getComputedStyle(pre).whiteSpace).toBe("pre");
      viewer.classList.add("read-only-diff-viewer--git-wrap");
      expect(getComputedStyle(pre).whiteSpace).toBe("pre-wrap");
      expect(getComputedStyle(pre).overflowWrap).toBe("anywhere");
      const table = getComputedStyle(viewer.querySelector("table")!);
      expect(table.tableLayout).toBe("fixed");
      expect(table.width).toBe("100%");
      for (const cell of viewer.querySelectorAll(
        ".read-only-diff-gutter, .read-only-diff-marker",
      )) {
        expect(getComputedStyle(cell).whiteSpace).toBe("nowrap");
        expect(getComputedStyle(cell).verticalAlign).toBe("top");
      }
    },
  );
});

it("applies distinguishable token colors only to the syntax-highlighted viewer", () => {
  withStyles(
    "90-pi-panel.css",
    `<div class="read-only-diff-viewer" style="color: black">
      <span class="syntax-token-keyword">let</span>
      <span class="syntax-token-string">"value"</span>
      <span class="syntax-token-comment">// example</span>
    </div>`,
    (fixture) => {
      const viewer = fixture.firstElementChild!;
      const colors = () => [...viewer.children].map((token) => getComputedStyle(token).color);
      expect(new Set(colors())).toEqual(new Set([getComputedStyle(viewer).color]));
      viewer.classList.add("read-only-diff-viewer--syntax-highlighted");
      expect(new Set(colors()).size).toBe(3);
    },
  );
});
