import { beforeEach, describe, expect, it, vi } from "vitest";
import { piRpcGetAvailableModelsSnapshot, type PiModelChoicesSnapshot } from "../services/piRpc";
vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
const direct = { provider: "anthropic", id: "same", authMethod: "oauth" as const };
const subscription = { provider: "claude-code", id: "same" };
const tick = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
};
let resource: typeof import("../features/session-interaction/adapters/modelChoices").modelChoices;
let pending: Map<string, { resolve: (value: PiModelChoicesSnapshot) => void; reject: () => void }>;
beforeEach(async () => {
  vi.resetModules();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockReset();
  pending = new Map();
  vi.mocked(piRpcGetAvailableModelsSnapshot).mockImplementation((request) => {
    if (request?.cancel) return Promise.resolve({ models: [] });
    return new Promise((resolve, reject) => pending.set(request!.source, { resolve, reject }));
  });
  resource = (await import("../features/session-interaction/adapters/modelChoices")).modelChoices;
});
describe("on-demand future-process model preparation", () => {
  it("coalesces independent consumers, publishes partial choices and reuses a warm opening", async () => {
    const first = resource.subscribe("workspace:on:1", true, vi.fn());
    const second = resource.subscribe("workspace:on:1", true, vi.fn());
    expect(piRpcGetAvailableModelsSnapshot).toHaveBeenCalledTimes(2);
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    expect(resource.read("workspace:on:1")).toMatchObject({ models: [direct], loading: true });
    pending.get("claude-code")!.resolve({ models: [subscription] });
    await tick();
    expect(resource.read("workspace:on:1")).toMatchObject({
      models: [direct, subscription],
      loading: false,
    });
    first();
    second();
    await tick();
    const reopened = resource.subscribe("workspace:on:1", true, vi.fn());
    expect(piRpcGetAvailableModelsSnapshot).toHaveBeenCalledTimes(2);
    reopened();
  });
  it("isolates failed providers without losing valid choices", async () => {
    const stop = resource.subscribe("partial", true, vi.fn());
    pending.get("general")!.reject();
    pending.get("claude-code")!.resolve({ models: [subscription] });
    await tick();
    expect(resource.read("partial")).toMatchObject({
      models: [subscription],
      loading: false,
      warning: expect.stringContaining("Model choices unavailable"),
    });
    stop();
  });
  it("cancels the last interest, ignores late replies, and fences changed contexts", async () => {
    const stop = resource.subscribe("old", true, vi.fn());
    const old = pending.get("general")!;
    stop();
    await tick();
    expect(
      vi.mocked(piRpcGetAvailableModelsSnapshot).mock.calls.filter(([arg]) => arg?.cancel),
    ).toHaveLength(2);
    const stopNew = resource.subscribe("new:off", false, vi.fn());
    old.resolve({ models: [subscription] });
    await tick();
    expect(resource.read("new:off").models).toEqual([]);
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    expect(resource.read("new:off")).toMatchObject({ models: [direct], loading: false });
    stopNew();
  });
  it("keeps cached rows during explicit refresh, and drops them on auth invalidation", async () => {
    const stop = resource.subscribe("refresh", false, vi.fn());
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    resource.refresh();
    expect(resource.read("refresh")).toMatchObject({
      models: [direct],
      loading: true,
      cached: true,
    });
    pending.get("general")!.reject();
    await tick();
    expect(resource.read("refresh")).toMatchObject({
      models: [direct],
      loading: false,
      cached: true,
      warning: expect.stringContaining("unavailable"),
    });
    resource.invalidate();
    expect(resource.read("refresh")).toMatchObject({ models: [], loading: true });
    pending.get("general")!.resolve({ models: [] });
    await tick();
    stop();
  });
  it("expires reuse after sixty seconds without polling", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(100_000);
    const stop = resource.subscribe("ttl", false, vi.fn());
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    stop();
    await tick();
    clock.mockReturnValue(160_001);
    const reopened = resource.subscribe("ttl", false, vi.fn());
    expect(piRpcGetAvailableModelsSnapshot).toHaveBeenCalledTimes(2);
    expect(resource.read("ttl")).toMatchObject({ models: [direct], loading: true });
    reopened();
    clock.mockRestore();
  });
});
