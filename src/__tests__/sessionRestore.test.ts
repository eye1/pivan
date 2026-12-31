import { describe, expect, it, vi } from "vitest";
import {
  REMEMBERED_SESSIONS_VERSION,
  isColdStart,
  parseRememberedSessions,
  planSessionRestore,
  reconcileRememberedSessions,
  sessionRestoreRole,
  type RememberedSession,
  type SessionRestoreTabFact,
} from "../features/session-launch/domain/sessionRestore";
import { createRememberedSessionsTracker } from "../features/session-launch/application/rememberedSessionsTracker";
import {
  runSessionRestore,
  type SessionRestoreCapabilities,
} from "../features/session-launch/application/sessionRestore";
import { deriveResumeContinueDecision } from "../shared/piResumeContinue";
import type { PiRpcActivityEntry } from "../shared/piActivity";

const fact = (overrides: Partial<SessionRestoreTabFact> = {}): SessionRestoreTabFact => ({
  sessionId: "s1",
  label: "Pi 1",
  path: "/h/one.jsonl",
  role: "other",
  status: "idle",
  ended: false,
  taskPath: null,
  runId: null,
  ...overrides,
});
const entry = (overrides: Partial<RememberedSession> = {}): RememberedSession => ({
  sessionId: "s1",
  path: "/h/one.jsonl",
  kind: "ordinary",
  label: "Pi 1",
  status: "idle",
  ...overrides,
});
const reconcile = (
  facts: SessionRestoreTabFact[],
  stored: RememberedSession[] = [],
  observed: string[] = [],
) => reconcileRememberedSessions({ facts, stored, observed: new Set(observed) });

describe("remembered session derivation", () => {
  it.each(["ended tab first", "live tab first"])(
    "remembers the live tab of a conversation, %s",
    (order) => {
      const ended = fact({ sessionId: "old", status: "error", ended: true });
      const live = fact({ sessionId: "new", status: "running" });
      const facts = order === "ended tab first" ? [ended, live] : [live, ended];
      expect(reconcile(facts).entries).toMatchObject([{ sessionId: "new", status: "running" }]);
    },
  );

  it("remembers an ended tab as before when it is the only one", () => {
    const ended = fact({ status: "error", ended: true });
    expect(reconcile([ended]).entries).toMatchObject([{ sessionId: ended.sessionId }]);
    expect(reconcile([ended]).entries[0].status).toBe("idle");
  });

  it("derives kind and status", () => {
    const { entries } = reconcile([
      fact({ status: "running" }),
      fact({ sessionId: "e", path: "/h/e.jsonl", role: "epic" }),
      fact({ sessionId: "c", path: "/h/c.jsonl", role: "creator" }),
      fact({
        sessionId: "t",
        path: "/h/t.jsonl",
        role: "task",
        taskPath: "/w/T1",
        runId: "run-1",
        status: "running",
      }),
      fact({ sessionId: "d", path: "/h/d.jsonl", role: "duty" }),
    ]);
    expect(entries.map((e) => [e.kind, e.status])).toEqual([
      ["ordinary", "running"],
      ["epic", "idle"],
      ["creator", "idle"],
      ["task", "running"],
      ["epic", "idle"],
    ]);
    expect(entries[3]).toMatchObject({ taskPath: "/w/T1", runId: "run-1" });
  });

  it("keeps a task without a run id as an ordinary entry", () => {
    const { entries } = reconcile([fact({ taskPath: "/w/T1", role: "task" })]);
    expect(entries[0].kind).toBe("ordinary");
    expect(entries[0]).not.toHaveProperty("taskPath");
  });

  it("keeps restored task identity only with the same history", () => {
    const stored = [entry({ kind: "task", taskPath: "/w/T1", runId: "r1" })];
    const restored = fact({ sessionId: "new", status: "running" });
    const reopened = reconcile([restored], stored);
    expect(reopened.entries).toEqual([{ ...stored[0], sessionId: "new", status: "running" }]);
    expect(
      reconcile([{ ...restored, path: "/h/switched.jsonl" }], reopened.entries, [
        ...reopened.observed,
      ]).entries,
    ).toEqual([entry({ sessionId: "new", path: "/h/switched.jsonl", status: "running" })]);
  });

  it("does not remember a tab that has no history file yet", () => {
    expect(reconcile([fact({ path: null })]).entries).toEqual([]);
  });

  it("keeps the last known status while a tab is connecting or disconnected", () => {
    const stored = [entry({ status: "running" })];
    expect(reconcile([fact({ status: "connecting" })], stored).entries[0].status).toBe("running");
    expect(reconcile([fact({ status: "disconnected" })], stored).entries[0].status).toBe("running");
    expect(reconcile([fact({ status: "idle" })], stored).entries[0].status).toBe("idle");
    expect(reconcile([fact({ status: "error" })], stored).entries[0].status).toBe("idle");
  });

  it("removes an entry once its path was observed and the tab is gone", () => {
    const stored = [entry()];
    expect(reconcile([], stored, ["/h/one.jsonl"]).entries).toEqual([]);
    const afterOpen = reconcile([fact()], stored);
    expect(afterOpen.observed.has("/h/one.jsonl")).toBe(true);
    expect(reconcile([], afterOpen.entries, [...afterOpen.observed]).entries).toEqual([]);
  });

  it("keeps stored entries that were never observed this run", () => {
    const stored = [entry(), entry({ sessionId: "s2", path: "/h/two.jsonl" })];
    const result = reconcile([fact({ status: "running" })], stored);
    expect(result.entries.map((e) => [e.path, e.status])).toEqual([
      ["/h/one.jsonl", "running"],
      ["/h/two.jsonl", "idle"],
    ]);
  });

  it("collapses duplicate paths and bounds the record", () => {
    expect(reconcile([fact(), fact({ sessionId: "other" })]).entries).toHaveLength(1);
    const many = Array.from({ length: 80 }, (_, i) =>
      fact({ sessionId: `s${i}`, path: `/h/${i}.jsonl` }),
    );
    expect(reconcile(many).entries).toHaveLength(64);
  });

  it("classifies roles from launch identity, saved type and session id", () => {
    const base = { sessionId: "s" };
    expect(sessionRestoreRole({ ...base, launchIdentity: { role: "task" } })).toBe("task");
    expect(
      sessionRestoreRole({
        ...base,
        savedGrouping: { workspaceRoot: "/w", path: "/p", epicId: null, displayType: "creator" },
      }),
    ).toBe("creator");
    expect(sessionRestoreRole({ sessionId: "guided-create-task-1" })).toBe("creator");
    expect(sessionRestoreRole(base)).toBe("other");
  });
});

describe("remembered session record parsing", () => {
  const record = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
      version: REMEMBERED_SESSIONS_VERSION,
      workspaceRoot: "/w",
      backendId: "native-1",
      entries: [entry()],
      ...overrides,
    });

  it("reads a valid record", () => {
    const read = parseRememberedSessions(record(), "/w");
    expect(read).toMatchObject({ state: "ready", dropped: 0 });
    expect(read.state === "ready" && read.record.entries).toEqual([entry()]);
  });

  it("treats absence and another workspace as empty", () => {
    expect(parseRememberedSessions(null, "/w")).toEqual({ state: "empty" });
    expect(parseRememberedSessions(record({ workspaceRoot: "/other" }), "/w")).toEqual({
      state: "empty",
    });
  });

  it("fails closed on unknown versions and unreadable records", () => {
    expect(parseRememberedSessions(record({ version: 2 }), "/w").state).toBe("unsupported");
    expect(parseRememberedSessions("{nope", "/w").state).toBe("unsupported");
    expect(parseRememberedSessions("42", "/w").state).toBe("unsupported");
  });

  it("drops malformed entries without losing the others", () => {
    const read = parseRememberedSessions(
      record({
        entries: [
          entry(),
          { path: 3 },
          null,
          entry({ kind: "task" }),
          { ...entry({ path: "/h/x.jsonl" }), status: "paused" },
        ],
      }),
      "/w",
    );
    expect(read.state === "ready" && read.dropped).toBe(4);
    expect(read.state === "ready" && read.record.entries).toEqual([entry()]);
  });

  it("detects a cold start by native process identity", () => {
    const read = parseRememberedSessions(record(), "/w");
    if (read.state !== "ready") throw new Error("expected ready");
    expect(isColdStart(read.record, "native-1")).toBe(false);
    expect(isColdStart(read.record, "native-2")).toBe(true);
  });
});

describe("restore plan", () => {
  const entries = [
    entry({ status: "running" }),
    entry({ sessionId: "e", path: "/h/e.jsonl", kind: "epic" }),
    entry({
      sessionId: "t",
      path: "/h/t.jsonl",
      kind: "task",
      status: "running",
      taskPath: "/w/T1",
      runId: "r1",
    }),
    entry({ sessionId: "t2", path: "/h/t2.jsonl", kind: "task", taskPath: "/w/T2", runId: "r2" }),
  ];

  it("routes kinds and continues only running entries", () => {
    const plan = planSessionRestore({ enabled: true, entries, openPaths: new Set() });
    expect(plan.map((s) => [s.action, s.action !== "skip" && s.sendContinue])).toEqual([
      ["resume", true],
      ["resume", false],
      ["resume-task", true],
      ["resume-task", false],
    ]);
  });

  it("restores nothing when the setting is off", () => {
    expect(planSessionRestore({ enabled: false, entries, openPaths: new Set() })).toEqual([]);
  });

  it("skips already-open and duplicate histories", () => {
    const plan = planSessionRestore({
      enabled: true,
      entries: [entry(), entry({ sessionId: "dup" }), entry({ path: "/h/e.jsonl" })],
      openPaths: new Set(["/h/e.jsonl"]),
    });
    expect(plan.map((s) => (s.action === "skip" ? s.reason : s.action))).toEqual([
      "resume",
      "duplicate",
      "already-open",
    ]);
  });
});

describe("remembered session tracker", () => {
  function setup(stored: RememberedSession[] = []) {
    const saved: unknown[] = [];
    let run: (() => void) | null = null;
    const cancel = vi.fn(() => {
      run = null;
    });
    const schedule = vi.fn((fn: () => void) => {
      run = fn;
      return cancel;
    });
    const tracker = createRememberedSessionsTracker(
      { workspaceRoot: "/w", backendId: "n1", stored },
      { save: (record) => saved.push(record), schedule },
    );
    return { tracker, saved, schedule, fire: () => run?.() };
  }

  it("coalesces updates into one save per window", () => {
    const { tracker, saved, schedule, fire } = setup();
    tracker.update([fact()]);
    tracker.update([fact({ status: "running" })]);
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(schedule).toHaveBeenCalledWith(expect.any(Function), 250);
    fire();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      version: 1,
      workspaceRoot: "/w",
      backendId: "n1",
      entries: [{ path: "/h/one.jsonl", status: "running" }],
    });
  });

  it("saves nothing when the derived set is unchanged", () => {
    const { tracker, saved, fire } = setup([entry()]);
    tracker.update([fact()]);
    fire();
    expect(saved).toEqual([]);
  });

  it("removes a closed tab on the next save and flushes immediately on demand", () => {
    const { tracker, saved, fire } = setup([entry()]);
    tracker.update([fact()]);
    fire();
    tracker.update([]);
    tracker.flush();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ entries: [] });
  });

  it("stops saving after dispose", () => {
    const { tracker, saved, fire } = setup();
    tracker.update([fact()]);
    tracker.dispose();
    fire();
    expect(saved).toEqual([]);
  });

  it("keeps a skipped entry removable through markObserved", () => {
    const { tracker, saved } = setup([entry()]);
    tracker.markObserved(["/h/one.jsonl"]);
    tracker.update([]);
    tracker.flush();
    expect(saved[0]).toMatchObject({ entries: [] });
  });
});

describe("restore runner", () => {
  const steps = (...stepEntries: RememberedSession[]) =>
    planSessionRestore({ enabled: true, entries: stepEntries, openPaths: new Set() });
  const caps = (
    overrides: Partial<SessionRestoreCapabilities> = {},
  ): SessionRestoreCapabilities => ({
    isCurrent: () => true,
    fileAvailable: async () => true,
    isOpen: () => false,
    openSession: async () => null,
    openTask: async () => ({ action: "resumed" }),
    ...overrides,
  });

  it("restores entries and reports whether a continue was requested", async () => {
    const outcomes = await runSessionRestore(
      steps(entry({ status: "running" }), entry({ path: "/h/b.jsonl" })),
      caps(),
    );
    expect(outcomes.map((o) => o.status === "restored" && o.continueRequested)).toEqual([
      true,
      false,
    ]);
  });

  it("isolates failures: a missing file, a refusal and a throw do not stop the rest", async () => {
    const openSession = vi.fn(async (e: RememberedSession) => {
      if (e.path === "/h/throw.jsonl") throw new Error("boom");
      return e.path === "/h/refuse.jsonl" ? "owned elsewhere" : null;
    });
    const outcomes = await runSessionRestore(
      steps(
        entry({ path: "/h/missing.jsonl" }),
        entry({ path: "/h/refuse.jsonl" }),
        entry({ path: "/h/throw.jsonl" }),
        entry({ path: "/h/ok.jsonl" }),
      ),
      caps({ fileAvailable: async (p) => p !== "/h/missing.jsonl", openSession }),
    );
    expect(outcomes.map((o) => (o.status === "skipped" ? o.reason : "restored"))).toEqual([
      "session file not found",
      "owned elsewhere",
      "boom",
      "restored",
    ]);
  });

  it("routes task entries through the task opener and surfaces its refusal", async () => {
    const openTask = vi.fn<SessionRestoreCapabilities["openTask"]>(async () => ({
      action: "skip",
      reason: "Task is finalized, cancelled, already live",
    }));
    const openSession = vi.fn(async () => null);
    const outcomes = await runSessionRestore(
      steps(entry({ kind: "task", taskPath: "/w/T1", runId: "r", status: "running" })),
      caps({ openTask, openSession }),
    );
    expect(openTask).toHaveBeenCalledWith(expect.objectContaining({ taskPath: "/w/T1" }), true);
    expect(openSession).not.toHaveBeenCalled();
    expect(outcomes[0]).toMatchObject({ status: "skipped" });
  });

  it("skips a history that became open during restore", async () => {
    const openSession = vi.fn(async () => null);
    const outcomes = await runSessionRestore(
      steps(entry()),
      caps({ isOpen: () => true, openSession }),
    );
    expect(openSession).not.toHaveBeenCalled();
    expect(outcomes[0]).toMatchObject({ status: "skipped", reason: "already open" });
  });

  it("stops launching once the workspace is no longer current", async () => {
    let current = true;
    const openSession = vi.fn(async () => {
      current = false;
      return null;
    });
    const outcomes = await runSessionRestore(
      steps(entry(), entry({ path: "/h/b.jsonl" }), entry({ path: "/h/c.jsonl" })),
      caps({ isCurrent: () => current, openSession }),
      1,
    );
    expect(openSession).toHaveBeenCalledTimes(1);
    expect(outcomes).toHaveLength(1);
  });

  it("bounds concurrency", async () => {
    let active = 0;
    let peak = 0;
    const openSession = async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return null;
    };
    await runSessionRestore(
      steps(...Array.from({ length: 9 }, (_, i) => entry({ path: `/h/${i}.jsonl` }))),
      caps({ openSession }),
      3,
    );
    expect(peak).toBe(3);
  });
});

describe("shared continue decision", () => {
  const text = (delta: string): PiRpcActivityEntry => ({ type: "text", delta, ts: 1 });
  it("continues when nothing meaningful was recorded", () => {
    expect(deriveResumeContinueDecision([]).shouldSend).toBe(true);
    expect(
      deriveResumeContinueDecision([{ type: "status", status: "connected", ts: 1 }]).shouldSend,
    ).toBe(true);
  });
  it("suppresses when the latest activity awaits operator input", () => {
    expect(deriveResumeContinueDecision([text("Please choose")]).shouldSend).toBe(false);
    expect(
      deriveResumeContinueDecision([
        { type: "user-input", text: "go", ts: 1 },
        text("Done?"),
        text("  "),
      ]).shouldSend,
    ).toBe(false);
  });
  it("continues when the latest activity is a user input", () => {
    expect(
      deriveResumeContinueDecision([text("a"), { type: "user-input", text: "go", ts: 2 }])
        .shouldSend,
    ).toBe(true);
  });
});
