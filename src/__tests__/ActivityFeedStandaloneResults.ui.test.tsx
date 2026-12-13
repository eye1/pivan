import { fireEvent, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import { renderWithProviders } from "./test-utils";

it("lazily opens separate Write and Bash results in a compacted Session turn", () => {
  const path = "src/new.ts";
  const code = "export const answer = 42;";
  const output = "Standalone Bash output";
  const entries = trimAndCompactActivity([
    { type: "user-input", text: "Long current turn", ts: 0 },
    { type: "tool-use", id: "write", name: "write", input: { path, content: code }, ts: 1 },
    {
      type: "tool-result",
      toolUseId: "write",
      toolName: "write",
      filePath: path,
      content: "Wrote file",
      diffPayload: { before: "", after: code, source: "pi-rpc-tool-result-diff", hunks: [] },
      isError: false,
      ts: 2,
    },
    { type: "tool-use", id: "bash", name: "bash", input: { command: "echo ready" }, ts: 3 },
    {
      type: "tool-result",
      toolUseId: "bash",
      toolName: "bash",
      content: output,
      isError: false,
      ts: 4,
    },
    ...Array.from({ length: 197 }, (_, i): PiRpcActivityEntry => ({
      type: "text",
      delta: `Progress ${i}`,
      ts: 5 + i,
    })),
    { type: "tool-use", id: "latest", name: "bash", input: { command: "echo done" }, ts: 202 },
    {
      type: "tool-result",
      toolUseId: "latest",
      toolName: "bash",
      content: "Newest paired output",
      isError: false,
      ts: 203,
    },
  ]);
  expect(entries[1]).toMatchObject({ type: "compact", originalType: "tool-use" });
  expect(entries[3]).toMatchObject({ type: "compact", originalType: "tool-use" });

  const feed = (log: PiRpcActivityEntry[]) => <ActivityFeed activityLog={log} isRunning={false} />;
  const view = renderWithProviders(feed(entries));
  const write = view.getByText("Write result", { selector: "summary strong" }).closest("details")!;
  const bash = view.getByText("Tool result", { selector: "summary strong" }).closest("details")!;
  const pairedOutput = view.getByText("Newest paired output");
  expect(pairedOutput.closest("details")).toHaveAttribute("open");

  for (const [row, preview] of [
    [write, code],
    [bash, output],
  ] as const) {
    expect(row.open).toBe(false);
    expect(row).not.toHaveTextContent(preview);

    fireEvent.click(row.querySelector("summary")!);
    expect(row.open).toBe(true);
    expect(within(row).getByText(preview)).toBeVisible();
    view.rerender(feed([...entries]));
    expect(row.open).toBe(true);

    row.open = false;
    fireEvent(row, new Event("toggle"));
    view.rerender(feed([...entries]));
    expect(row.open).toBe(false);
    expect(row).not.toHaveTextContent(preview);
  }

  view.unmount();
  const older = renderWithProviders(
    feed([...entries, { type: "user-input", text: "Next turn", ts: 204 }]),
  );
  expect(
    older.getByText("Write result", { selector: "summary strong" }).closest("details"),
  ).not.toHaveAttribute("open");
  expect(
    older.getByText("Tool result", { selector: "summary strong" }).closest("details"),
  ).not.toHaveAttribute("open");
});
