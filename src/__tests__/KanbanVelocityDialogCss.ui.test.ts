import { expect, it } from "vitest";
import { withStyles } from "./fixtures/cssFixture";

it("allows velocity controls and summary metrics to wrap in a narrow dialog", () => {
  withStyles(
    "100-kanban.css",
    `<div class="kanban-velocity-controls-row"><button>Refresh</button></div>
     <div class="kanban-velocity-summary-metrics"><span>Throughput</span></div>`,
    (fixture) => {
      for (const group of fixture.children) {
        expect(getComputedStyle(group).display).toBe("flex");
        expect(getComputedStyle(group).flexWrap).toBe("wrap");
      }
    },
  );
});
