import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import {
  PiCodePreview,
  PiStaticDiffViewer,
} from "../features/session-interaction/ui/PiStaticDiffViewer";
import { renderWithProviders } from "./test-utils";

const content = `  αβ indentation\t${"long prose ".repeat(40)}\n\n\thttps://example.test/${"token".repeat(100)}\nlast line`;

function rule(css: string, selector: string) {
  const start = css.indexOf(`${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return css.slice(start, css.indexOf("}", start) + 1);
}

describe("Pi Markdown table sizing", () => {
  it("uses intrinsic table width inside the locally scrollable wrapper", () => {
    const css = readFileSync(resolve(__dirname, "../styles/90-pi-panel.css"), "utf8");
    expect(rule(css, ".pi-entry-markdown table")).toContain("width: auto;");
    const wrapper = rule(css, ".pi-entry-markdown .pi-markdown-table-scroll");
    expect(wrapper).toContain("max-width: 100%;");
    expect(wrapper).toContain("overflow-x: auto;");
  });
});

describe("file-tool preview wrapping", () => {
  it("soft-wraps only preview text and removes compact preview intrinsic width", () => {
    const css = readFileSync(resolve(__dirname, "../styles/90-pi-panel.css"), "utf8");
    for (const selector of [".pi-code-preview-pre", ".pi-static-diff .pi-static-diff-text"]) {
      const declarations = rule(css, selector);
      expect(declarations).toContain("white-space: pre-wrap;");
      expect(declarations).toContain("overflow-wrap: anywhere;");
    }
    expect(rule(css, ".pi-static-diff .pi-static-diff-line")).toContain("min-width: 0;");
    expect(rule(css, ".pi-static-diff-line")).toContain(
      "grid-template-columns: 48px 18px minmax(0, 1fr);",
    );
    expect(rule(css, ".read-only-diff-viewer pre")).toContain("white-space: pre;");
  });

  it("lets Debug file inputs shrink without replacing its independent vertical scroll owners", () => {
    const css = readFileSync(resolve(__dirname, "../styles/50-task-cockpit.css"), "utf8");
    for (const tool of ["edit", "write"]) {
      expect(
        css.includes(
          `.task-cockpit-ai-tool-call-browser[data-tool-name="${tool}"] .task-cockpit-tool-call-input-scroll`,
        ),
      ).toBe(true);
    }
    expect(css).toContain("max-height: 50%;\n  overflow: auto;");
    expect(css).toContain("> .task-cockpit-tool-call-result-scroll {\n  flex: 1 1 auto;");
  });

  it.each(["write", "edit"] as const)(
    "preserves %s streaming, completed and reopened source text",
    (name) => {
      const input =
        name === "write"
          ? { path: "sample.ts", content }
          : { path: "sample.ts", oldText: "old", newText: content };
      const view = renderWithProviders(
        <ActivityEntry
          entry={{
            type: "tool-call-streaming",
            id: "file",
            name,
            partialArgs: JSON.stringify(input),
            ts: 1,
          }}
          isStreaming={false}
          isRunning
        />,
      );
      const text = () =>
        name === "write"
          ? view.container.querySelector(".pi-code-preview-pre")?.textContent
          : Array.from(
              view.container.querySelectorAll(".pi-static-diff-line.new .pi-static-diff-text"),
              (node) => node.textContent,
            ).join("\n");
      // Compact diffs represent a blank logical row with one display space.
      const expected = name === "write" ? content : content.replace("\n\n", "\n \n");
      expect(text()).toBe(expected);
      view.rerender(
        <ActivityEntry
          entry={{ type: "tool-use", id: "file", name, input, ts: 2 }}
          isStreaming={false}
          defaultExpandedToolContent
        />,
      );
      expect(text()).toBe(expected);
      const details = view.container.querySelector("details")!;
      details.open = false;
      fireEvent(details, new Event("toggle"));
      details.open = true;
      fireEvent(details, new Event("toggle"));
      expect(text()).toBe(expected);
    },
  );

  it("keeps character and logical-row caps and hunk line numbers independent of visual wraps", () => {
    const view = renderWithProviders(
      <>
        <PiCodePreview content={content.repeat(40)} />
        <PiStaticDiffViewer
          filePath="sample.ts"
          input={{}}
          diffPayload={{
            before: "",
            after: "",
            source: "pi-rpc-tool-result-diff",
            hunks: [
              {
                path: "sample.ts",
                beforeStartLine: 50,
                beforeEndLine: 50,
                afterStartLine: 50,
                afterEndLine: 50,
                oldText: content.split("\n")[0],
                newText: content.split("\n")[2],
              },
            ],
          }}
        />
      </>,
    );
    expect(view.container.querySelector("pre")?.textContent).toHaveLength(24000);
    expect(view.container.textContent).toContain("Preview truncated at 24,000 characters.");
    expect(
      view.container.querySelector(".pi-static-diff-line.old .pi-static-diff-gutter")?.textContent,
    ).toBe("50");
    expect(
      view.container.querySelector(".pi-static-diff-line.new .pi-static-diff-gutter")?.textContent,
    ).toBe("50");
    view.rerender(
      <PiStaticDiffViewer
        filePath="sample.ts"
        input={{}}
        diffPayload={{
          before: "",
          after: "",
          source: "pi-rpc-tool-result-diff",
          hunks: [
            {
              path: "sample.ts",
              beforeStartLine: 1,
              beforeEndLine: 1,
              afterStartLine: 1,
              afterEndLine: 200,
              oldText: "",
              newText: "new\n".repeat(200),
            },
          ],
        }}
      />,
    );
    expect(view.container.querySelectorAll(".pi-static-diff-line").length).toBeLessThanOrEqual(160);
    expect(view.container.textContent).toContain("Diff preview truncated at 160 lines.");
  });
});
