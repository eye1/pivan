import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import piMarkdownTables from "./fixtures/piMarkdownTables.md?raw";
import piMarkdownQuotes from "./fixtures/piMarkdownQuotes.txt?raw";
import { PiTextBody } from "../features/session-interaction/ui/PiMarkdown";
import { installClipboardMock } from "./test-utils";
import {
  createPiMarkdownFileReferenceResolver,
  hasUnsafePiMarkdownProtocol,
  splitRawPiMarkdownUrlMatch,
} from "../features/session-interaction/domain/piMarkdown";

describe("PiMarkdown", () => {
  it("copies only each rendered block's literal body, never inline code or empty fences", async () => {
    const { writeText } = installClipboardMock();
    const labeled = "  printf '%s\\n' \"$value\"  \n\tsecond line\n";
    const unlabeled = "> literal line";
    const reply = `See \`inline\`.\n\n\`\`\`sh\n${labeled}\n\`\`\`\n~~~\n${unlabeled}\n~~~\n\`\`\`\n\`\`\``;
    const view = render(<PiTextBody text={reply} renderMarkdown />);
    expect(screen.queryByRole("button", { name: /^Copy / })).toBeNull();
    view.rerender(<PiTextBody text={reply} renderMarkdown copyCode />);
    const buttons = screen.getAllByRole("button", { name: "Copy code" });
    expect(buttons).toHaveLength(2);
    expect(writeText).not.toHaveBeenCalled();
    for (const [index, code] of [labeled, unlabeled].entries()) {
      const button = buttons[index];
      button.focus();
      expect(button).toHaveFocus();
      fireEvent.click(button);
      expect(writeText).toHaveBeenNthCalledWith(index + 1, code);
    }
    expect(buttons[1]).toHaveFocus();
  });

  it("copies list-fenced code without the fence indent, preserving relative indentation", async () => {
    const { writeText } = installClipboardMock();
    const body = "   cat <<'END'\n  payload\n   END\n\n   if True:\n       print('ok')";
    render(
      <PiTextBody text={`- Example\n\n   \`\`\`\n${body}\n   \`\`\``} renderMarkdown copyCode />,
    );
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy code" })));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      "cat <<'END'\npayload\nEND\n\nif True:\n    print('ok')",
    );
  });

  it("waits for the clipboard and exposes rejection without claiming success", async () => {
    const { writeText } = installClipboardMock();
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_, rejectWrite) => {
      reject = rejectWrite;
    });
    writeText.mockReturnValueOnce(pending);
    render(<PiTextBody text={"```\necho fixture\n```"} renderMarkdown copyCode />);
    const button = screen.getByRole("button", { name: "Copy code" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByText("Copied")).toBeNull();
    reject(new Error("denied"));
    expect(await screen.findByText("Copy failed")).toHaveClass("is-error");
    fireEvent.click(button);
    expect(await screen.findByText("Copied")).not.toHaveClass("is-error");
  });

  it("confirms in place, then clears the checkmark without replacing the button", async () => {
    vi.useFakeTimers();
    try {
      installClipboardMock();
      render(<PiTextBody text={"```\necho fixture\n```"} renderMarkdown copyCode />);
      const button = screen.getByRole("button", { name: "Copy code" });
      await act(async () => fireEvent.click(button));
      expect(button).toHaveClass("is-copied");
      expect(screen.getByRole("status")).toHaveTextContent("Copied");
      act(() => vi.advanceTimersByTime(1500));
      expect(button).not.toHaveClass("is-copied");
      expect(screen.getByRole("button", { name: "Copy code" })).toBe(button);
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
    } finally {
      vi.useRealTimers();
    }
  });
  it("groups explicit quotes and composes nested blocks and safe links", () => {
    const onOpen = vi.fn();
    const { container } = render(
      <PiTextBody text={piMarkdownQuotes} renderMarkdown onOpenMarkdownLink={onOpen} />,
    );
    const quotes = container.querySelectorAll("blockquote");
    expect(quotes).toHaveLength(3);
    expect(quotes[0].querySelector("blockquote")).toHaveTextContent("Nested quotation");
    expect(quotes[0].querySelectorAll("li")).toHaveLength(2);
    expect(quotes[0].querySelector("strong")).toHaveTextContent("bold");
    expect(quotes[0]).not.toHaveTextContent("> ");
    expect(screen.getByText("After").closest("blockquote")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "safe" }));
    expect(onOpen).toHaveBeenCalledWith("https://example.com");
  });

  it("preserves literal markers, fenced code, tables and file/link safety", () => {
    const onOpen = vi.fn();
    const text =
      "> # Heading\n> | A | B |\n> | --- | --- |\n> | x | y |\n> ```\n> > literal\n> ```\n> checklist.md [bad](javascript:evil)\n\n```\n> outer code\n```\na > b and `>`\n\\> escaped";
    const { container, unmount } = render(
      <PiTextBody
        text={text}
        renderMarkdown
        onOpenMarkdownLink={onOpen}
        resolveFileReference={createPiMarkdownFileReferenceResolver(["/fixture/checklist.md"])}
      />,
    );
    expect(container.querySelectorAll("blockquote")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: "Heading" }).closest("blockquote")).not.toBeNull();
    expect(screen.getByRole("table").closest("blockquote")).not.toBeNull();
    expect(screen.getByText("> literal").tagName).toBe("PRE");
    expect(screen.getByText("> outer code").tagName).toBe("PRE");
    expect(container.textContent).toContain("a > b");
    expect(container.textContent).toContain("\\> escaped");
    fireEvent.click(screen.getByRole("button", { name: "checklist.md" }));
    expect(onOpen).toHaveBeenCalledWith("/fixture/checklist.md");
    expect(screen.queryByRole("button", { name: "bad" })).toBeNull();
    unmount();
    const raw = render(<PiTextBody text={text} renderMarkdown={false} />);
    expect(raw.container.querySelector("pre")?.textContent).toBe(text);
    expect(raw.container.querySelector("blockquote")).toBeNull();
  });
  it("renders submitted tables with semantic headers, aligned cells and adjacent headings", () => {
    const { container } = render(<PiTextBody text={piMarkdownTables} renderMarkdown />);
    const tables = screen.getAllByRole("table");
    expect(tables).toHaveLength(2);
    expect(within(tables[0]).getAllByRole("columnheader")).toHaveLength(3);
    expect(within(tables[0]).getAllByRole("row")).toHaveLength(5);
    expect(within(tables[1]).getAllByRole("row")).toHaveLength(4);
    expect(screen.getByRole("cell", { name: "16.1 GiB" })).toHaveStyle({ textAlign: "right" });
    expect(screen.getByText("16.1 GiB").tagName).toBe("STRONG");
    expect(screen.getByText(".pcm").tagName).toBe("CODE");
    expect(screen.getByRole("heading", { name: "Why worktrees are large" })).toBeInTheDocument();
    expect(container.textContent).not.toContain("---");
  });

  it("handles unframed, empty, ragged and header-only tables without consuming adjacent blocks", () => {
    render(
      <PiTextBody
        renderMarkdown
        text={
          "Left | Middle | Right | Default\n:--- | :---: | ---: | ---\nα | | γ\n1 | 2 | 3 | 4 | ignored\n# After | heading\n- List | item\n\n| Header | Only |\n| --- | --- |"
        }
      />,
    );
    const tables = screen.getAllByRole("table");
    const headers = within(tables[0]).getAllByRole("columnheader");
    expect(headers.map((cell) => cell.style.textAlign)).toEqual(["left", "center", "right", ""]);
    const rows = within(tables[0]).getAllByRole("row");
    expect(
      within(rows[1])
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["α", "", "γ", ""]);
    expect(
      within(rows[2])
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["1", "2", "3", "4"]);
    expect(screen.queryByText("ignored")).toBeNull();
    expect(within(tables[1]).queryAllByRole("cell")).toHaveLength(0);
    expect(screen.getByRole("heading", { name: "After | heading" })).toBeInTheDocument();
    expect(screen.getByRole("listitem")).toHaveTextContent("List | item");
  });

  it("keeps escaped and code-span pipes in a single cell and uses the existing safe-link boundary", () => {
    const onOpen = vi.fn();
    render(
      <PiTextBody
        renderMarkdown
        onOpenMarkdownLink={onOpen}
        resolveFileReference={createPiMarkdownFileReferenceResolver(["/fixture/checklist.md"])}
        text={
          "| Content | Link |\n| --- | --- |\n| a\\|b | [safe](https://example.com) |\n| `x|y` | https://example.org. |\n| checklist.md | unknown.md |\n| [bad](javascript:evil) | [data](data:text/html,bad) |"
        }
      />,
    );
    expect(screen.getByRole("cell", { name: "a|b" })).toBeInTheDocument();
    expect(screen.getByText("x|y").tagName).toBe("CODE");
    for (const name of ["safe", "https://example.org", "checklist.md"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(onOpen.mock.calls).toEqual([
      ["https://example.com"],
      ["https://example.org"],
      ["/fixture/checklist.md"],
    ]);
    expect(screen.queryByRole("button", { name: /bad|data|unknown.md/ })).toBeNull();
  });

  it.each([
    "ordinary | prose",
    "a | b\n-- | ---\nkept | literal",
    "a | b\n--- | --- | ---",
    "```md\n| a | b |\n| --- | --- |\n| c | d |\n```",
    "~~~md\n| a | b |\n| --- | --- |\n| c | d |\n~~~",
    "````md\n```\n| a | b |\n| --- | --- |\n````",
  ])("preserves invalid candidates and fenced examples: %s", (text) => {
    const { container } = render(<PiTextBody text={text} renderMarkdown />);
    expect(screen.queryByRole("table")).toBeNull();
    for (const line of text.split("\n").filter((line) => !/^(`{3,}|~{3,})/.test(line))) {
      expect(container.textContent).toContain(line);
    }
  });

  it("keeps raw table Markdown literal", () => {
    const { container } = render(<PiTextBody text={piMarkdownTables} renderMarkdown={false} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(container.querySelector("pre")?.textContent).toBe(piMarkdownTables);
  });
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
