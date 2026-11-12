import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
afterEach(() => vi.restoreAllMocks());
const discoveries = (source?: string) =>
  vi
    .mocked(piRpcGetAvailableModelsSnapshot)
    .mock.calls.filter(([request]) => !request?.cancel && (!source || request?.source === source));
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
    await tick();
    pending.get("general")!.resolve({ models: [] });
    await tick();
    stop();
  });
  it("reuses successful choices and successful empty sources across days and consumers", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    const stop = resource.subscribe("session", true, vi.fn());
    pending.get("general")!.resolve({ models: [direct] });
    pending.get("claude-code")!.resolve({ models: [] });
    await tick();
    stop();
    await tick();
    for (const elapsed of [60_001, 3_600_000, 7 * 86_400_000]) {
      clock.mockReturnValue(elapsed);
      const reopened = resource.subscribe("session", true, vi.fn());
      expect(resource.read("session")).toMatchObject({ models: [direct], loading: false });
      expect(await resource.whenReady("session", true, new AbortController().signal)).toMatchObject(
        {
          models: [direct],
          loading: false,
        },
      );
      reopened();
      await tick();
    }
    expect(discoveries()).toHaveLength(2);
  });
  it("reopens only the failed source, without concurrent retry storms", async () => {
    const stop = resource.subscribe("partial", true, vi.fn());
    pending.get("general")!.resolve({ models: [direct] });
    pending.get("claude-code")!.resolve({ models: [], claudeCodeError: "CLI unavailable" });
    await tick();
    const second = resource.subscribe("partial", true, vi.fn());
    expect(discoveries()).toHaveLength(2);
    stop();
    second();
    await tick();
    const reopened = resource.subscribe("partial", true, vi.fn());
    expect(discoveries("general")).toHaveLength(1);
    expect(discoveries("claude-code")).toHaveLength(2);
    expect(resource.read("partial")).toMatchObject({ models: [direct], loading: true });
    pending.get("claude-code")!.resolve({ models: [subscription] });
    await tick();
    reopened();
  });
  it("retains resolved-error refresh rows but accepts an authoritative empty success", async () => {
    const stop = resource.subscribe("refresh-error", false, vi.fn());
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    resource.refresh();
    pending.get("general")!.resolve({ models: [], error: "Discovery failed" });
    await tick();
    expect(resource.read("refresh-error")).toMatchObject({
      models: [direct],
      cached: true,
      loading: false,
      warning: "Discovery failed",
    });
    resource.refresh();
    pending.get("general")!.resolve({ models: [] });
    await tick();
    expect(resource.read("refresh-error")).toMatchObject({
      models: [],
      cached: false,
      loading: false,
      warning: null,
    });
    stop();
  });
  it("shows a shared source failure once without losing source-specific retry ownership", async () => {
    const stop = resource.subscribe("same-error", true, vi.fn());
    pending.get("general")!.resolve({ models: [], error: "Synthetic discovery failure" });
    pending.get("claude-code")!.resolve({ models: [], error: "Synthetic discovery failure" });
    await tick();
    expect(resource.read("same-error")).toMatchObject({
      loading: false,
      warning: "Synthetic discovery failure",
    });
    stop();
    await tick();
    const reopened = resource.subscribe("same-error", true, vi.fn());
    expect(discoveries("general")).toHaveLength(2);
    expect(discoveries("claude-code")).toHaveLength(2);
    reopened();
  });
  it("preserves a completed source across cancellation and same-turn handoff", async () => {
    const stop = resource.subscribe("cancel", true, vi.fn());
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    const retired = pending.get("claude-code")!;
    stop();
    const handoff = resource.subscribe("cancel", true, vi.fn());
    await tick();
    expect(discoveries()).toHaveLength(2);
    handoff();
    await tick();
    const reopened = resource.subscribe("cancel", true, vi.fn());
    expect(discoveries("general")).toHaveLength(1);
    expect(discoveries("claude-code")).toHaveLength(2);
    retired.resolve({ models: [subscription] });
    await tick();
    expect(resource.read("cancel")).toMatchObject({ models: [direct], loading: true });
    pending.get("claude-code")!.resolve({ models: [] });
    await tick();
    reopened();
  });
  it("retains only same-workspace general success across integration changes", async () => {
    const stop = resource.subscribe("on:1", true, vi.fn(), "workspace");
    pending.get("general")!.resolve({ models: [direct] });
    pending.get("claude-code")!.resolve({ models: [subscription] });
    await tick();
    stop();
    const off = resource.subscribe("off:2", false, vi.fn(), "workspace");
    expect(resource.read("off:2")).toMatchObject({ models: [direct], loading: false });
    expect(discoveries()).toHaveLength(2);
    off();
    const on = resource.subscribe("on:3", true, vi.fn(), "workspace");
    const retired = pending.get("claude-code")!;
    expect(discoveries("general")).toHaveLength(1);
    on();
    const other = resource.subscribe("other:on:3", true, vi.fn(), "other");
    retired.resolve({ models: [subscription] });
    await tick();
    expect(resource.read("other:on:3").models).toEqual([]);
    expect(discoveries("general")).toHaveLength(2);
    other();
  });
  it("coalesces auth uncertainty and fences superseded refresh replies", async () => {
    const stop = resource.subscribe("auth", false, vi.fn());
    const old = pending.get("general")!;
    resource.invalidate();
    resource.invalidate();
    resource.invalidate();
    expect(resource.read("auth").models).toEqual([]);
    await tick();
    expect(discoveries()).toHaveLength(2);
    old.resolve({ models: [subscription] });
    await tick();
    expect(resource.read("auth")).toMatchObject({ models: [], loading: true });
    const replaced = pending.get("general")!;
    resource.refresh();
    replaced.resolve({ models: [subscription] });
    pending.get("general")!.resolve({ models: [direct] });
    await tick();
    expect(resource.read("auth")).toMatchObject({ models: [direct], loading: false });
    stop();
    await tick();
    resource.invalidate();
    const reopened = resource.subscribe("auth", false, vi.fn());
    expect(resource.read("auth").models).toEqual([]);
    reopened();
  });
});
