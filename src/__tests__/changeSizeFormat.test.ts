import { describe, expect, it } from "vitest";
import vectors from "../../test-fixtures/change-size-format.json";
import { formatCharacterDelta } from "../shared/changeSize";

function counts(charsAdded: number, charsRemoved: number) {
  return { files: 0, linesAdded: 0, linesRemoved: 0, charsAdded, charsRemoved };
}

describe("compact change size", () => {
  it.each(vectors)("formats $name", ({ added, removed, total, text }) => {
    expect(
      formatCharacterDelta(counts(added, removed), total === null ? undefined : counts(total, 0)),
    ).toBe(text);
  });
});
