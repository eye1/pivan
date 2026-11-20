import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAppSelector } from "../store/hooks";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { useCockpitActivityHydration } from "../features/cockpit/hooks/useCockpitActivityHydration";
import { CockpitAiTracePane } from "../features/cockpit/ui/CockpitAiTracePane";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { piRpcLoadSessionActivity, piRpcHydrateActivityEntry } from "../services/piRpc";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";

vi.mock("../services/piRpc", () => ({
  piRpcLoadSessionActivity: vi.fn(),
  piRpcHydrateActivityEntry: vi.fn(),
}));
const actions = piRpcSlice.actions;
const path = "/synthetic/a.jsonl";
const ref = { sessionPath: path, lineNumber: 8, toolUseId: "old-bash" };
const full = {
  type: "tool-result" as const,
  toolUseId: "old-bash",
  toolName: "bash",
  ts: 1,
  isError: false,
  content: "test result: ok. 47 passed 🧭",
  resultMeta: "47 lines · 1989 chars",
};
const compact: Extract<PiRpcActivityEntry, { type: "compact" }> = {
  type: "compact",
  id: "tool-result:old-bash:1",
  originalType: "tool-result",
  ts: 1,
  toolUseId: "old-bash",
  toolName: "bash",
  title: "Result: bash",
  detail: full.content,
  meta: full.resultMeta,
  resultMeta: full.resultMeta,
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function Connected({ selected = true }: { selected?: boolean }) {
  const session = useAppSelector((state) => state.piRpc.sessions.s);
  const log = session?.activityLog ?? [];
  const browser = deriveAiActivityBrowser(log);
  const onHydrate = useCockpitActivityHydration({
    sessionId: "s",
    sessionPath: session?.activeSessionPath ?? null,
    compactIds: selected
      ? log.filter((entry) => entry.type === "compact").map((entry) => entry.id)
      : [],
  });
  return (
    <CockpitAiTracePane
      aiActivityBrowser={browser}
      aiMessageCounts={browser.counts}
      aiActivityEnabledCategories={{
        assistant: false,
        thinking: false,
        operator: false,
      }}
      setAiActivityCategoryEnabled={vi.fn()}
      aiToolGroupsEnabled={{ read: true, write: true, other: true }}
      aiToolGroupCounts={browser.toolGroupCounts}
      setAiToolGroupEnabled={vi.fn()}
      browsableAiMessages={browser.items}
      selectedAiMessage={selected ? (browser.items[0] ?? null) : null}
      selectedAiMessageIsStreaming={false}
      selectedAiMessagePosition={1}
      isAiPinnedToLatest={false}
      isShowingLatestAiMessage={false}
      hasOlderAiMessage={false}
      hasNewerAiMessage={false}
      browseAiMessage={vi.fn()}
      pinLatestAiMessage={vi.fn()}
      isLivePiRpcRunning={false}
      piRpcActivityLog={log}
      onHydrateCompactEntry={onHydrate}
      durableSessionPath={session?.activeSessionPath}
      onOpenMarkdownLink={vi.fn()}
    />
  );
}
function setup(entry: PiRpcActivityEntry = compact, sessionPath: string | null = path) {
  const store = createTestStore({
    harness: {
      ...createTestStore().getState().harness,
      liveCockpitSessionId: 1,
      piRpcSessionIds: [1],
      piRpcSessionIdByCockpitId: { 1: "s" },
    },
  });
  store.dispatch(actions.sessionConnecting("s"));
  store.dispatch(actions.activityLoaded({ sessionId: "s", entries: [entry], sessionPath }));
  return { ...renderWithProviders(<Connected />, { store }), store };
}
function current(store: ReturnType<typeof createTestStore>) {
  return store.getState().piRpc.sessions.s?.activityLog[0] as typeof compact | undefined;
}

beforeEach(() => {
  vi.mocked(piRpcLoadSessionActivity).mockReset();
  vi.mocked(piRpcHydrateActivityEntry).mockReset();
  vi.mocked(piRpcLoadSessionActivity).mockResolvedValue({
    sessionPath: path,
    entries: [{ ...full, hydrateRef: ref }],
  });
  vi.mocked(piRpcHydrateActivityEntry).mockResolvedValue({ sessionPath: path, entry: full });
});

describe("Debug compact disclosure connected command/Redux", () => {
  it("renders a full operator message without a copy button", () => {
    setup({ type: "user-input", text: "Full operator message λ", ts: 1 });
    expect(screen.getByText("Full operator message λ")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument();
  });
  it.each(["manual", "kanban-dispatcher", "followup"] as const)(
    "expands exact %s operator original without a copy button, releases and reopens",
    async (origin) => {
      const text = "# Saved operator λ 🚀\n\n  exact  spaces\n".repeat(40);
      const input: PiRpcActivityEntry =
        origin === "followup"
          ? { type: "user-input", text, ts: 1 }
          : { type: "initial-prompt", text, source: origin, ts: 1 };
      const entry = trimAndCompactActivity([
        { ...input, operatorKey: createHash("sha256").update(text).digest("hex") },
        ...Array.from({ length: 200 }, (_, ts) => ({
          type: "status" as const,
          status: "later",
          ts,
        })),
      ])[0];
      if (entry.type !== "compact") throw new Error("expected compact operator");
      const saved = {
        type: "user-input" as const,
        text,
        ts: 1,
        hydrateRef: { sessionPath: path, messageId: "operator" },
        operatorKey: createHash("sha256").update(text).digest("hex"),
      };
      vi.mocked(piRpcLoadSessionActivity).mockResolvedValue({
        sessionPath: path,
        entries: [saved],
      });
      vi.mocked(piRpcHydrateActivityEntry).mockResolvedValue({ sessionPath: path, entry: saved });
      const view = setup(entry);
      expect(screen.queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument();
      await waitFor(() => expect(current(view.store)?.hydrateStatus).toBe("loaded"));
      expect(
        deriveAiActivityBrowser(view.store.getState().piRpc.sessions.s.activityLog).items[0],
      ).toMatchObject({ body: text });
      expect(screen.queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument();
      expect(screen.getAllByText("Saved operator λ 🚀", { selector: "h3" })).toHaveLength(40);
      view.rerender(<Connected selected={false} />);
      expect(current(view.store)?.hydratedEntry).toBeUndefined();
      view.rerender(<Connected />);
      await waitFor(() => expect(current(view.store)?.hydrateStatus).toBe("loaded"));
      expect(piRpcLoadSessionActivity).toHaveBeenCalledTimes(1);
      expect(piRpcHydrateActivityEntry).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole("button", { name: "Copy prompt" })).not.toBeInTheDocument();
      view.unmount();
      expect(current(view.store)?.hydratedEntry).toBeUndefined();
    },
  );
  it("renders content before counts, lazily restores the exact missing ref and displays the original", async () => {
    const { store, unmount, container } = setup();
    expect(container.querySelector(".task-cockpit-tool-call-result pre")?.textContent).toBe(
      full.content,
    );
    expect(screen.getByText(full.resultMeta)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
    await waitFor(() => expect(current(store)?.hydrateStatus).toBe("loaded"));
    expect(piRpcLoadSessionActivity).toHaveBeenCalledExactlyOnceWith(path);
    expect(piRpcHydrateActivityEntry).toHaveBeenCalledExactlyOnceWith(ref, "tool-result");
    expect(container.querySelector(".task-cockpit-tool-call-result pre")?.textContent).toBe(
      full.content,
    );
    unmount();
    expect(current(store)?.hydratedEntry).toBeUndefined();
  });
  it("claims an already-loaded Session original so Session release cannot clear active Debug", () => {
    const { store, unmount } = setup({
      ...compact,
      hydrateRef: ref,
      hydrateStatus: "loaded",
      hydratedEntry: full,
      hydrateConsumers: ["session"],
    });
    act(() => {
      store.dispatch(actions.compactHydrationReleased({ sessionId: "s", compactId: compact.id }));
    });
    expect(current(store)?.hydratedEntry).toEqual(full);
    expect(piRpcHydrateActivityEntry).not.toHaveBeenCalled();
    unmount();
    expect(current(store)?.hydratedEntry).toBeUndefined();
  });

  it("uses an existing ref without history IO and preserves a Session lease on Debug unmount", async () => {
    const { store, unmount } = setup({ ...compact, hydrateRef: ref });
    await waitFor(() => expect(current(store)?.hydrateStatus).toBe("loaded"));
    act(() => {
      store.dispatch(actions.compactHydrationStarted({ sessionId: "s", compactId: compact.id }));
    });
    unmount();
    expect(current(store)?.hydratedEntry).toEqual(full);
    expect(piRpcLoadSessionActivity).not.toHaveBeenCalled();
    store.dispatch(actions.compactHydrationReleased({ sessionId: "s", compactId: compact.id }));
    expect(current(store)?.hydratedEntry).toBeUndefined();
  });
  it("deduplicates clicks while loading and preserves preview through a sanitized error and retry", async () => {
    const pending = deferred<Awaited<ReturnType<typeof piRpcLoadSessionActivity>>>();
    vi.mocked(piRpcLoadSessionActivity).mockReturnValueOnce(pending.promise);
    const view = setup();
    const { store } = view;
    expect(screen.getByRole("status")).toHaveTextContent("Loading original…");
    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
    view.rerender(<Connected />);
    view.rerender(<Connected />);
    expect(piRpcLoadSessionActivity).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ sessionPath: path, entries: [] });
    });
    expect(screen.getByRole("alert")).toHaveTextContent("No durable AI session reference");
    // A failed automatic attempt settles; ordinary rerenders never retry it.
    view.rerender(<Connected />);
    expect(piRpcLoadSessionActivity).toHaveBeenCalledTimes(1);
    expect(screen.getByText(full.content)).toBeInTheDocument();
    vi.mocked(piRpcHydrateActivityEntry).mockRejectedValueOnce(
      new Error("read failed token=secret-value"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry original" }));
    await waitFor(() => expect(current(store)?.hydrateError).toContain("read failed"));
    expect(current(store)?.hydrateError).not.toContain("secret-value");
    fireEvent.click(screen.getByRole("button", { name: "Retry original" }));
    await waitFor(() => expect(current(store)?.hydrateStatus).toBe("loaded"));
  });
  it.each(["path", "reload", "clear", "reconnect", "remove", "selection", "unmount"])(
    "rejects late history after %s without publishing refs or starting hydration",
    async (change) => {
      const pending = deferred<Awaited<ReturnType<typeof piRpcLoadSessionActivity>>>();
      vi.mocked(piRpcLoadSessionActivity).mockReturnValueOnce(pending.promise);
      const view = setup();
      act(() => {
        if (change === "path")
          view.store.dispatch(
            actions.sessionPathUpdated({ sessionId: "s", sessionPath: "/synthetic/b.jsonl" }),
          );
        if (change === "reload")
          view.store.dispatch(
            actions.activityLoaded({ sessionId: "s", entries: [compact], sessionPath: path }),
          );
        if (change === "clear") view.store.dispatch(actions.clearActivity("s"));
        if (change === "reconnect") view.store.dispatch(actions.sessionConnecting("s"));
        if (change === "remove") view.store.dispatch(actions.sessionRemoved("s"));
      });
      if (change === "selection") view.rerender(<Connected selected={false} />);
      if (change === "unmount") view.unmount();
      await act(async () => {
        pending.resolve({ sessionPath: path, entries: [{ ...full, hydrateRef: ref }] });
      });
      if (change === "reload" || change === "reconnect") {
        // The stale history read is rejected; only the fresh scope's own attempt may hydrate.
        await waitFor(() => expect(current(view.store)?.hydrateStatus).toBe("loaded"));
        expect(piRpcLoadSessionActivity).toHaveBeenCalledTimes(2);
        expect(piRpcHydrateActivityEntry).toHaveBeenCalledTimes(1);
        return;
      }
      expect(piRpcHydrateActivityEntry).not.toHaveBeenCalled();
      expect(current(view.store)?.hydratedEntry).toBeUndefined();
      expect(current(view.store)?.hydrateRef).toBeUndefined();
    },
  );
  it.each(["foreign-history", "wrong-tool", "wrong-type", "foreign-result"])(
    "fails closed for %s",
    async (kind) => {
      if (kind === "foreign-history")
        vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
          sessionPath: "/synthetic/b.jsonl",
          entries: [],
        });
      if (kind === "wrong-tool")
        vi.mocked(piRpcHydrateActivityEntry).mockResolvedValueOnce({
          sessionPath: path,
          entry: { ...full, toolUseId: "other" },
        });
      if (kind === "wrong-type")
        vi.mocked(piRpcHydrateActivityEntry).mockResolvedValueOnce({
          sessionPath: path,
          entry: { type: "text", delta: "foreign", ts: 1 },
        });
      if (kind === "foreign-result")
        vi.mocked(piRpcHydrateActivityEntry).mockResolvedValueOnce({
          sessionPath: "/synthetic/b.jsonl",
          entry: full,
        });
      const { store } = setup();
      await waitFor(() => expect(current(store)?.hydrateStatus).toBe("error"));
      expect(current(store)?.hydratedEntry).toBeUndefined();
      expect(screen.getByRole("button", { name: "Retry original" })).toBeEnabled();
    },
  );
  it("rejects a late original after browsing away and leaves no retained bodies across repeated visits", async () => {
    const pending = deferred<Awaited<ReturnType<typeof piRpcHydrateActivityEntry>>>();
    vi.mocked(piRpcHydrateActivityEntry).mockReturnValueOnce(pending.promise);
    const view = setup({ ...compact, hydrateRef: ref });
    view.rerender(<Connected selected={false} />);
    await act(async () => {
      pending.resolve({ sessionPath: path, entry: full });
    });
    expect(current(view.store)?.hydratedEntry).toBeUndefined();
    for (let visit = 0; visit < 5; visit++) {
      view.rerender(<Connected />);
      await waitFor(() => expect(current(view.store)?.hydrateStatus).toBe("loaded"));
      view.rerender(<Connected selected={false} />);
      expect(current(view.store)?.hydratedEntry).toBeUndefined();
    }
  });
  it("does not confuse duplicate tool IDs in another session or accept ambiguous same-session history", async () => {
    vi.mocked(piRpcLoadSessionActivity).mockResolvedValueOnce({
      sessionPath: path,
      entries: [
        { ...full, hydrateRef: ref },
        { ...full, hydrateRef: { ...ref, lineNumber: 9 } },
      ],
    });
    const { store } = setup();
    act(() => {
      store.dispatch(actions.sessionConnecting("other"));
      store.dispatch(
        actions.activityLoaded({
          sessionId: "other",
          entries: [{ ...compact, detail: "another session" }],
          sessionPath: "/synthetic/b.jsonl",
        }),
      );
    });
    const other = store.getState().piRpc.sessions.other;
    await waitFor(() => expect(current(store)?.hydrateError).toContain("ambiguous tool identity"));
    expect(piRpcHydrateActivityEntry).not.toHaveBeenCalled();
    expect(store.getState().piRpc.sessions.other).toBe(other);
  });
  it("labels unavailable originals without hiding the retained output", () => {
    setup(compact, null);
    expect(screen.getByText(/Original unavailable — no saved session path/)).toBeInTheDocument();
    expect(screen.getByText(full.content)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Expand original" })).not.toBeInTheDocument();
  });
});
