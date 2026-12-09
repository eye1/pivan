import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/index";
import {
  activityLoaded,
  sessionConnecting,
  textReceived,
  thinkingReceived,
  messageFinalized,
  userInputSent,
  initialPromptSent,
  type PiRpcActivityEntry,
} from "../features/session-interaction/state/piRpcSlice";
import { aiActivityMessageTarget } from "../shared/aiActivityMessageIdentity";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { projectAiInspection } from "../features/cockpit/domain/aiInspection";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import { finalizeAssistantMessage } from "../features/session-interaction/domain/piRpcAssistantMessage";
import {
  cockpitAiMessageInspected,
  cockpitAiActivityCategoryEnabledSet,
  cockpitAiSelectionChanged,
} from "../store/slices/uiPrefsSlice";

function setup() {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s"));
  return store;
}

describe("exact message identity", () => {
  it("assigns distinct operator identities on send, preserves pins through compaction and invalidates history replacements", () => {
    const store = setup();
    store.dispatch(initialPromptSent({ sessionId: "s", source: "manual", text: "same" }));
    store.dispatch(userInputSent({ sessionId: "s", text: "same" }));
    const original = store.getState().piRpc.sessions.s.activityLog;
    const items = deriveAiActivityBrowser(original).items;
    expect(new Set(items.map((item) => item.id)).size).toBe(2);
    expect(items.every((item) => item.category === "operator")).toBe(true);
    expect(store.getState().uiPrefs.cockpitAiActivityEnabledCategories.operator).toBe(false);
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
    store.dispatch(cockpitAiActivityCategoryEnabledSet({ category: "operator", enabled: true }));
    store.dispatch(cockpitAiActivityCategoryEnabledSet({ category: "assistant", enabled: false }));
    const selection = { sessionId: "s", sessionPath: null, itemId: items[0].id };
    store.dispatch(cockpitAiSelectionChanged(selection));
    for (let i = 0; i < 201; i++) store.dispatch(userInputSent({ sessionId: "s", text: "later" }));
    const compacted = store.getState().piRpc.sessions.s.activityLog;
    expect(compacted[0]).toMatchObject({ type: "compact", originalType: "initial-prompt" });
    expect(compacted[1]).toMatchObject({ type: "compact", originalType: "user-input" });
    expect(
      new Set(compacted.filter((entry) => entry.type === "compact").map((entry) => entry.id)).size,
    ).toBe(3);
    expect(store.getState().uiPrefs.cockpitAiSelection).toEqual(selection);
    const inspect = () =>
      projectAiInspection({
        browser: deriveAiActivityBrowser(store.getState().piRpc.sessions.s.activityLog),
        activityLog: store.getState().piRpc.sessions.s.activityLog,
        sessionId: "s",
        sessionPath: null,
        selection,
        enabledCategories: store.getState().uiPrefs.cockpitAiActivityEnabledCategories,
        enabledToolGroups: store.getState().uiPrefs.cockpitAiToolGroups,
        isRunning: true,
      });
    expect(inspect().selectedAiMessage).toMatchObject({
      id: selection.itemId,
      body: "same",
      isCompacted: true,
    });
    expect(inspect().selectedAiMessageIsStreaming).toBe(false);
    store.dispatch(activityLoaded({ sessionId: "s", entries: compacted }));
    expect(inspect().selectedAiMessage).toBeNull();
    store.dispatch(activityLoaded({ sessionId: "s", entries: original }));
    expect(inspect().selectedAiMessage).toBeNull();
    expect(aiActivityMessageTarget(original[0])).toBeNull();
  });

  it("keeps equal-time operator siblings distinct on history load and never marks operator-only Latest streaming", () => {
    const store = setup();
    const entries: PiRpcActivityEntry[] = [
      { type: "user-input", text: "same", ts: 1 },
      { type: "user-input", text: "same", ts: 1 },
      { type: "text", delta: "live", ts: 1 },
    ];
    store.dispatch(activityLoaded({ sessionId: "s", entries }));
    const log = store.getState().piRpc.sessions.s.activityLog;
    const browser = deriveAiActivityBrowser(log);
    expect(new Set(browser.items.map((item) => item.id)).size).toBe(3);
    const input = {
      browser,
      activityLog: log,
      sessionId: "s",
      sessionPath: "/a",
      selection: null,
      enabledCategories: { assistant: false, thinking: false, operator: true },
      enabledToolGroups: { read: true, write: true, other: true },
      isRunning: true,
    };
    expect(projectAiInspection(input).selectedAiMessageIsStreaming).toBe(false);
    const selection = { sessionId: "s", sessionPath: "/a", itemId: browser.items[0].id };
    expect(
      projectAiInspection({ ...input, selection, sessionPath: "/b" }).selectedAiMessage,
    ).toBeNull();
    expect(
      projectAiInspection({ ...input, selection, sessionId: "other" }).selectedAiMessage,
    ).toBeNull();
    expect(
      projectAiInspection({ ...input, browser: deriveAiActivityBrowser([]), selection })
        .selectedAiMessage,
    ).toBeNull();
  });

  it("distinguishes identical siblings and invalidates stale identities on reload", () => {
    const store = setup();
    const entries: PiRpcActivityEntry[] = [
      { type: "text", delta: "same", ts: 1 },
      { type: "text", delta: "same", ts: 1 },
    ];
    store.dispatch(activityLoaded({ sessionId: "s", entries }));
    const log = store.getState().piRpc.sessions.s.activityLog;
    const ids = log.map((entry) => aiActivityMessageTarget(entry)!.itemId);
    expect(new Set(ids).size).toBe(2);
    expect(
      deriveAiActivityBrowser(log)
        .items.map((item) => item.id)
        .sort(),
    ).toEqual([...ids].sort());
    store.dispatch(activityLoaded({ sessionId: "s", entries }));
    expect(
      deriveAiActivityBrowser(store.getState().piRpc.sessions.s.activityLog).items.every(
        (item) => !ids.includes(item.id),
      ),
    ).toBe(true);
  });

  it.each<PiRpcActivityEntry>([
    { type: "compact", id: "old", title: "Older text", originalType: "text", ts: 1 },
    {
      type: "text",
      delta: "Older text",
      ts: 1,
      hydrateRef: { sessionPath: "/fixture/history.jsonl", messageId: "old" },
    },
  ])("does not absorb a legacy $type row into a live assistant message", (historical) => {
    const live = { type: "text", delta: "live", ts: 2 } as const;
    expect(
      finalizeAssistantMessage([historical, live], { text: "final", messageId: "new" }, 3),
    ).toEqual([
      historical,
      { ...live, delta: "final", assistantMessage: { finalized: true, messageId: "new" } },
    ]);
  });

  it("preserves the first streamed identity through finalization/index shifts and compaction", () => {
    const store = setup();
    store.dispatch(textReceived({ sessionId: "s", delta: "first" }));
    const target = aiActivityMessageTarget(store.getState().piRpc.sessions.s.activityLog[0])!;
    store.dispatch(thinkingReceived({ sessionId: "s", delta: "reason" }));
    store.dispatch(textReceived({ sessionId: "s", delta: "second" }));
    store.dispatch(
      messageFinalized({
        sessionId: "s",
        text: "firstsecond",
        thinking: "reason",
        messageId: "durable",
      }),
    );
    const finalized = store.getState().piRpc.sessions.s.activityLog;
    expect(finalized).toHaveLength(2);
    expect(aiActivityMessageTarget(finalized[0])).toEqual(target);
    const compact = trimAndCompactActivity([
      ...finalized,
      ...Array.from({ length: 201 }, (_, i): PiRpcActivityEntry => ({
        type: "text",
        traceId: `later-${i}`,
        delta: "later",
        ts: i + 10,
      })),
    ]);
    expect(compact[0].type).toBe("compact");
    expect(aiActivityMessageTarget(compact[0])).toEqual(target);
    const hydrated = compact.map((entry, i): PiRpcActivityEntry =>
      i === 0 && entry.type === "compact"
        ? { ...entry, hydratedEntry: { type: "text", delta: "original", ts: 1 } }
        : entry,
    );
    expect(
      deriveAiActivityBrowser(hydrated).items.find((item) => item.id === target.itemId),
    ).toMatchObject({ body: "original", category: "assistant" });
  });

  it("pins the exact category atomically without altering unrelated choices or following new activity", () => {
    const store = setup();
    store.dispatch(cockpitAiActivityCategoryEnabledSet({ category: "thinking", enabled: false }));
    store.dispatch(
      cockpitAiMessageInspected({
        sessionId: "s",
        sessionPath: "/s",
        itemId: "thinking:entry-0",
        category: "thinking",
      }),
    );
    store.dispatch(textReceived({ sessionId: "s", delta: "unrelated" }));
    expect(store.getState().uiPrefs.cockpitAiSelection).toEqual({
      sessionId: "s",
      sessionPath: "/s",
      itemId: "thinking:entry-0",
    });
    expect(store.getState().uiPrefs.cockpitAiActivityEnabledCategories).toEqual({
      assistant: true,
      thinking: true,
      operator: false,
    });
    expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("ai");
  });
});
