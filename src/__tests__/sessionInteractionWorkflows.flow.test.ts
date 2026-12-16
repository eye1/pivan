import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { createLiveAuthWorkflow } from "../features/session-interaction/application/liveAuth";
import {
  executeSessionCommand,
  submitSessionPrompt,
} from "../features/session-interaction/application/inputCommands";
import { hydrateCompactActivity } from "../features/session-interaction/application/hydrateActivity";
import { routePiCommand } from "../shared/pi";
import type { PiRpcActivityEntry, PiRpcHydratableActivityEntry } from "../shared/piActivity";
import type { PiAuthEventEnvelope } from "../features/session-interaction/domain/authTypes";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const request = {
  operationId: "synthetic-operation",
  providerId: "synthetic",
  method: "oauth" as const,
};

describe("framework-free live auth lifetime", () => {
  it("cancels pending subscription, releases it on arrival and never starts login", async () => {
    const subscription = deferred<() => void>();
    const release = vi.fn();
    const start = vi.fn();
    const cancel = vi.fn(async () => {});
    const workflow = createLiveAuthWorkflow({
      listen: () => subscription.promise,
      start,
      cancel,
      respond: vi.fn(),
    });
    const receive = vi.fn();
    const pending = workflow.start(request, receive);
    expect(start).not.toHaveBeenCalled();
    expect(workflow.cancel()).toBe(true);
    subscription.resolve(release);
    expect(await pending).toEqual({ status: "cancelled" });
    expect(release).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledExactlyOnceWith(request.operationId);
    expect(start).not.toHaveBeenCalled();
    expect(receive).not.toHaveBeenCalled();
    expect(workflow.cancel()).toBe(false);
  });

  it("filters foreign and cancelled events and ignores late start rejection", async () => {
    let emit!: (event: PiAuthEventEnvelope) => void;
    const started = deferred<void>();
    const release = vi.fn();
    const workflow = createLiveAuthWorkflow({
      listen: async (receive) => {
        emit = receive;
        return release;
      },
      start: () => started.promise,
      cancel: async () => {},
      respond: vi.fn(),
    });
    const receive = vi.fn();
    const pending = workflow.start(request, receive);
    await Promise.resolve();
    emit({ operationId: "foreign", event: { type: "progress" } });
    expect(receive).not.toHaveBeenCalled();
    emit({ operationId: request.operationId, event: { type: "progress", message: "Waiting" } });
    expect(receive).toHaveBeenCalledTimes(1);
    workflow.cancel();
    emit({ operationId: request.operationId, event: { type: "failed" } });
    started.reject(new Error("late transport failure"));
    expect(await pending).toEqual({ status: "cancelled" });
    expect(receive).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("reports subscription failure without starting and active startup failure with cleanup", async () => {
    const error = new Error("synthetic unavailable");
    const start = vi.fn();
    const first = createLiveAuthWorkflow({
      listen: async () => {
        throw error;
      },
      start,
      cancel: async () => {},
      respond: vi.fn(),
    });
    expect(await first.start(request, vi.fn())).toEqual({ status: "failed", error });
    expect(start).not.toHaveBeenCalled();
    const release = vi.fn();
    const second = createLiveAuthWorkflow({
      listen: async () => release,
      start: async () => {
        throw error;
      },
      cancel: async () => {},
      respond: vi.fn(),
    });
    expect(await second.start(request, vi.fn())).toEqual({ status: "failed", error });
    expect(second.operationId).toBeNull();
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe("input intent and transport contract", () => {
  function commandPorts() {
    return {
      sendRaw: vi.fn(async (_json: string) => {}),
      compactionRequested: vi.fn(),
      turnStarted: vi.fn(),
      inputRecorded: vi.fn(),
      rejected: vi.fn(),
      failed: vi.fn(),
      renameFailed: vi.fn(),
      requestSettings: vi.fn(),
      requestAuth: vi.fn(),
    };
  }
  it("publishes exact input before transport and preserves rejection and image references", async () => {
    const order: string[] = [];
    const error = new Error("rejected");
    const images = [{ tempPath: "/synthetic/image.png", mimeType: "image/png" }];
    const send = vi.fn(async () => {
      order.push("transport");
      throw error;
    });
    const result = submitSessionPrompt(
      { sessionId: "s", text: "body", displayText: "body", images },
      {
        recordInput: (text) => order.push(text),
        send,
      },
    );
    await expect(result).rejects.toBe(error);
    expect(order).toEqual(["body", "transport"]);
    expect(send).toHaveBeenCalledExactlyOnceWith("s", "body", images, true);
  });
  it("keeps auth local and queued/steering command payloads unchanged", () => {
    const ports = commandPorts();
    executeSessionCommand(routePiCommand("/login synthetic"), ports);
    expect(ports.requestAuth).toHaveBeenCalledExactlyOnceWith({
      mode: "login",
      providerRef: "synthetic",
    });
    expect(ports.sendRaw).not.toHaveBeenCalled();
    const json = JSON.stringify({ type: "steer", message: "next instruction" });
    executeSessionCommand({ type: "rpc+dispatch", json, dispatchText: "next instruction" }, ports);
    expect(ports.inputRecorded).toHaveBeenCalledExactlyOnceWith("next instruction");
    expect(ports.sendRaw).toHaveBeenCalledExactlyOnceWith(json);
    expect(ports.turnStarted).not.toHaveBeenCalled();
  });
  it("preserves compact/settings intent and rejected-command failure visibility", async () => {
    const ports = commandPorts();
    executeSessionCommand(routePiCommand("/compact"), ports);
    expect(ports.compactionRequested).toHaveBeenCalledTimes(1);
    expect(ports.sendRaw).toHaveBeenCalledWith('{"type":"compact"}');
    executeSessionCommand(routePiCommand("/settings"), ports);
    expect(ports.requestSettings).toHaveBeenCalledTimes(1);
    expect(ports.sendRaw).toHaveBeenCalledTimes(1);
    executeSessionCommand(routePiCommand("/tree"), ports);
    expect(ports.rejected).toHaveBeenCalledWith(
      "/tree is not supported in GUI mode. Use /rewind or /fork to browse session entries.",
    );
    const error = new Error("transport unavailable");
    ports.sendRaw.mockRejectedValueOnce(error);
    executeSessionCommand(routePiCommand("/new"), ports);
    await Promise.resolve();
    expect(ports.turnStarted).toHaveBeenCalledTimes(1);
    expect(ports.failed).toHaveBeenCalledWith(error, "send Pi RPC command");
  });
});

const compact: PiRpcActivityEntry = {
  type: "compact",
  id: "text:1",
  title: "Assistant",
  detail: "preview",
  meta: "1 line · 7 chars",
  originalType: "text",
  ts: 1,
};
const ref = { sessionPath: "/synthetic/history.jsonl", lineNumber: 8, messageId: "m1" };
const full: PiRpcHydratableActivityEntry = { type: "text", delta: "complete", ts: 1 };

describe("compact activity recovery and state settlement", () => {
  it("assigns the native-compatible full-text key at ingestion before bounded compaction", () => {
    const text = "  original λ 🚀\n".repeat(40);
    const { reducer, actions } = piRpcSlice;
    let state = reducer(undefined, actions.sessionConnecting("keyed"));
    state = reducer(
      state,
      actions.initialPromptSent({ sessionId: "keyed", text, source: "manual" }),
    );
    expect(state.sessions.keyed.activityLog.at(-1)).toMatchObject({
      operatorKey: createHash("sha256").update(text).digest("hex"),
    });
    state = reducer(
      state,
      actions.activityLoaded({
        sessionId: "keyed",
        entries: [
          { type: "user-input", text, ts: 1 },
          ...Array.from({ length: 200 }, (_, ts) => ({
            type: "status" as const,
            status: "later",
            ts,
          })),
        ],
      }),
    );
    expect(state.sessions.keyed.activityLog[0]).toMatchObject({
      type: "compact",
      operatorKey: createHash("sha256").update(text).digest("hex"),
    });
    expect(state.sessions.keyed.activityLog[0]).not.toHaveProperty("text");
  });
  it.each(["manual", "kanban-dispatcher"] as const)(
    "recovers exact %s initial text from stored user projection",
    async (source) => {
      const text = "# Original λ 🚀\n\n  preserve  whitespace\n".repeat(50);
      const initial: PiRpcActivityEntry = {
        type: "initial-prompt",
        text,
        source,
        operatorKey: createHash("sha256").update(text).digest("hex"),
        runId: "actual-run",
        ts: 1,
      };
      const log = trimAndCompactActivity([
        initial,
        ...Array.from({ length: 200 }, (_, ts) => ({
          type: "status" as const,
          status: "later",
          ts,
        })),
      ]);
      const compact = log[0];
      if (compact.type !== "compact") throw new Error("expected compact initial");
      const saved: PiRpcHydratableActivityEntry = {
        type: "user-input",
        text,
        ts: 2,
        hydrateRef: ref,
        operatorKey: initial.operatorKey,
      };
      const hydrate = vi.fn(async () => ({ entry: saved }));
      const result = await hydrateCompactActivity(
        { compactId: compact.id, activityLog: log, sessionPath: ref.sessionPath },
        {
          loadHistory: async () => ({ sessionPath: ref.sessionPath, entries: [saved] }),
          restoreReferences: vi.fn(),
          hydrate,
        },
      );
      expect(hydrate).toHaveBeenCalledExactlyOnceWith(ref, "user-input");
      expect(result).toMatchObject({ type: "initial-prompt", text, source, runId: "actual-run" });
      hydrate.mockResolvedValueOnce({
        entry: {
          ...saved,
          text: `${text}replaced`,
          operatorKey: createHash("sha256").update(`${text}replaced`).digest("hex"),
        },
      });
      await expect(
        hydrateCompactActivity(
          { compactId: compact.id, activityLog: log, sessionPath: ref.sessionPath },
          {
            loadHistory: async () => ({ sessionPath: ref.sessionPath, entries: [saved] }),
            restoreReferences: vi.fn(),
            hydrate,
          },
        ),
      ).rejects.toThrow("did not match");
    },
  );
  it("hydrates a legacy compact initial prompt without inventing launch provenance", async () => {
    const legacy = { ...compact, originalType: "initial-prompt", hydrateRef: ref };
    const saved: PiRpcHydratableActivityEntry = {
      type: "user-input",
      ts: 1,
      text: "Original operator text",
      hydrateRef: ref,
    };
    const hydrate = vi.fn(async () => ({ entry: saved }));
    await expect(
      hydrateCompactActivity(
        { compactId: legacy.id, activityLog: [legacy], sessionPath: ref.sessionPath },
        { loadHistory: vi.fn(), restoreReferences: vi.fn(), hydrate },
      ),
    ).resolves.toEqual(saved);
    expect(hydrate).toHaveBeenCalledExactlyOnceWith(ref, "user-input");
  });

  it("recovers durable identity before hydrating through real transcript policy", async () => {
    const history = {
      sessionPath: ref.sessionPath,
      entries: [{ type: "text" as const, delta: "preview", ts: 1, hydrateRef: ref }],
    };
    const restoreReferences = vi.fn();
    const hydrate = vi.fn(async () => ({ entry: full }));
    expect(
      await hydrateCompactActivity(
        { compactId: compact.id, activityLog: [compact], sessionPath: ref.sessionPath },
        {
          loadHistory: async () => history,
          restoreReferences,
          hydrate,
        },
      ),
    ).toEqual(full);
    expect(restoreReferences).toHaveBeenCalledExactlyOnceWith(history);
    expect(hydrate).toHaveBeenCalledExactlyOnceWith(ref, "text");
  });
  it("fails closed without a durable reference and does not hydrate", async () => {
    const hydrate = vi.fn();
    await expect(
      hydrateCompactActivity(
        { compactId: compact.id, activityLog: [compact], sessionPath: null },
        {
          loadHistory: vi.fn(),
          restoreReferences: vi.fn(),
          hydrate,
        },
      ),
    ).rejects.toThrow("No durable AI session reference was available for this compact entry.");
    expect(hydrate).not.toHaveBeenCalled();
  });
  it.each([
    ["foreign-history", "Saved history did not match the requested AI session."],
    ["wrong-tool", "Saved original did not match this activity entry."],
    ["wrong-type", "Saved original did not match this activity entry."],
    ["foreign-result", "Saved original did not match this activity entry."],
    ["ambiguous history", "Saved history contained ambiguous tool identity; original unavailable."],
  ] as const)("fails closed on %s", async (kind, message) => {
    const toolRef = { sessionPath: ref.sessionPath, lineNumber: 8, toolUseId: "tool" };
    const otherPath = "/synthetic/other.jsonl";
    const entry = {
      type: "tool-result" as const,
      toolUseId: "tool",
      toolName: "bash",
      ts: 1,
      content: "original",
      resultMeta: "1 line · 8 chars",
      isError: false,
      hydrateRef: toolRef,
    };
    const target = {
      ...compact,
      originalType: "tool-result",
      toolUseId: "tool",
      toolName: "bash",
      title: "Result: bash",
      detail: entry.content,
      meta: entry.resultMeta,
      resultMeta: entry.resultMeta,
    };
    const loadHistory = vi.fn(async () => ({
      sessionPath: kind === "foreign-history" ? otherPath : toolRef.sessionPath,
      entries:
        kind === "ambiguous history"
          ? [entry, { ...entry, hydrateRef: { ...toolRef, lineNumber: 9 } }]
          : [entry],
    }));
    const hydrate = vi.fn(async () => ({
      sessionPath: kind === "foreign-result" ? otherPath : toolRef.sessionPath,
      entry:
        kind === "wrong-type"
          ? full
          : kind === "wrong-tool"
            ? { ...entry, toolUseId: "other" }
            : entry,
    }));
    const restoreReferences = vi.fn();
    await expect(
      hydrateCompactActivity(
        { compactId: compact.id, activityLog: [target], sessionPath: toolRef.sessionPath },
        { loadHistory, restoreReferences, hydrate },
      ),
    ).rejects.toThrow(message);
    expect(loadHistory).toHaveBeenCalledExactlyOnceWith(toolRef.sessionPath);
    if (kind === "foreign-history" || kind === "ambiguous history") {
      expect(restoreReferences).not.toHaveBeenCalled();
      expect(hydrate).not.toHaveBeenCalled();
    } else {
      expect(hydrate).toHaveBeenCalledExactlyOnceWith(toolRef, "tool-result");
    }
  });

  it("retains the reducer release guard against a late hydrate success without changing another session", async () => {
    const { actions, reducer } = piRpcSlice;
    let state = reducer(undefined, actions.sessionConnecting("s"));
    state = reducer(
      state,
      actions.activityLoaded({ sessionId: "s", entries: [{ ...compact, hydrateRef: ref }] }),
    );
    state = reducer(state, actions.sessionConnected("other"));
    const other = state.sessions.other;
    state = reducer(
      state,
      actions.compactHydrationStarted({ sessionId: "s", compactId: compact.id }),
    );
    const response = deferred<{ entry: PiRpcHydratableActivityEntry }>();
    const pending = hydrateCompactActivity(
      { compactId: compact.id, activityLog: state.sessions.s.activityLog, sessionPath: null },
      {
        loadHistory: vi.fn(),
        restoreReferences: vi.fn(),
        hydrate: () => response.promise,
      },
    );
    state = reducer(
      state,
      actions.compactHydrationReleased({ sessionId: "s", compactId: compact.id }),
    );
    response.resolve({ entry: full });
    state = reducer(
      state,
      actions.compactHydrationSucceeded({
        sessionId: "s",
        compactId: compact.id,
        entry: await pending,
      }),
    );
    expect(state.sessions.s.activityLog[0]).not.toHaveProperty("hydratedEntry", full);
    expect(state.sessions.other).toBe(other);
  });
});
