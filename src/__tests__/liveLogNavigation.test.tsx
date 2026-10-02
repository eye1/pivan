import { fireEvent, render, cleanup } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { StreamingToolCallCard } from "../features/session-interaction/ui/StreamingToolCallCard";
import { PiToolOutput } from "../features/session-interaction/ui/PiToolOutput";
import {
  openLiveLog,
  refreshOpenCleanTabsFromDisk,
  saveTabContent,
} from "../features/editor/commands";
import type { PiRpcActivityEntry } from "../shared/piActivity";
const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
afterEach(() => {
  cleanup();
  native.invoke.mockReset();
});
const root = "/fixture";
const command = "build > /fixture/tmp/one.log 2>&1; test | tee /fixture/tmp/two.log";
const use: PiRpcActivityEntry = {
  type: "tool-use",
  id: "one",
  name: "bash",
  input: { command },
  ts: 1,
};
const result: PiRpcActivityEntry = {
  type: "tool-result",
  toolUseId: "one",
  toolName: "bash",
  content: "Log: /fixture/tmp/one.log",
  isError: false,
  ts: 2,
};
function store() {
  const s = createTestStore();
  s.dispatch({ type: "workspace/workspaceLoaded", payload: { root, epics: [] } });
  return s;
}
describe("session user intent -> read-only live tab", () => {
  it("links pending, paired, standalone, streaming and hydrated output without automatic navigation", () => {
    const s = store();
    const view = render(
      <Provider store={s}>
        <ActivityFeed activityLog={[use]} isRunning />
      </Provider>,
    );
    expect(s.getState().tabs.order).toEqual([]);
    expect(view.container.querySelector("pre")?.textContent).toContain(command);
    fireEvent.click(view.getByRole("button", { name: "Open live log /fixture/tmp/one.log" }));
    expect(Object.values(s.getState().tabs.byId)[0]).toMatchObject({
      kind: "live-log",
      isReadOnly: true,
      workspaceRoot: root,
    });
    for (const entries of [
      [use, result],
      [result],
      [{ ...result, type: "tool-output-streaming" as const }],
      [
        {
          type: "compact" as const,
          id: "hydrated",
          title: "Historical result",
          originalType: "tool-result",
          ts: 2,
          hydratedEntry: result,
        },
      ],
    ]) {
      view.rerender(
        <Provider store={s}>
          <ActivityFeed activityLog={entries} isRunning />
        </Provider>,
      );
      expect(
        view.getAllByRole("button", { name: "Open live log /fixture/tmp/one.log" }).length,
      ).toBeGreaterThan(0);
    }
    view.rerender(
      <Provider store={s}>
        <StreamingToolCallCard
          name="bash"
          partialArgs={JSON.stringify({ command })}
          liveTimer={null}
        />
      </Provider>,
    );
    expect(view.getByRole("button", { name: "Open live log /fixture/tmp/two.log" })).toBeTruthy();
    view.rerender(
      <Provider store={s}>
        <PiToolOutput content={"/fixture/tmp/one.log"} />
      </Provider>,
    );
    fireEvent.click(view.getByRole("button"));
    expect(s.getState().tabs.order).toHaveLength(1);
  });
  it("reuses normalized identity and excludes save/whole-file refresh", async () => {
    const s = store();
    await s.dispatch(openLiveLog({ workspaceRoot: root, path: root + "/tmp/./one.log" }));
    await s.dispatch(openLiveLog({ workspaceRoot: root, path: root + "/tmp/one.log" }));
    const tab = Object.values(s.getState().tabs.byId)[0];
    expect(s.getState().tabs.order).toHaveLength(1);
    await s.dispatch(refreshOpenCleanTabsFromDisk());
    await s.dispatch(saveTabContent({ tabId: tab.id, path: tab.path, content: "never write" }));
    expect(native.invoke).not.toHaveBeenCalled();
    await s.dispatch(openLiveLog({ workspaceRoot: "/old", path: "/old/tmp/a.log" }));
    expect(s.getState().tabs.order).toHaveLength(1);
  });
});
