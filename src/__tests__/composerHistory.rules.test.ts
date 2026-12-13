import { expect, it } from "vitest";
import {
  navigatePromptHistory,
  promptHistoryPriority,
  retainPromptHistoryPosition,
} from "../features/session-interaction/domain/piPromptHistory";
import { restoreQueuedDraft } from "../features/session-interaction/application/queuedInput";

it("walks backward and forward, clamps at the oldest entry, and restores the original draft", () => {
  const entries = ["first", "second", "third"];
  let position = null as ReturnType<typeof retainPromptHistoryPosition>;
  let text = "unsent draft";
  for (const [direction, expected] of [
    ["ArrowUp", "third"],
    ["ArrowUp", "second"],
    ["ArrowUp", "first"],
    ["ArrowUp", "first"],
    ["ArrowDown", "second"],
    ["ArrowDown", "third"],
    ["ArrowDown", "unsent draft"],
  ] as const) {
    const step = navigatePromptHistory(entries, position, direction, text);
    expect(step?.text).toBe(expected);
    ({ position, text } = step!);
  }
  expect(position).toBeNull();
  expect(navigatePromptHistory(entries, position, "ArrowDown", text)).toBeUndefined();
  expect(navigatePromptHistory([], position, "ArrowUp", text)).toBeUndefined();
});

const active = { index: 1, draft: "original" };

it.each([
  ["empty draft takes precedence", "ArrowUp", null, "  ", 2, "before-autocomplete"],
  ["active recall takes precedence", "ArrowDown", active, "recalled", 1, "before-autocomplete"],
  ["single line yields to autocomplete", "ArrowUp", null, "/m", 2, "after-autocomplete"],
  ["at the first line break", "ArrowUp", null, "a\nb", 1, "after-autocomplete"],
  ["in later lines", "ArrowUp", null, "a\nb", 2, undefined],
  ["ArrowDown without recall", "ArrowDown", null, "draft", 0, undefined],
  ["other key during recall", "Enter", active, "draft", 0, undefined],
] as const)(
  "arbitrates history against autocomplete: %s",
  (_, key, position, draft, caret, priority) => {
    expect(promptHistoryPriority(key, position, draft, caret)).toBe(priority);
  },
);

it("drops an out-of-range position and its saved draft when history shrinks", () => {
  expect(retainPromptHistoryPosition(active, 2)).toBe(active);
  const reset = retainPromptHistoryPosition(active, 1);
  expect(reset).toBeNull();
  expect(navigatePromptHistory(["remaining"], reset, "ArrowDown", "current")).toBeUndefined();
  expect(navigatePromptHistory(["remaining"], reset, "ArrowUp", "current")?.position).toEqual({
    index: 0,
    draft: "current",
  });
});

it.each([
  ["queued text", "my draft", "queued text\n\nmy draft"],
  ["only text", "", "only text"],
  [" ", "draft", "draft"],
])("restores returned text above existing text (%j, %j)", (returned, draft, expected) => {
  expect(restoreQueuedDraft(returned, draft)).toBe(expected);
});
