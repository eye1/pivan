import { describe, expect, it } from "vitest";
import { sessionToolOutputPreview } from "../features/session-interaction/domain/sessionToolOutputPreview";

const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe("sessionToolOutputPreview", () => {
  it.each([0, 1, 999, 1000, 1001, 1005, 5000])(
    "retains the latest of %i logical lines",
    (count) => {
      const content = lines(count).join("\n");
      expect(sessionToolOutputPreview(content)).toEqual({
        preview: lines(count).slice(-1000).join("\n"),
        omittedLineCount: Math.max(0, count - 1000),
      });
      expect(content).toBe(lines(count).join("\n"));
    },
  );

  it.each(["\n", "\r\n"])("ignores only the terminal %j segment", (newline) => {
    const content = lines(1000).join(newline) + newline;
    expect(sessionToolOutputPreview(content)).toEqual({ preview: content, omittedLineCount: 0 });
    expect(sessionToolOutputPreview(content + newline)).toEqual({
      preview: [...lines(1000).slice(1), ""].join("\n") + "\n",
      omittedLineCount: 1,
    });
    expect(sessionToolOutputPreview(lines(1005).join(newline) + newline).omittedLineCount).toBe(5);
  });

  it("retains meaningful blank lines and partial final lines", () => {
    const prefix = ["first", "", ...lines(998)];
    expect(sessionToolOutputPreview(prefix.join("\n") + "\npartial")).toEqual({
      preview: [...prefix.slice(1), "partial"].join("\n"),
      omittedLineCount: 1,
    });
    expect(sessionToolOutputPreview(prefix.join("\n") + "\n\n\n").omittedLineCount).toBe(2);
    expect(sessionToolOutputPreview("\n")).toEqual({ preview: "\n", omittedLineCount: 0 });
  });

  it("does not count visual wrapping or carriage returns as new lines", () => {
    const content = "very long output\r".repeat(1000);
    expect(sessionToolOutputPreview(content)).toEqual({ preview: content, omittedLineCount: 0 });
  });
});
