import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import {
  responseMeasurementReceived,
  sessionConnecting,
  toolUseEnded,
} from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcResponsePayload } from "../types/piRpc";
import { measurementFixture } from "./factories/piResponseMeasurement";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

const handlers = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("../services/nativeTransport", async (original) => ({
  ...(await original<typeof import("../services/nativeTransport")>()),
  invoke: vi.fn(async () => undefined),
  listen: async (name: string, handler: (event: { payload: unknown }) => void) => {
    handlers.set(name, handler);
    return () => {
      handlers.delete(name);
    };
  },
}));

vi.mock("../features/session-interaction/ui/ActivityFeed", async (original) => {
  const { ActivityFeed: RealFeed } =
    await original<typeof import("../features/session-interaction/ui/ActivityFeed")>();
  return {
    ActivityFeed: vi.fn((props: React.ComponentProps<typeof RealFeed>) => <RealFeed {...props} />),
  };
});

beforeEach(() => {
  installResizeObserverMock();
  vi.mocked(ActivityFeed).mockClear();
});
afterEach(() => vi.restoreAllMocks());

function start() {
  const store = createTestStore({
    piRpc: {
      sessions: {
        s1: {
          sessionId: "s1",
          status: "running",
          isConnected: true,
          isRunning: true,
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
        foreign: {
          sessionId: "foreign",
          status: "running",
          isConnected: true,
          isRunning: true,
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
  return renderWithProviders(<PiHarnessPanel sessionId="s1" />, { store });
}

function reply(command: string, data: unknown, sessionId = "s1") {
  const payload: PiRpcResponsePayload = { command, data, sessionId, success: true };
  act(() => handlers.get("pi-rpc:response")!({ payload }));
}

it("routes live RPC status and only this session’s measurements into the Session bar", async () => {
  vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const { store, container } = start();
  await act(async () => {});
  const progress = screen.getByRole("progressbar", { name: "Context used" });
  expect(progress).toHaveAttribute("title", "Context used: 0%");
  reply("get_state", {
    model: { provider: "fixture", id: "live", contextWindow: 1_000_000 },
    thinkingLevel: "off",
    messageCount: 5,
    cost: 0.25,
    tokensUsed: 13,
    contextWindow: 100,
  });
  reply("get_settings", { settings: { thinkingLevel: "high" } });
  reply(
    "get_state",
    { model: { provider: "fixture", id: "other" }, thinkingLevel: "high" },
    "foreign",
  );
  expect(screen.getByText("fixture/live")).toBeVisible();
  expect(screen.getByRole("button", { name: "Think: off" })).toBeVisible();
  expect(screen.queryByText("Think: high")).toBeNull();
  expect(screen.getByText("1M")).toBeVisible();
  expect(screen.getByTitle("Turns: 5")).toBeVisible();
  expect(screen.getByText("$0.25")).toBeVisible();
  expect(progress).toHaveAttribute("aria-valuetext", "13% used; model context capacity: 1M tokens");
  act(() => {
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "s1",
        measurement: measurementFixture(),
        receivedAt: Date.now(),
      }),
    );
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "foreign",
        measurement: measurementFixture({ phase: "retrying" }),
        receivedAt: Date.now(),
      }),
    );
  });
  const bar = container.querySelector(".pi-status-bar")!;
  expect(bar.querySelector(".pi-status-primary .pi-response-measurements")).toHaveTextContent(
    "First 2.0s",
  );
  expect(bar).toHaveTextContent("Live 36 tok/s");
  expect(bar).not.toHaveTextContent(/Last |Retrying/);
  expect(bar.querySelectorAll(".pi-response-measurements")).toHaveLength(1);
});

it("passes through the exact inline diff activity after an unrelated store update", async () => {
  const activityFeed = vi.mocked(ActivityFeed);
  const { store } = start();
  await act(async () => {});
  const log = () => activityFeed.mock.lastCall![0].activityLog;
  expect(log()).toEqual([]);
  act(() =>
    store.dispatch(
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "guard-edit",
        content: "edit complete",
        isError: false,
        toolName: "edit",
        filePath: "/ws/src/guard-inline.ts",
        diffPayload: { before: "const before = true;", after: "const after = true;" },
      }),
    ),
  );
  const raw = store.getState().piRpc.sessions.s1.activityLog;
  expect(log()).toBe(raw);
  expect(raw).toEqual([
    expect.objectContaining({
      type: "tool-result",
      filePath: "/ws/src/guard-inline.ts",
      toolName: "edit",
      diffPayload: expect.objectContaining({ before: "const before = true;" }),
    }),
  ]);
  const before = store.getState();
  act(() => store.dispatch(sessionConnecting("unrelated")));
  expect(store.getState()).not.toBe(before);
  expect(store.getState().piRpc.sessions.s1.activityLog).toBe(raw);
  expect(log()).toBe(raw);
});
