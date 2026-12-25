import { describe, expect, it, vi } from "vitest";
import {
  createCockpitArtifactReads,
  type ArtifactReadCapabilities,
} from "../features/cockpit/application/artifactReads";
import {
  activateCockpitTask,
  type TaskActivationCapabilities,
} from "../features/cockpit/application/taskActivation";
import { projectTaskArtifacts } from "../features/cockpit/domain/artifactProjection";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { projectAiInspection } from "../features/cockpit/domain/aiInspection";
import type { PiRpcActivityEntry } from "../shared/piActivity";

type CockpitArtifacts = Parameters<ArtifactReadCapabilities["publish"]>[1];
type ActivationOrigin = NonNullable<ReturnType<TaskActivationCapabilities["resolveOrigin"]>>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const artifacts = (path = "/task"): CockpitArtifacts => ({
  checklistPath: `${path}/checklist.md`,
  checklistContent: "old checklist",
  tracePath: `${path}/trace.md`,
  traceContent: "old trace",
  frictionPath: `${path}/friction.md`,
  frictionContent: "old friction",
  planPath: `${path}/plan.md`,
  planContent: "old plan",
  techSpecPath: `${path}/tech-spec.md`,
  techSpecContent: "old spec",
  reviewPath: `${path}/review.md`,
  reviewContent: "old review",
});
function fixture() {
  const sessions: Record<number, NonNullable<ReturnType<ArtifactReadCapabilities["session"]>>> = {
    1: { taskPath: "/task", rpcSessionId: "rpc-1", registered: true, artifacts: artifacts() },
    2: {
      taskPath: "/foreign",
      rpcSessionId: "rpc-2",
      registered: true,
      artifacts: artifacts("/foreign"),
    },
  };
  const readFile = vi.fn<ArtifactReadCapabilities["readFile"]>(async (path) => `read:${path}`);
  const publish = vi.fn<ArtifactReadCapabilities["publish"]>((id, next) => {
    sessions[id].artifacts = next;
  });
  const ports: ArtifactReadCapabilities = {
    session: (id) => sessions[id] ?? null,
    resolveTaskPath: (path) => path,
    readFile,
    publish,
  };
  return { sessions, ports, readFile, publish, reads: createCockpitArtifactReads() };
}

describe("framework-independent Cockpit artifact reads", () => {
  it("loads all artifacts, retains paths on missing files and publishes only the target session", async () => {
    const f = fixture();
    const foreign = f.sessions[2];
    f.readFile.mockRejectedValue(new Error("missing"));
    await f.reads.load(1, f.ports);
    expect(f.sessions[1].artifacts).toEqual({
      ...artifacts(),
      checklistContent: "",
      traceContent: null,
      frictionContent: null,
      planContent: null,
      techSpecContent: null,
      reviewContent: null,
    });
    expect(f.sessions[2]).toBe(foreign);
    expect(f.readFile.mock.calls.map(([path]) => path)).toEqual(
      ["checklist", "trace", "friction", "plan", "tech-spec", "review"].map(
        (name) => `/task/${name}.md`,
      ),
    );
  });
  it("preserves refresh fallbacks except missing tech spec, and reads only matching paths", async () => {
    const f = fixture();
    f.readFile.mockRejectedValue(new Error("unreadable"));
    await f.reads.refresh(1, ["/task/checklist.md", "/task/tech-spec.md"], f.ports);
    expect(f.sessions[1].artifacts).toEqual({ ...artifacts(), techSpecContent: null });
    expect(f.readFile).toHaveBeenCalledTimes(2);
  });
  it.each(["load", "refresh"] as const)(
    "rejects a removed session's late %s",
    async (operation) => {
      const f = fixture();
      const pending = deferred<string>();
      f.readFile.mockReturnValue(pending.promise);
      const read =
        operation === "load"
          ? f.reads.load(1, f.ports)
          : f.reads.refresh(1, ["/task/checklist.md"], f.ports);
      delete f.sessions[1];
      pending.resolve("obsolete");
      await read;
      expect(f.publish).not.toHaveBeenCalled();
      expect(f.sessions[1]).toBeUndefined();
    },
  );
  it.each(["load", "refresh"] as const)(
    "rejects out-of-order %s completion and preserves another session",
    async (operation) => {
      const f = fixture();
      const first = deferred<string>();
      f.readFile.mockReturnValue(first.promise);
      const run = (id: number) =>
        operation === "load"
          ? f.reads.load(id, f.ports)
          : f.reads.refresh(id, [f.sessions[id].artifacts.checklistPath!], f.ports);
      const older = run(1);
      f.readFile.mockResolvedValue("newest");
      await run(1);
      await run(2);
      first.resolve("obsolete");
      await older;
      expect(f.sessions[1].artifacts.checklistContent).toBe("newest");
      expect(f.sessions[2].artifacts.checklistContent).toBe("newest");
      expect(f.publish).toHaveBeenCalledTimes(2);
    },
  );
  it.each(["load", "refresh"] as const)(
    "rejects %s when task/artifact paths switch",
    async (operation) => {
      const f = fixture();
      const pending = deferred<string>();
      f.readFile.mockReturnValue(pending.promise);
      const read =
        operation === "load"
          ? f.reads.load(1, f.ports)
          : f.reads.refresh(1, ["/task/checklist.md"], f.ports);
      f.sessions[1] = { ...f.sessions[1], taskPath: "/new", artifacts: artifacts("/new") };
      pending.resolve("obsolete");
      await read;
      expect(f.publish).not.toHaveBeenCalled();
      expect(f.sessions[1].artifacts.checklistContent).toBe("old checklist");
    },
  );
  it("does no IO for an absent task/session or unrelated touched paths", async () => {
    const f = fixture();
    await f.reads.load(99, f.ports);
    await f.reads.refresh(99, [], f.ports);
    f.ports.resolveTaskPath = () => null;
    await f.reads.load(1, f.ports);
    await f.reads.refresh(1, ["/foreign/checklist.md"], f.ports);
    expect(f.readFile).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
  });
  it.each(["load", "refresh"] as const)(
    "rejects %s after RPC remapping or unregistration",
    async (operation) => {
      for (const change of [{ rpcSessionId: "replacement" }, { registered: false }]) {
        const f = fixture();
        const pending = deferred<string>();
        f.readFile.mockReturnValue(pending.promise);
        const read =
          operation === "load"
            ? f.reads.load(1, f.ports)
            : f.reads.refresh(1, ["/task/checklist.md"], f.ports);
        f.sessions[1] = { ...f.sessions[1], ...change };
        pending.resolve("obsolete");
        await read;
        expect(f.publish).not.toHaveBeenCalled();
      }
    },
  );
  it("a newer load supersedes refresh and late failed refresh retains current cache", async () => {
    const f = fixture();
    const pending = deferred<string>();
    f.readFile.mockReturnValue(pending.promise);
    const older = f.reads.refresh(1, ["/task/checklist.md"], f.ports);
    f.readFile.mockResolvedValue("new load");
    await f.reads.load(1, f.ports);
    pending.resolve("obsolete");
    await older;
    expect(f.sessions[1].artifacts.checklistContent).toBe("new load");
    f.readFile.mockImplementation(async () => {
      f.sessions[1].artifacts.checklistContent = "current cache";
      throw new Error("unreadable");
    });
    await f.reads.refresh(1, ["/task/checklist.md"], f.ports);
    expect(f.sessions[1].artifacts.checklistContent).toBe("current cache");
  });
  it.each(["load", "refresh"] as const)(
    "does not let an older %s overwrite a newer checklist refresh or discard adjacent reads",
    async (operation) => {
      const f = fixture();
      const pending = deferred<string>();
      f.readFile.mockReturnValue(pending.promise);
      const older =
        operation === "load"
          ? f.reads.load(1, f.ports)
          : f.reads.refresh(1, ["/task/checklist.md", "/task/trace.md"], f.ports);
      f.readFile.mockResolvedValue("new checklist");
      await f.reads.refresh(1, ["/task/checklist.md"], f.ports);
      pending.resolve("older read");
      await older;
      expect(f.sessions[1].artifacts.checklistContent).toBe("new checklist");
      expect(f.sessions[1].artifacts.traceContent).toBe("older read");
    },
  );
  it.each(["checklist", "plan"] as const)(
    "preserves disjoint refreshes with %s finishing last",
    async (last) => {
      const f = fixture();
      const first = last === "checklist" ? "plan" : "checklist";
      const pending = deferred<string>();
      f.readFile.mockReturnValue(pending.promise);
      const older = f.reads.refresh(1, [`/task/${last}.md`], f.ports);
      f.readFile.mockResolvedValue(`new ${first}`);
      await f.reads.refresh(1, [`/task/${first}.md`], f.ports);
      pending.resolve(`new ${last}`);
      await older;
      expect(f.sessions[1].artifacts.checklistContent).toBe("new checklist");
      expect(f.sessions[1].artifacts.planContent).toBe("new plan");
    },
  );
  it("deduplicates touched paths and preserves empty readable content", async () => {
    const f = fixture();
    f.readFile.mockResolvedValue("");
    await f.reads.refresh(
      1,
      ["/task/checklist.md", "/task/checklist.md", "/task/tech-spec.md"],
      f.ports,
    );
    expect(f.readFile).toHaveBeenCalledTimes(2);
    expect(f.sessions[1].artifacts.checklistContent).toBe("");
    expect(f.sessions[1].artifacts.techSpecContent).toBe("");
  });
  it("does not discard a pending matching read for an unrelated notification", async () => {
    const f = fixture();
    const pending = deferred<string>();
    f.readFile.mockReturnValue(pending.promise);
    const older = f.reads.refresh(1, ["/task/checklist.md"], f.ports);
    await f.reads.refresh(1, ["/unrelated"], f.ports);
    pending.resolve("fresh matching read");
    await older;
    expect(f.sessions[1].artifacts.checklistContent).toBe("fresh matching read");
  });
});

function activationFixture() {
  const origin: ActivationOrigin = {
    sessionId: 1,
    rpcSessionId: "rpc-1",
    explicitTaskPath: null,
    guidedCreate: false,
    receiptCapable: false,
  };
  const facts: string[] = [];
  const ports: TaskActivationCapabilities = {
    resolveOrigin: () => origin,
    isCurrentOrigin: () => true,
    clear: () => {
      facts.push("clear");
    },
    refreshTouchedFiles: vi.fn(async () => {}),
    refreshTask: vi.fn(async (path) => ({ taskPath: path, shellContext: { taskPath: path } })),
    remember: (_id, path) => {
      facts.push(path);
    },
    updateShellContext: vi.fn(async () => {}),
    loadArtifacts: vi.fn(async () => {
      facts.push("artifacts");
    }),
  };
  return { origin, facts, ports };
}

describe("task activation workflow", () => {
  it("assigns facts and loads artifacts without a navigation capability", async () => {
    const f = activationFixture();
    await activateCockpitTask({ taskPath: "/task", sessionId: 1 }, f.ports);
    expect(f.facts).toEqual(["clear", "/task", "artifacts"]);
    expect(f.ports.updateShellContext).toHaveBeenCalledWith("rpc-1", { taskPath: "/task" });
  });
  it("rejects conflicting watcher context but accepts explicit originating-session switch", async () => {
    const f = activationFixture();
    f.origin.explicitTaskPath = "/other";
    await activateCockpitTask({ taskPath: "/task" }, f.ports);
    expect(f.facts).toEqual([]);
    await activateCockpitTask({ taskPath: "/task", sessionId: 1 }, f.ports);
    expect(f.facts).toContain("/task");
  });
  it.each([false, true])(
    "preserves guided watcher compatibility with receipt capability %s",
    async (capable) => {
      const f = activationFixture();
      f.origin.guidedCreate = true;
      f.origin.receiptCapable = capable;
      await activateCockpitTask({ taskPath: "/task" }, f.ports);
      expect(f.facts).toEqual(capable ? [] : ["clear"]);
      expect(f.ports.refreshTask).not.toHaveBeenCalled();
    },
  );
  it("suppresses all assignment follow-ups if the origin changes during refresh", async () => {
    const f = activationFixture();
    const pending = deferred<null>();
    f.ports.refreshTouchedFiles = () => pending.promise.then(() => {});
    const work = activateCockpitTask(
      { taskPath: "/task", sessionId: 1, filePaths: ["/file"] },
      f.ports,
    );
    f.ports.isCurrentOrigin = () => false;
    pending.resolve(null);
    await work;
    expect(f.facts).toEqual([]);
    expect(f.ports.updateShellContext).not.toHaveBeenCalled();
    expect(f.ports.loadArtifacts).not.toHaveBeenCalled();
  });
  it("retains touched-file failure propagation and best-effort shell/artifact effects", async () => {
    const f = activationFixture();
    f.ports.refreshTouchedFiles = async () => {
      throw new Error("read failed");
    };
    await expect(
      activateCockpitTask({ taskPath: "/task", filePaths: ["/file"] }, f.ports),
    ).rejects.toThrow("read failed");
    expect(f.facts).toEqual([]);
    f.ports.updateShellContext = async () => {
      throw new Error("RPC unavailable");
    };
    f.ports.loadArtifacts = async () => {
      throw new Error("read failed");
    };
    await activateCockpitTask({ taskPath: "/task" }, f.ports);
    expect(f.facts).toEqual(["clear", "/task"]);
  });
});

describe("pure artifact and AI inspection projections", () => {
  it("projects read-only artifacts and absent tech spec without a root store or filesystem", () => {
    const absent = { path: null, content: null };
    const view = projectTaskArtifacts({
      checklist: { path: "/task/checklist.md", content: "unstructured" },
      trace: absent,
      friction: absent,
      plan: absent,
      techSpec: { path: "/task/tech-spec.md", content: null },
      review: { path: null, content: null },
    });
    expect(view.checklistTab).toMatchObject({
      isReadOnly: true,
      isDirty: false,
      content: "unstructured",
      kind: "task-artifact",
    });
    expect(view.hasReadableTechSpec).toBe(false);
    expect(view.techSpecTab).toBeNull();
    expect(view.traceTab).toBeNull();
  });
  it("keeps selected/missing/foreign/filtered inspection identity distinct from Latest", () => {
    const activityLog: PiRpcActivityEntry[] = [
      { type: "text", traceId: "first", delta: "message", ts: 1 },
      { type: "thinking", traceId: "new", delta: "thinking", ts: 2 },
    ];
    const input = {
      browser: deriveAiActivityBrowser(activityLog),
      activityLog,
      sessionId: "rpc",
      sessionPath: "/session",
      selection: { sessionId: "rpc", sessionPath: "/session", itemId: "assistant:first" },
      enabledCategories: { assistant: true, thinking: true, operator: false },
      enabledToolGroups: { read: true, write: true, other: true },
      isRunning: true,
    };
    expect(projectAiInspection(input).selectedAiMessage?.id).toBe("assistant:first");
    expect(projectAiInspection({ ...input, sessionId: "foreign" }).selectedAiMessage).toBeNull();
    expect(projectAiInspection({ ...input, sessionPath: "/changed" }).selectedAiMessage).toBeNull();
    expect(
      projectAiInspection({
        ...input,
        enabledCategories: { ...input.enabledCategories, assistant: false },
      }).selectedAiMessage,
    ).toBeNull();
    expect(projectAiInspection({ ...input, selection: null })).toMatchObject({
      isAiPinnedToLatest: true,
      selectedAiMessageIsStreaming: true,
      selectedAiMessagePosition: 1,
    });
  });
});
