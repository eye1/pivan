import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithProviders } from "./test-utils";
import { previewStore } from "./factories/toolLogPreview";
import { origin } from "./factories/toolLogEvents";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import { StreamingToolCallCard } from "../features/session-interaction/ui/StreamingToolCallCard";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import type { PiRpcActivityEntry } from "../shared/piActivity";

const readLogTail = vi.hoisted(() => vi.fn());
vi.mock("../services/workspace", async (load) => ({
  ...(await load<typeof import("../services/workspace")>()),
  readLogTail,
}));

it("exposes only the complete streaming operand, preserving literal command text", () => {
  const store = previewStore();
  const card = (command: string) => (
    <StreamingToolCallCard name="bash" partialArgs={JSON.stringify({ command })} />
  );
  const command = "tail /tmp/partial.log";
  const { container, rerender } = renderWithProviders(card(command), { store });
  expect(screen.queryByRole("button", { name: "/tmp/partial.log" })).toBeNull();
  rerender(card(command + " "));
  expect(screen.getByRole("button", { name: "/tmp/partial.log" })).toBeEnabled();
  expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command} `);
  expect(readLogTail).not.toHaveBeenCalled();
});

it("keeps rejected diagnostics and mutated paths inert, with the unresolved hint only on log operands", () => {
  const store = previewStore();
  const label = '"$PIVAN_TASK_SCRATCH/run.log"';
  const command = `PIVAN_TASK_SCRATCH="$UNKNOWN"; some-new-cli > ${label}; tail ${label}`;
  const view = (entry: PiRpcActivityEntry) => <ActivityEntry entry={entry} isStreaming={false} />;
  const { container, rerender } = renderWithProviders(
    view({ type: "tool-use", id: "call", name: "bash", input: { command }, origin, ts: 1 }),
    { store },
  );
  expect(container.querySelector(".pi-bash-command")?.textContent).toBe(`$ ${command}`);
  expect(screen.queryAllByRole("button", { name: label })).toHaveLength(0);
  expect(screen.getAllByText(label)).toHaveLength(2);
  for (const token of screen.getAllByText(label))
    expect(token).toHaveAttribute(
      "title",
      "Can't tell which file this is: its path is set while the command runs.",
    );
  const content = '"/tmp/file.py:26:matched text.log" /tmp/.env /tmp/folder/';
  rerender(
    view({ type: "tool-result", toolUseId: "call", content, isError: false, origin, ts: 2 }),
  );
  expect(container.querySelector(".pi-entry-pre")?.textContent).toBe(content);
  expect(container.querySelector(".tool-log-link, .tool-log-unresolved")).toBeNull();
  expect(store.getState().tabs.order).toEqual([]);
  expect(readLogTail).not.toHaveBeenCalled();
});

it.each(["input.log", "log.txt"])(
  "retains the exact call's origin and link to %s through compact hydration",
  (file) => {
    const label = `"$PIVAN_TASK_SCRATCH/${file}"`;
    const use: PiRpcActivityEntry = {
      type: "tool-use",
      id: "call",
      name: "bash",
      input: { command: `test > ${label}` },
      origin,
      ts: 1,
    };
    const compact = trimAndCompactActivity([
      use,
      ...Array.from({ length: 201 }, (_, ts): PiRpcActivityEntry => ({
        type: "text",
        delta: "later",
        ts,
      })),
    ])[0];
    expect(compact).toMatchObject({ type: "compact", origin });
    if (compact.type !== "compact") throw new Error("Expected compaction");
    renderWithProviders(
      <ActivityEntry entry={{ ...compact, hydratedEntry: use }} isStreaming={false} />,
      { store: previewStore() },
    );
    expect(screen.getByRole("button", { name: label })).toHaveAttribute(
      "title",
      `Open file: ${origin.values.PIVAN_TASK_SCRATCH}/${file}`,
    );
    expect(readLogTail).not.toHaveBeenCalled();
  },
);
