import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiTextBody } from "../features/session-interaction/ui/PiMarkdown";
import {
  createPiMarkdownFileReferenceResolver,
  hasUnsafePiMarkdownProtocol,
  splitRawPiMarkdownUrlMatch,
} from "../features/session-interaction/domain/piMarkdown";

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

  it("keeps unknown file-shaped references inert", () => {
    const onOpen = vi.fn();
    render(
      <PiTextBody
        text="Files: checklist.md and src/components/pi/PiMarkdown.tsx"
        renderMarkdown
        onOpenMarkdownLink={onOpen}
      />,
    );

    expect(screen.queryByRole("button", { name: "checklist.md" })).toBeNull();
    expect(screen.queryByRole("button", { name: "src/components/pi/PiMarkdown.tsx" })).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("renders only known file references as shared Pi Markdown links", () => {
    const onOpen = vi.fn();
    render(
      <PiTextBody
        text={
          "Files:\n- checklist.md\n- src/components/pi/PiMarkdown.tsx\n- `plan.md`\n```\ntrace.md\n```"
        }
        renderMarkdown
        onOpenMarkdownLink={onOpen}
        resolveFileReference={createPiMarkdownFileReferenceResolver([
          "/workspace/epics/E0007/T0742/checklist.md",
        ])}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "checklist.md" }));

    expect(onOpen).toHaveBeenCalledWith("/workspace/epics/E0007/T0742/checklist.md");
    expect(screen.queryByRole("button", { name: "src/components/pi/PiMarkdown.tsx" })).toBeNull();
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
