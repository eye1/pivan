import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { ActivityFeed } from "../components/ActivityFeed";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

vi.mock("@monaco-editor/react", () => ({
  default: ({ value, defaultLanguage }: { value: string; defaultLanguage?: string }) => (
    <div data-testid="monaco-editor" data-language={defaultLanguage}>
      {value}
    </div>
  ),
  DiffEditor: ({
    original,
    modified,
    language,
    height,
  }: {
    original: string;
    modified: string;
    language?: string;
    height?: number;
  }) => (
    <div data-testid="monaco-diff-editor" data-language={language} data-height={height}>
      <span>{original}</span>
      <span>{modified}</span>
    </div>
  ),
}));

function renderFeed(activityLog: PiRpcActivityEntry[], isRunning = false) {
  return render(<ActivityFeed activityLog={activityLog} isRunning={isRunning} />);
}

describe("ActivityFeed", () => {
  it("does not collapse older messages before the recent-message window is exceeded", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "first", ts: 1 },
      { type: "text", delta: "old reply", ts: 2 },
      { type: "user-input", text: "second", ts: 3 },
      { type: "text", delta: "latest reply", ts: 4 },
    ];

    const { container } = renderFeed(log, false);
    const entries = Array.from(container.querySelectorAll("details.pi-entry-collapsible"));

    expect(entries).toHaveLength(2);
    expect(entries[0].hasAttribute("open")).toBe(true);
    expect(entries[1].hasAttribute("open")).toBe(true);
  });

  it("collapses backlog beyond the recent 30 visible non-user entries", () => {
    const log: PiRpcActivityEntry[] = [{ type: "user-input", text: "first", ts: 0 }];
    for (let i = 1; i <= 35; i++) {
      log.push({ type: "text", delta: `reply ${i}`, ts: i });
    }
    log.push({ type: "user-input", text: "second", ts: 36 });
    log.push({ type: "text", delta: "latest reply", ts: 37 });

    const { container } = renderFeed(log, false);
    const entries = Array.from(container.querySelectorAll("details.pi-entry-collapsible"));

    expect(entries).toHaveLength(36);
    expect(entries[0].hasAttribute("open")).toBe(false);
    expect(entries[5].hasAttribute("open")).toBe(false);
    expect(entries[6].hasAttribute("open")).toBe(true);
    expect(entries[34].hasAttribute("open")).toBe(true);
    expect(entries[35].hasAttribute("open")).toBe(true);
  });

  it("keeps current-turn text/thinking in pre mode while a turn is running", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "first", ts: 1 },
      { type: "text", delta: "old reply", ts: 2 },
      { type: "user-input", text: "second", ts: 3 },
      { type: "text", delta: "streaming text", ts: 4 },
      { type: "thinking", delta: "streaming thinking", ts: 5 },
    ];

    const { container } = renderFeed(log, true);

    expect(container.querySelectorAll(".pi-entry-markdown")).toHaveLength(1);
    expect(container.querySelectorAll(".pi-entry-pre")).toHaveLength(2);
  });

  it("renders read tool results in Monaco when opened", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "read-1", name: "read", input: { path: "src/App.tsx" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "read-1",
        content: "const app = true;",
        isError: false,
        ts: 2,
      },
    ];

    const { container, getByTestId } = renderFeed(log, false);

    expect(container.querySelector(".pi-tool-read")).not.toBeNull();
    expect(container.textContent).toContain("Read");
    expect(container.textContent).toContain("src/App.tsx");
    expect(getByTestId("monaco-editor").getAttribute("data-language")).toBe("typescript");
  });

  it("keeps pending edit tools visibly active with an input diff preview", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "edit-pending",
        name: "edit",
        input: { path: "src/App.tsx", oldText: "old", newText: "new" },
        ts: 1,
      },
    ];

    const { container, getByTestId } = renderFeed(log, true);

    expect(container.textContent).toContain("editing…");
    expect(getByTestId("monaco-diff-editor").getAttribute("data-language")).toBe("typescript");
  });

  it("renders new-file write results as normal editor instead of empty-before diff", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "write-1",
        name: "write",
        input: { path: "src/new.ts", content: "const x = 1;" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "write-1",
        content: "ok",
        isError: false,
        diffPayload: {
          before: "",
          after: "const x = 1;",
          source: "pi-rpc",
          toolName: "write",
          hunks: [],
        },
        ts: 2,
      },
    ];

    const { queryByTestId, getByTestId } = renderFeed(log, false);

    expect(queryByTestId("monaco-diff-editor")).toBeNull();
    expect(getByTestId("monaco-editor").textContent).toContain("const x = 1;");
  });

  it("renders edit tool results from full-file diff payloads when available", () => {
    const before = Array.from({ length: 120 }, (_, i) => (i === 59 ? "old" : `line ${i + 1}`)).join(
      "\n",
    );
    const after = Array.from({ length: 120 }, (_, i) => (i === 59 ? "new" : `line ${i + 1}`)).join(
      "\n",
    );
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "edit-1",
        name: "edit",
        input: { path: "src/App.tsx", oldText: "old", newText: "new" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "edit-1",
        content: "ok",
        isError: false,
        diffPayload: {
          before,
          after,
          source: "pi-rpc",
          hunks: [
            {
              path: "src/App.tsx",
              beforeStartLine: 60,
              beforeEndLine: 60,
              afterStartLine: 60,
              afterEndLine: 60,
              oldText: "old",
              newText: "new",
              matchStatus: "exact",
            },
          ],
        },
        ts: 2,
      },
    ];

    const { getByTestId } = renderFeed(log, false);

    const diff = getByTestId("monaco-diff-editor");
    expect(diff.getAttribute("data-language")).toBe("typescript");
    expect(diff.getAttribute("data-height")).toBe("126");
    expect(diff.textContent).toContain("line 59\nold\nline 61");
    expect(diff.textContent).toContain("line 59\nnew\nline 61");
  });

  it("renders bash tool summaries with command and result metadata", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "bash-1", name: "bash", input: { command: "npm test" }, ts: 1 },
      { type: "tool-result", toolUseId: "bash-1", content: "ok\ndone", isError: false, ts: 2 },
    ];

    const { container } = renderFeed(log, false);

    expect(container.querySelector(".pi-tool-bash")).not.toBeNull();
    expect(container.querySelector(".pi-bash-command")?.textContent).toBe("$ npm test");
    expect(container.textContent).toContain("2 lines · 7 chars");
  });

  it("renders streaming bash tool calls as command cards", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "bash",
        partialArgs: '{"command":"npm test',
        ts: 1,
      },
    ];

    const { container } = renderFeed(log, true);

    expect(container.querySelector(".pi-tool-bash")).not.toBeNull();
    expect(container.querySelector(".pi-bash-command")?.textContent).toBe("$ npm test");
    expect(container.textContent).toContain("streaming…");
  });

  it("renders streaming write tool calls with Monaco content preview", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "write",
        partialArgs: '{"path":"src/new.ts","content":"const x = 1;',
        ts: 1,
      },
    ];

    const { container, getByTestId } = renderFeed(log, true);

    expect(container.querySelector(".pi-tool-write")).not.toBeNull();
    expect(container.textContent).toContain("src/new.ts");
    expect(getByTestId("monaco-editor").textContent).toContain("const x = 1;");
  });

  it("renders streaming edit tool calls with snippet diff preview", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "s1",
        name: "edit",
        partialArgs: '{"path":"src/App.tsx","oldText":"old","newText":"new',
        ts: 1,
      },
    ];

    const { container, getByTestId } = renderFeed(log, true);

    expect(container.querySelector(".pi-tool-edit")).not.toBeNull();
    expect(container.textContent).toContain("src/App.tsx");
    expect(container.textContent).toContain("1 edit");
    expect(getByTestId("monaco-diff-editor").textContent).toContain("old");
    expect(getByTestId("monaco-diff-editor").textContent).toContain("new");
  });

  it("renders completed thinking as markdown before the whole turn ends", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "second", ts: 3 },
      { type: "thinking", delta: "**done thinking**", ts: 5, complete: true },
      { type: "text", delta: "streaming text", ts: 6 },
    ];

    const { container } = renderFeed(log, true);

    expect(container.querySelectorAll(".pi-entry-markdown")).toHaveLength(1);
    expect(container.querySelectorAll(".pi-entry-pre")).toHaveLength(1);
  });
});
