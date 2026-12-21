import { expect, it } from "vitest";
import { withStyles } from "./fixtures/cssFixture";

it("stacks protected-CI run links without stretching their click targets", () => {
  withStyles(
    "40-editor-toolbar.css",
    '<div class="remote-ci-run-links"><a href="#1">Run 1</a><a href="#2">Run 2</a></div>',
    (fixture) => {
      const links = getComputedStyle(fixture.firstElementChild!);
      expect(links.display).toBe("flex");
      expect(links.flexDirection).toBe("column");
      expect(links.alignItems).toBe("flex-start");
      expect(["", "nowrap"]).toContain(links.flexWrap);
    },
  );
});
