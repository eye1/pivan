import { fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import { openFile } from "../features/editor/commands";
import {
  filePathFromToolInput,
  isSuccessfulReadFile,
} from "../features/session-interaction/domain/readFilePresentation";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { renderWithProviders } from "./test-utils";

vi.mock("../features/editor/commands", () => ({
  openFile: vi.fn((payload) => ({ type: "tabs/openFile", payload })),
}));

const path = "/fixture/source-worktree/a very long directory/plan.md";
const use: PiRpcActivityEntry = {
  type: "tool-use",
  id: "read",
  name: "read",
  input: { file_path: path },
  ts: 1,
};
const result: Extract<PiRpcActivityEntry, { type: "tool-result" }> = {
  type: "tool-result",
  toolUseId: "read",
  toolName: "READ",
  filePath: path,
  content: "retained body",
  isError: false,
  ts: 2,
};

function expectStatic(container: HTMLElement) {
  const row = container.querySelector(".pi-read-row")!;
  expect(row).not.toBeNull();
  expect(row.querySelector("details, summary, [aria-expanded], .pi-entry-body")).toBeNull();
  expect(row.querySelectorAll(".pi-tool-detail-path")).toHaveLength(1);
  expect(row.querySelectorAll(".pi-tool-meta")).toHaveLength(1);
  expect(row.textContent).not.toContain(result.content);
  fireEvent.click(row);
  expect(row.querySelector(".pi-entry-body")).toBeNull();
}

describe("compact successful Read rows", () => {
  it("preserves path precedence/exact bytes and rejects invalid completed-read facts", () => {
    expect(filePathFromToolInput({ file_path: "../exact path.md", path: "other.md" })).toBe(
      "../exact path.md",
    );
    expect(filePathFromToolInput({ file_path: "", path: "other.md" })).toBe("");
    expect(filePathFromToolInput({ path })).toBe(path);
    expect(filePathFromToolInput({ path: 123 })).toBe("");
    expect(filePathFromToolInput(undefined)).toBe("");
    expect(isSuccessfulReadFile("READ", false, path)).toBe(true);
    for (const invalid of [undefined, null, "", 123, {}]) {
      expect(isSuccessfulReadFile("read", false, invalid)).toBe(false);
    }
    expect(isSuccessfulReadFile("read", true, path)).toBe(false);
    expect(isSuccessfulReadFile("search", false, path)).toBe(false);
    expect(isSuccessfulReadFile(undefined, false, path)).toBe(false);
  });

  it("transitions paired pending to static success, preserving inspect and exact open commands", () => {
    const inspect = vi.fn();
    const view = renderWithProviders(
      <ActivityFeed activityLog={[use]} isRunning onInspectTool={inspect} />,
    );
    expect(view.container.querySelector("details")).not.toBeNull();
    expect(view.queryByRole("button", { name: "Open read file" })).toBeNull();
    view.rerender(<ActivityFeed activityLog={[use, result]} isRunning onInspectTool={inspect} />);
    expectStatic(view.container);
    const button = view.getByRole("button", { name: "Open read file" });
    button.focus();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(openFile).toHaveBeenCalledWith({ path, source: "task-cockpit" });
    fireEvent.click(view.getByRole("button", { name: /Inspect tool call/ }));
    expect(inspect).toHaveBeenCalledWith("read");
    view.rerender(
      <ActivityFeed
        activityLog={[use, result, { type: "text", delta: "later", ts: 3 }]}
        isRunning={false}
      />,
    );
    expectStatic(view.container);
  });

  it.each([undefined, "", 123])(
    "does not add an inline action for invalid paired path %s",
    (invalidPath) => {
      const view = renderWithProviders(
        <ActivityFeed
          activityLog={[{ ...use, input: { path: invalidPath } }, result]}
          isRunning={false}
        />,
      );
      expect(view.container.querySelector(".pi-read-row")).toBeNull();
      fireEvent.click(view.container.querySelector("summary")!);
      expect(view.queryByRole("button", { name: "Open read file" })).toBeNull();
    },
  );

  it("retains the error disclosure on pending to error transition", () => {
    const view = renderWithProviders(<ActivityFeed activityLog={[use]} isRunning />);
    view.rerender(
      <ActivityFeed activityLog={[use, { ...result, isError: true }]} isRunning={false} />,
    );
    expect(view.container.querySelector(".pi-read-row")).toBeNull();
    expect(view.container.querySelector("details.pi-tool-error")).not.toBeNull();
    expect(view.container.querySelector(".pi-tool-meta")?.textContent).toBe("error");
  });

  it("renders standalone empty successful reads with fallback metadata", () => {
    const inspect = vi.fn();
    const view = renderWithProviders(
      <ActivityEntry
        entry={{ ...result, content: "" }}
        isStreaming={false}
        onInspectTool={inspect}
      />,
    );
    expectStatic(view.container);
    expect(view.container.textContent).toContain("0 lines · 0 chars");
    fireEvent.click(view.getByRole("button", { name: /Inspect tool call/ }));
    expect(inspect).toHaveBeenCalledWith("read");
  });

  it.each([
    { ...result, isError: true },
    { ...result, filePath: undefined },
    { ...result, filePath: "" },
    { ...result, toolName: "search" },
  ])("preserves excluded standalone results: %j", (entry) => {
    const view = renderWithProviders(
      <ActivityEntry entry={entry} isStreaming={false} defaultExpandedToolContent />,
    );
    expect(view.container.querySelector(".pi-read-row")).toBeNull();
    expect(view.container.querySelector("details")).not.toBeNull();
  });

  it("preserves compact outer disclosure and hydrates only on explicit request", () => {
    const hydrate = vi.fn();
    const release = vi.fn();
    const compact: Extract<PiRpcActivityEntry, { type: "compact" }> = {
      type: "compact",
      id: "compact-read",
      originalType: "tool-result",
      title: "Result: read",
      ts: 2,
      toolUseId: "read",
      toolName: "read",
      hydrateRef: { sessionPath: "/fixture/session.jsonl", lineNumber: 2 },
    };
    const props = {
      isStreaming: false,
      onHydrateCompactEntry: hydrate,
      onReleaseCompactEntry: release,
    };
    const view = renderWithProviders(<ActivityEntry entry={compact} {...props} />);
    expect(hydrate).not.toHaveBeenCalled();
    expect(view.container.querySelector(".pi-read-row")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Expand original" }));
    expect(hydrate).toHaveBeenCalledWith("compact-read");
    view.rerender(<ActivityEntry entry={{ ...compact, hydratedEntry: result }} {...props} />);
    expectStatic(view.container);
    expect(view.container.querySelectorAll("details")).toHaveLength(1);
    const outer = view.container.querySelector("details")!;
    outer.open = false;
    fireEvent(outer, new Event("toggle"));
    expect(release).toHaveBeenCalledWith("compact-read");
  });
});
