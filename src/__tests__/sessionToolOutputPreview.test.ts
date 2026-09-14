import { describe, expect, it } from "vitest";
import { sessionToolOutputPreview } from "../lib/sessionToolOutputPreview";

const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);

describe("sessionToolOutputPreview", () => {
  it.each([0, 1, 9, 10, 11, 25, 1000])("previews %i logical lines", (count) => {
    const content = lines(count).join("\n");
    expect(sessionToolOutputPreview(content)).toEqual({
      preview: lines(Math.min(count, 10)).join("\n"),
      omittedLineCount: Math.max(0, count - 10),
    });
  });

  it.each(["\n", "\r\n"])("ignores only the terminal %j segment", (newline) => {
    const content = lines(10).join(newline) + newline;
    expect(sessionToolOutputPreview(content)).toEqual({ preview: content, omittedLineCount: 0 });
    expect(sessionToolOutputPreview(content + newline)).toEqual({
      preview: lines(10).join("\n"),
      omittedLineCount: 1,
    });
    expect(sessionToolOutputPreview(lines(25).join(newline) + newline).omittedLineCount).toBe(15);
  });

  it("retains internal and trailing blank lines and counts a streaming partial line", () => {
    const firstTen = ["first", "", ...lines(8)].join("\n");
    expect(sessionToolOutputPreview(firstTen + "\npartial")).toEqual({
      preview: firstTen,
      omittedLineCount: 1,
    });
    expect(sessionToolOutputPreview(firstTen + "\n\n\n").omittedLineCount).toBe(2);
    expect(sessionToolOutputPreview("\n")).toEqual({ preview: "\n", omittedLineCount: 0 });
  });

  it("does not count visual wrapping or carriage returns as new lines", () => {
    const content = "very long output\r".repeat(1000);
    expect(sessionToolOutputPreview(content)).toEqual({ preview: content, omittedLineCount: 0 });
  });
});
