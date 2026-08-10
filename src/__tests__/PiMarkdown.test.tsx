import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiTextBody } from "../components/pi/PiMarkdown";
import { hasUnsafePiMarkdownProtocol, splitRawPiMarkdownUrlMatch } from "../lib/piMarkdown";

describe("PiMarkdown", () => {
  it("renders raw URLs without trailing punctuation in the link target", () => {
    const onOpen = vi.fn();
    render(
      <PiTextBody
        text="See https://example.com/path."
        renderMarkdown
        onOpenMarkdownLink={onOpen}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "https://example.com/path" }));

    expect(onOpen).toHaveBeenCalledWith("https://example.com/path");
    expect(splitRawPiMarkdownUrlMatch("https://example.com/a,")).toEqual({
      href: "https://example.com/a",
      trailingPunctuation: ",",
    });
  });

  it("renders safe file references as shared Pi Markdown links without touching code", () => {
    const onOpen = vi.fn();
    render(
      <PiTextBody
        text={
          "Files:\n- checklist.md\n- src/components/pi/PiMarkdown.tsx\n- `plan.md`\n```\ntrace.md\n```"
        }
        renderMarkdown
        onOpenMarkdownLink={onOpen}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "checklist.md" }));
    fireEvent.click(screen.getByRole("button", { name: "src/components/pi/PiMarkdown.tsx" }));

    expect(onOpen).toHaveBeenNthCalledWith(1, "checklist.md");
    expect(onOpen).toHaveBeenNthCalledWith(2, "src/components/pi/PiMarkdown.tsx");
    expect(screen.queryByRole("button", { name: "plan.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "trace.md" })).toBeNull();
  });

  it("does not open unsafe protocols from markdown links", () => {
    const onOpen = vi.fn();
    render(
      <PiTextBody text="[bad](javascript:alert(1))" renderMarkdown onOpenMarkdownLink={onOpen} />,
    );

    expect(screen.queryByRole("button", { name: "bad" })).toBeNull();
    expect(screen.getByText("bad")).toHaveClass("pi-safelink");
    expect(hasUnsafePiMarkdownProtocol("javascript:alert(1)")).toBe(true);
  });

  it("flushes lists and fenced code blocks", () => {
    render(<PiTextBody text={"- one\n- two\n```\ncode\n```"} renderMarkdown />);

    expect(screen.getByText("one").tagName).toBe("LI");
    expect(screen.getByText("two").tagName).toBe("LI");
    expect(screen.getByText("code")).toHaveClass("pi-entry-markdown-code");
  });
});
