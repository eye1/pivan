import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { usePiRpcEvents } from "../hooks/usePiRpcEvents";
import { invoke, listen } from "../services/nativeTransport";
import { createTestStore } from "./factories/store";
import { fakePiBridge, piEventSetters } from "./factories/piEventBridge";

vi.mock("../services/nativeTransport", () => ({ invoke: vi.fn(), listen: vi.fn() }));

it("waits for registration, calls the latest readiness callback, and releases every listener", async () => {
  let register!: () => void;
  const bridge = fakePiBridge(
    new Promise<void>((resolve) => {
      register = resolve;
    }),
  );
  const store = createTestStore();
  const setters = piEventSetters();
  const first = vi.fn();
  const ready = vi.fn(() => {
    expect([...bridge.listeners.keys()]).toEqual(["pi-rpc:response"]);
    expect(invoke).not.toHaveBeenCalled();
  });
  const view = renderHook(
    ({ onReady }) => usePiRpcEvents("sid", null, store.dispatch, setters, null, onReady),
    { initialProps: { onReady: first } },
  );
  view.rerender({ onReady: ready });
  expect(listen).toHaveBeenCalledExactlyOnceWith("pi-rpc:response", expect.any(Function));
  expect(ready).not.toHaveBeenCalled();
  await act(async () => register());
  expect(first).not.toHaveBeenCalled();
  expect(ready).toHaveBeenCalledOnce();
  expect(invoke).toHaveBeenCalledWith("pi_rpc_send_raw", {
    sessionId: "sid",
    json: '{"type":"get_commands"}',
  });
  expect(invoke).toHaveBeenCalledWith("pi_rpc_send_raw", {
    sessionId: "sid",
    json: '{"type":"get_settings"}',
  });
  expect(invoke).toHaveBeenCalledWith("pi_rpc_send_raw", {
    sessionId: "sid",
    json: expect.stringContaining('"type":"get_state"'),
  });
  const workspace = {
    name: "rh-hygiene",
    description: "Workspace prompt",
    source: "agent-command",
  };
  act(() => bridge.emit("workspace-commands", { sessionId: "sid", commands: [workspace] }));
  act(() =>
    bridge.emit("response", {
      sessionId: "sid",
      command: "get_commands",
      success: true,
      data: {
        commands: [
          { name: "rh-hygiene", description: "Native prompt" },
          { name: "browse", description: "Browse" },
        ],
      },
    }),
  );
  const commands = setters.setAllCommands.mock.lastCall?.[0] ?? [];
  expect(commands.map(({ name }) => name)).toEqual(
    expect.arrayContaining(["compact", "browse", "rh-hygiene"]),
  );
  expect(commands.filter(({ name }) => name === workspace.name)).toEqual([workspace]);
  const subscriptions = [...bridge.listeners.keys()];
  expect(subscriptions).toContain("pi-rpc:status");
  view.unmount();
  expect(bridge.release.mock.calls.map(([name]) => name).sort()).toEqual(subscriptions.sort());
  expect(bridge.listeners.size).toBe(0);
});

it("releases a late response listener without notifying readiness or starting more listeners", async () => {
  let register!: () => void;
  const bridge = fakePiBridge(
    new Promise<void>((resolve) => {
      register = resolve;
    }),
  );
  const store = createTestStore();
  const setters = piEventSetters();
  const ready = vi.fn();
  const view = renderHook(() => usePiRpcEvents("sid", null, store.dispatch, setters, null, ready));
  view.unmount();
  await act(async () => register());
  expect(bridge.release).toHaveBeenCalledExactlyOnceWith("pi-rpc:response");
  expect(bridge.listeners.size).toBe(0);
  expect(ready).not.toHaveBeenCalled();
  expect(listen).toHaveBeenCalledTimes(1);
  expect(invoke).not.toHaveBeenCalled();
});
