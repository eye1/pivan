import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ActivityEntry } from "../features/session-interaction/ui/PiActivityEntry";
import { LazyActivityDetails } from "../features/session-interaction/ui/LazyActivityDetails";
import { ToolRouteIndicator } from "../components/ToolRouteIndicator";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("Session trace controls", () => {
  it.each(["text", "thinking"] as const)(
    "preserves open/closed %s and uses exact identity",
    (type) => {
      const inspect = vi.fn();
      const entry: PiRpcActivityEntry = { type, traceId: "exact", delta: "body", ts: 1 };
      const view = render(
        <ActivityEntry entry={entry} isStreaming={false} collapsed onInspectMessage={inspect} />,
      );
      const button = screen.getByRole("button", { name: /Open .* in AI Trace/ });
      const details = button.closest("details")!;
      expect(button.querySelector(".pi-trace-navigation-icon")).toHaveTextContent("↗");
      expect(details.open).toBe(false);
      fireEvent.click(button);
      expect(details.open).toBe(false);
      expect(screen.queryByText("body")).toBeNull();
      expect(inspect).toHaveBeenLastCalledWith({
        category: type === "text" ? "assistant" : "thinking",
        itemId: `${type === "text" ? "assistant" : type}:exact`,
      });
      // Native toggle state, followed by a navigation-induced parent rerender.
      details.open = true;
      fireEvent(details, new Event("toggle"));
      fireEvent.click(button);
      view.rerender(
        <ActivityEntry entry={entry} isStreaming={false} collapsed onInspectMessage={inspect} />,
      );
      expect(button.closest("details")).toBe(details);
      expect(details.open).toBe(true);
      expect(inspect).toHaveBeenCalledTimes(2);
    },
  );

  it.each([false, true])(
    "tool navigation does not attach lazy content or emit toggles (open=%s)",
    (open) => {
      const inspect = vi.fn();
      const toggled = vi.fn();
      render(
        <LazyActivityDetails
          className="test"
          summaryClassName="summary"
          defaultOpen={open}
          onOpenChange={toggled}
          summary={<ToolRouteIndicator status="done" onInspect={inspect} />}
        >
          <div>lazy tool body</div>
        </LazyActivityDetails>,
      );
      const button = screen.getByRole("button", { name: /Inspect tool call in AI Trace/ });
      const details = button.closest("details")!;
      // Keyboard activation is browser-owned; no key handler dispatches a second intent.
      fireEvent.keyDown(button, { key: "Enter" });
      fireEvent.keyUp(button, { key: "Enter" });
      expect(inspect).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(inspect).toHaveBeenCalledTimes(1);
      expect(details.open).toBe(open);
      expect(toggled).not.toHaveBeenCalled();
      expect(Boolean(screen.queryByText("lazy tool body"))).toBe(open);
      fireEvent.click(button.closest("summary")!);
      expect(screen.getByText("lazy tool body")).toBeTruthy();
    },
  );

  it("keeps the compact wrapper identity and never hydrates Session just to navigate", () => {
    const inspect = vi.fn();
    const hydrate = vi.fn();
    const entry: PiRpcActivityEntry = {
      type: "compact",
      id: "compact",
      traceId: "outer",
      originalType: "text",
      title: "Assistant",
      ts: 1,
      hydrateRef: { sessionPath: "/session", lineNumber: 1 },
    };
    const view = render(
      <ActivityEntry
        entry={entry}
        isStreaming={false}
        collapsed
        onInspectMessage={inspect}
        onHydrateCompactEntry={hydrate}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open Assistant reply in AI Trace" }));
    expect(hydrate).not.toHaveBeenCalled();
    expect(inspect).toHaveBeenCalledWith({ category: "assistant", itemId: "assistant:outer" });
    view.rerender(
      <ActivityEntry
        entry={{
          ...entry,
          hydratedEntry: { type: "text", traceId: "child", delta: "hydrated", ts: 1 },
        }}
        isStreaming={false}
        onInspectMessage={inspect}
      />,
    );
    expect(
      screen.getAllByRole("button", { name: "Open Assistant reply in AI Trace" }),
    ).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Open Assistant reply in AI Trace" }));
    expect(inspect).toHaveBeenLastCalledWith({ category: "assistant", itemId: "assistant:outer" });
  });

  it("keeps Thinking preference and noninteractive reuse intact", () => {
    const view = render(
      <ActivityFeed
        activityLog={[{ type: "thinking", traceId: "hidden", delta: "secret", ts: 1 }]}
        isRunning={false}
        hideThinking
        onInspectMessage={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    view.rerender(<ToolRouteIndicator status="done" />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(view.container.querySelector(".pi-trace-navigation-icon")).toBeNull();
  });
});
