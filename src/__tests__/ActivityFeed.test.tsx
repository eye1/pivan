import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { ActivityFeed } from "../components/ActivityFeed";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

vi.mock("@monaco-editor/react", () => ({
  default: () => null,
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
