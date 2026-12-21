import { expect, it } from "vitest";
import { withStyles } from "./fixtures/cssFixture";

it("keeps selection separate from the task card's status border", () => {
  withStyles(
    "100-kanban.css",
    '<article class="kanban-card" style="--border-subtle: gray"></article>',
    (fixture) => {
      const card = fixture.firstElementChild!;
      const unselected = getComputedStyle(card);
      card.classList.add("selected");
      const selected = getComputedStyle(card);
      expect(selected.outline).toMatch(/\bsolid\b/);
      expect(selected.borderLeftColor).toBe(unselected.borderLeftColor);
    },
  );
});

it("only hides empty overlays and keeps long card titles on one clipped line", () => {
  withStyles(
    "100-kanban.css",
    `<article class="kanban-card">
      <div class="kanban-card-overlays"></div>
      <div class="kanban-card-overlays"><span>Waiting</span></div>
      <div class="kanban-card-title-row"><span class="kanban-card-title">A long task title</span></div>
      <div class="kanban-card-actions"><div class="kanban-card-action-buttons"></div></div>
    </article>`,
    (fixture) => {
      const [empty, occupied] = fixture.querySelectorAll(".kanban-card-overlays");
      const title = getComputedStyle(fixture.querySelector(".kanban-card-title")!);
      const actions = getComputedStyle(fixture.querySelector(".kanban-card-action-buttons")!);
      expect(getComputedStyle(empty).display).toBe("none");
      expect(getComputedStyle(occupied).display).not.toBe("none");
      expect(title.whiteSpace).toBe("nowrap");
      expect(title.textOverflow).toBe("ellipsis");
      expect(actions.display).toBe("flex");
      expect(actions.flexWrap).toBe("wrap");
    },
  );
});
