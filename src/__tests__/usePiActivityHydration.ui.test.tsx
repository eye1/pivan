import { act } from "@testing-library/react";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import { usePiActivityHydration } from "../features/session-interaction/hooks/usePiActivityHydration";
import {
  activityLoaded,
  sessionConnecting,
} from "../features/session-interaction/state/piRpcSlice";
import { piRpcHydrateActivityEntry, piRpcLoadSessionActivity } from "../services/piRpc";
import { useAppSelector } from "../store/hooks";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { createTestStore } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";

vi.mock("../services/piRpc", () => ({
  piRpcHydrateActivityEntry: vi.fn(),
  piRpcLoadSessionActivity: vi.fn(),
}));
const hydrate = vi.mocked(piRpcHydrateActivityEntry);
const load = vi.mocked(piRpcLoadSessionActivity);
const sessionId = "s1";
const path = "/tmp/saved.jsonl";

function setup(entry: Extract<PiRpcActivityEntry, { type: "compact" }>) {
  vi.clearAllMocks();
  const store = createTestStore();
  store.dispatch(sessionConnecting(sessionId));
  const replaceHistory = () =>
    store.dispatch(activityLoaded({ sessionId, entries: [entry], sessionPath: path }));
  replaceHistory();
  const { result } = renderHookWithProviders(
    () =>
      usePiActivityHydration(
        sessionId,
        useAppSelector((state) => state.piRpc.sessions[sessionId].activityLog),
        path,
      ),
    { store },
  );
  return {
    result,
    replaceHistory,
    entry: () => store.getState().piRpc.sessions[sessionId].activityLog[0],
  };
}

it.each(["manual", "kanban-dispatcher"] as const)(
  "hydrates the exact %s initial prompt and rejects a replaced-history result",
  async (source) => {
    const text = "# Exact original λ\n\n  keep  spaces\n".repeat(40);
    const operatorKey = createHash("sha256").update(text).digest("hex");
    const hydrateRef = { sessionPath: path, messageId: "initial" };
    const { result, replaceHistory, entry } = setup({
      type: "compact",
      id: "operator",
      title: "Initial prompt",
      originalType: "initial-prompt",
      ts: 1,
      initialPrompt: { source },
      operatorKey,
      hydrateRef,
    });
    const reply = {
      sessionPath: path,
      entry: { type: "user-input", text, operatorKey, ts: 1 },
    } as const;
    hydrate.mockResolvedValueOnce(reply);
    const request = () => result.current.handleHydrateCompactEntry("operator");
    await act(async () => request());
    expect(hydrate).toHaveBeenLastCalledWith(hydrateRef, "user-input");
    expect(entry()).toMatchObject({ hydratedEntry: { type: "initial-prompt", source, text } });
    act(() => result.current.handleReleaseCompactEntry("operator"));
    let finish!: (value: typeof reply) => void;
    hydrate.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    act(request);
    act(() => {
      replaceHistory();
    });
    await act(async () => finish(reply));
    expect(entry()).not.toHaveProperty("hydratedEntry");
  },
);

it("uses durable history to supply a missing ref before hydrating the compact original", async () => {
  const hydrateRef = { sessionPath: path, lineNumber: 8, messageId: "m1" };
  const { result, entry } = setup({
    type: "compact",
    id: "text:1",
    title: "Assistant",
    detail: "recoverable preview",
    meta: "1 line · 19 chars",
    originalType: "text",
    ts: 1,
  });
  load.mockResolvedValueOnce({
    sessionPath: path,
    entries: [{ type: "text", delta: "recoverable preview", ts: 1, hydrateRef }],
  });
  hydrate.mockResolvedValueOnce({
    sessionPath: path,
    entry: { type: "text", delta: "full durable original", ts: 1 },
  });
  await act(async () => result.current.handleHydrateCompactEntry("text:1"));
  expect(load).toHaveBeenCalledExactlyOnceWith(path);
  expect(hydrate).toHaveBeenCalledExactlyOnceWith(hydrateRef, "text");
  expect(entry()).toMatchObject({
    type: "compact",
    hydrateStatus: "loaded",
    hydratedEntry: { type: "text", delta: "full durable original" },
  });
});
