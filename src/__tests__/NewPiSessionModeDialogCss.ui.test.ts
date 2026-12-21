import { expect, it } from "vitest";
import { withStyles } from "./test-utils";

it("keeps the autostart pill at the left of the dialog action row", () => {
  withStyles(
    "20-shared-controls.css",
    `<div class="new-pi-session-mode-dialog"><div class="new-pi-session-mode-actions">
      <button class="session-state-control">Autostart implementation</button>
      <button>Cancel</button><button>Proceed</button>
    </div></div>`,
    (fixture) => {
      const pill = fixture.querySelector(".session-state-control")!;
      expect(getComputedStyle(pill).marginRight).toBe("auto");
    },
  );
});
