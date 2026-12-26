import { describe, expect, it, vi } from "vitest";
import { createKanbanRunWorkflows } from "../features/kanban/application/runWorkflows";
import type { KanbanRunCapabilities } from "../features/kanban/application/runCapabilities";
import { kanbanRunCodecs } from "../features/kanban/adapters/runCodecs";
import {
  applyDefaultPiModelPreference,
  formatPiModelLabel,
} from "../features/session-launch/adapters/defaultModel";
import {
  applyDefaultPiThinkingLevelPreference,
  applyPiThinkingLevelForActiveModel,
} from "../features/session-launch/adapters/defaultThinking";
import { makeKanbanMetadata, makeTaskSummary } from "./factories";
import { formatError } from "../lib/format";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { PiRpcPreSpawnRejection } from "../shared/piRpcStartup";
import { readBundledPromptTemplate } from "../services/promptTemplates";

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id: string) => ({
    id,
    path: `/fixture/${id}`,
    relativePath: id,
    content: (
      {
        "kanban-dispatcher":
          "{{taskId}} {{taskSlug}} {{taskPath}} {{taskStatePath}} {{runId}} {{lane}} {{policySummary}} {{hitlGateSummary}} {{transitionCommand}} {{smokeAssetCommand}}",
        "task-reviewer": "{{taskId}} {{taskSlug}} {{taskPath}} {{requestBlock}}",
        "task-friction": "{{taskId}} {{taskSlug}} {{taskPath}}",
      } as Record<string, string>
    )[id],
  })),
}));

function fixture(failure?: string) {
  const task = makeTaskSummary({
    id: "T0995",
    slug: "fixture",
    path: "/ws/epics/E0005-fixture/T0995-fixture",
    kanban: makeKanbanMetadata({
      scheduler: null,
      currentLane: "Intake",
      successor: "epics/E0005-fixture/T0996-fixture",
    }),
  });
  const files = new Map([
    [`${task.path}/kanban.json`, JSON.stringify(task.kanban)],
    [`${task.path}/trace.md`, "# Trace\n"],
    [`${task.path}/checklist.md`, "# Task\n\n## Status: 🟡 Not started\n\n- [ ] Keep this work\n"],
  ]);
  const events: string[] = [];
  const counts = new Map<string, number>();
  const step = (name: string) => {
    events.push(name);
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    if (failure === `${name}:${count}`) throw new Error(`failure at ${failure}`);
  };
  const ports: KanbanRunCapabilities = {
    files: {
      read: async (path) => {
        step(`read:${path.split("/").pop()}`);
        if (!files.has(path)) throw new Error("missing");
        return files.get(path)!;
      },
      write: async (path, content, expected) => {
        step(`write:${path.split("/").pop()}`);
        if (expected !== undefined && files.get(path) !== expected)
          throw new Error("concurrent edit");
        files.set(path, content);
      },
      create: async (parent, name, content) => {
        step(`create:${name}`);
        if (files.has(`${parent}/${name}`)) throw new Error("file already exists");
        files.set(`${parent}/${name}`, content);
      },
      scan: async () => {
        step("scan");
        return { epics: [{ tasks: [task] }] };
      },
    },
    admission: {
      claim: async (_path, token) => {
        step(token ? "release" : "claim");
        return "claim-token";
      },
      ready: async (_session, _event, operation) => {
        step(`ready:${operation}`);
        return { status: "claimed" };
      },
      successor: async (_id, operation) => {
        step(`successor:${operation}`);
        return { status: "claimed", taskPath: task.path };
      },
      start: async () => {
        step("start:verify");
        return { status: "claimed", taskPath: task.path };
      },
    },
    sessions: {
      buildPath: async () => {
        step("buildPath");
        return "/fixture/session.jsonl";
      },
      resolvePath: async () => {
        step("resolvePath");
        return "/fixture/session.jsonl";
      },
      loadActivity: async () => {
        step("history");
        return { entries: [] };
      },
      input: async () => {
        step("input");
      },
      startInput: async () => {
        step("input");
      },
      setSessionName: async () => {
        step("setName");
      },
      setModel: async () => {
        step("setModel");
      },
      setExplicitModel: async () => {
        step("setExplicitModel");
      },
      setExplicitThinking: async () => {
        step("setExplicitThinking");
      },
      readCurrentModel: async () => {
        step("readModel");
        return { provider: "fixture", id: "model" };
      },
      readSessionName: async () => {
        step("readName");
        return "Retained name";
      },
      start: async () => {
        step("launch");
        return 12;
      },
    },
    preferences: {
      restoreResume: async () => {
        step("restoreResume");
      },
      defaultModel: () => null,
      defaultThinking: () => null,
      modelLabel: formatPiModelLabel,
      applyModel: applyDefaultPiModelPreference,
      applyThinking: applyPiThinkingLevelForActiveModel,
      applyDefaultThinking: applyDefaultPiThinkingLevelPreference,
    },
    codecs: kanbanRunCodecs,
    facts: {
      refreshWorkspace: async () => {
        step("refresh");
      },
      refreshArtifacts: async () => {
        step("refreshArtifacts");
      },
      connecting: () => {
        step("connecting");
      },
      registerSession: () => {
        step("registered");
        return true;
      },
      registerSideSession: ({ displayType }) => {
        step(`registered:${displayType}`);
      },
      activateTask: async () => {
        step("activate");
      },
      initialPrompt: () => {
        step("initialPrompt");
      },
      running: () => {
        step("running");
      },
      history: () => {
        step("historyLoaded");
      },
      userInput: () => {
        step("userInput");
      },
      error: () => {
        events.push("error");
      },
    },
    runtimeVersion: vi.fn(async () => "2.7.0"),
    clock: {
      timestamp: () => "2026-09-22 19:00",
      runId: () => "workflow-fixture",
      uniqueSuffix: () => "unique",
      implementationStartedAt: () => "2026-09-22T17:00:00Z",
    },
    formatError,
  };
  return {
    task,
    ports,
    files,
    events,
    workflow: createKanbanRunWorkflows(ports),
    metadata: () => JSON.parse(files.get(`${task.path}/kanban.json`)!),
  };
}
describe("Kanban Start/Resume application contracts", () => {
  it.each([undefined, "setExplicitModel:1"])(
    "sends a review request only after the chosen model is confirmed (failure: %s)",
    async (failure) => {
      const f = fixture(failure);
      f.ports.admission.start = async () => ({
        status: "claimed",
        taskPath: f.task.path,
        selection: { model: { provider: "fixture", id: "model" } },
      });
      const start = vi.spyOn(f.ports.sessions, "start");
      let prompt = "";
      f.ports.sessions.startInput = async (_id, input) => {
        f.events.push("input");
        prompt = input;
      };
      const before = new Map(f.files);
      const review = createKanbanRunWorkflows(f.ports).sideSession({
        action: "review",
        task: f.task,
        claim: { sessionId: "origin", requestId: "id" },
        request: "Make ``` faster",
      });
      if (failure) {
        await expect(review).rejects.toThrow("no task input was sent");
        expect(f.events).not.toContain("input");
      } else {
        await review;
        expect(f.events.indexOf("setExplicitModel")).toBeLessThan(f.events.indexOf("input"));
        expect(prompt).toContain("````text\nMake ``` faster\n````");
      }
      expect(f.events).toContain("registered:reviewer");
      expect(start.mock.calls[0][2]).toMatchObject({ displayType: "reviewer" });
      expect(start.mock.calls[0][2]).not.toHaveProperty("taskGuidanceRole");
      expect(f.files).toEqual(before);
      expect(f.events).not.toContain("claim");
    },
  );

  it("launches friction with its own identity without writing worker state", async () => {
    const f = fixture();
    f.ports.admission.start = async () => ({ status: "claimed", taskPath: f.task.path });
    const path = vi.spyOn(f.ports.sessions, "buildPath");
    const open = vi.spyOn(f.ports.sessions, "start");
    const prompt = vi.spyOn(f.ports.sessions, "startInput");
    const before = new Map(f.files);
    await createKanbanRunWorkflows(f.ports).sideSession({
      action: "friction",
      task: f.task,
      claim: { sessionId: "origin", requestId: "id" },
    });
    expect(path).toHaveBeenCalledWith(f.task.path, expect.stringMatching(/^friction-/), 1);
    expect(open.mock.calls[0][2]).toMatchObject({ displayType: "friction" });
    expect(prompt).toHaveBeenCalledWith(
      expect.stringMatching(/^friction-/),
      expect.stringContaining(f.task.path),
    );
    expect(f.events).toContain("registered:friction");
    expect(f.files).toEqual(before);
  });

  it.each([
    { model: { provider: "fixture", id: "model" }, thinkingLevel: "high" },
    { model: { provider: "fixture", id: "model" } },
    { thinkingLevel: "high" },
  ])("uses only fresh native operator choices before input: %j", async (selection) => {
    const f = fixture();
    f.ports.admission.start = async () => ({ status: "claimed", taskPath: f.task.path, selection });
    await createKanbanRunWorkflows(f.ports).start({
      task: f.task,
      taskStartClaim: { sessionId: "origin", requestId: "id" },
      sessionOverrides: { model: { provider: "foreign", id: "wrong" } },
    });
    if (selection.model)
      expect(f.events.indexOf("setExplicitModel")).toBeLessThan(f.events.indexOf("input"));
    else expect(f.events).not.toContain("setExplicitModel");
    if (selection.thinkingLevel)
      expect(f.events.indexOf("setExplicitThinking")).toBeLessThan(f.events.indexOf("input"));
    else expect(f.events).not.toContain("setExplicitThinking");
    if (selection.model && selection.thinkingLevel)
      expect(f.events.indexOf("setExplicitModel")).toBeLessThan(
        f.events.indexOf("setExplicitThinking"),
      );
    expect(f.events).not.toContain("setModel");
  });

  it.each(["setExplicitModel:1", "setExplicitThinking:1"])(
    "retains post-launch ownership without input when %s fails",
    async (failure) => {
      const f = fixture(failure);
      f.ports.admission.start = async () => ({
        status: "claimed",
        taskPath: f.task.path,
        selection: { model: { provider: "fixture", id: "model" }, thinkingLevel: "high" },
      });
      await expect(
        createKanbanRunWorkflows(f.ports).start({
          task: f.task,
          taskStartClaim: { sessionId: "origin", requestId: "id" },
        }),
      ).rejects.toContain("no task input was sent");
      expect(f.events).not.toContain("input");
      expect(f.events).not.toContain("release");
      expect(f.metadata().scheduler.piSession).toContain("cockpit:12");
      expect(f.files.get(`${f.task.path}/trace.md`)).toContain("no task input was sent");
      expect(f.files.get(`${f.task.path}/checklist.md`)).toContain("🟡 Not started");
    },
  );

  it("captures first confirmed version and preserves it across newer Start and Resume", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    expect(f.metadata().firstImplementationPivanVersion).toBe("2.7.0");
    f.ports.runtimeVersion = async () => "9.0.0";
    await f.workflow.resume({ task: f.task });
    await f.workflow.start({ task: f.task });
    expect(f.metadata().firstImplementationPivanVersion).toBe("2.7.0");
    expect(f.metadata().createdWithPivanVersion).toBeUndefined();
  });

  it.each([true, false])(
    "prospectively captures legacy exact-session Resume (auto input %s)",
    async (autoInput) => {
      const f = fixture();
      await f.workflow.start({ task: f.task });
      const metadata = f.metadata();
      metadata.firstImplementationPivanVersion = null;
      metadata.createdWithPivanVersion = "1.0.0";
      f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(metadata));
      if (!autoInput)
        f.ports.sessions.loadActivity = async () => ({
          entries: [{ type: "text", delta: "Awaiting operator" }] as PiRpcActivityEntry[],
        });
      f.ports.runtimeVersion = async () => "3.0.0";
      await createKanbanRunWorkflows(f.ports).resume({ task: f.task });
      expect(f.metadata().firstImplementationPivanVersion).toBe("3.0.0");
      expect(f.metadata().createdWithPivanVersion).toBe("1.0.0");
      const current = f.metadata();
      const input = "Continue from where you left off.";
      expect(current.handoffResumePrompt).toContain(
        autoInput ? `sends exactly \`${input}\`` : `does not auto-send \`${input}\``,
      );
      expect(current.scheduler.lastOutcome).toContain(
        autoInput ? `and sent \`${input}\`` : `without auto-sending \`${input}\``,
      );
      expect(current.handoffEvidence).toContain(
        autoInput ? `and sent \`${input}\`` : `and suppressed \`${input}\``,
      );
      expect(f.files.get(`${f.task.path}/trace.md`)).toContain(
        autoInput ? `and sent \`${input}\`` : `and suppressed \`${input}\``,
      );
      if (autoInput) expect(current.handoffNextAction).toContain(`\`${input}\``);
    },
  );

  it.each([null, "unknown", "", "  "])("leaves unavailable runtime %s unknown", async (version) => {
    const f = fixture();
    f.ports.runtimeVersion = async () => version;
    await f.workflow.start({ task: f.task });
    expect(f.metadata().firstImplementationPivanVersion).toBeUndefined();
  });

  it("does not stamp rejected Start or failed exact-session Resume", async () => {
    const rejected = fixture("input:1");
    await expect(rejected.workflow.start({ task: rejected.task })).rejects.toBeDefined();
    expect(rejected.metadata().firstImplementationPivanVersion).toBeUndefined();
    expect(rejected.ports.runtimeVersion).not.toHaveBeenCalled();
    const f = fixture();
    await f.workflow.start({ task: f.task });
    const metadata = f.metadata();
    delete metadata.firstImplementationPivanVersion;
    f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(metadata));
    f.ports.sessions.start = async () => {
      throw new Error("resume failed");
    };
    await expect(createKanbanRunWorkflows(f.ports).resume({ task: f.task })).rejects.toBeDefined();
    expect(f.metadata().firstImplementationPivanVersion).toBeUndefined();
  });

  it.each([
    {},
    { guidedReady: { rpcSessionId: "creator", eventId: "event" } },
    { taskStartClaim: { sessionId: "operator", requestId: "request" } },
    { successorRequestId: "request" },
  ])(
    "promotes canonical lifecycle for every shared Start origin with the model idle: %j",
    async (origin) => {
      const f = fixture();
      const path = `${f.task.path}/checklist.md`;
      const original = f.files.get(path)!;
      await f.workflow.start({ task: f.task, ...origin });
      expect(f.files.get(path)).toBe(original.replace("🟡 Not started", "🟡 In progress"));
      expect(f.metadata().firstImplementationPivanVersion).toBe("2.7.0");
      expect(f.events.indexOf("write:checklist.md")).toBeGreaterThan(f.events.indexOf("input"));
      expect(f.events.indexOf("write:checklist.md")).toBeLessThan(
        f.events.lastIndexOf("write:kanban.json"),
      );
    },
  );

  describe.each([
    ["manual Start", {}],
    ["guided Start", { guidedReady: { rpcSessionId: "creator", eventId: "event" } }],
    ["operator-message Start", { taskStartClaim: { sessionId: "operator", requestId: "request" } }],
    ["successor Start", { successorRequestId: "request" }],
  ] as const)("%s without an approval override", (_label, origin) => {
    it.each([null, { qaManualSmoke: false, reviewPr: true }])(
      "uses freshly scanned approvals: %j",
      async (saved) => {
        const f = fixture();
        const stale = {
          ...f.task,
          kanban: {
            ...f.task.kanban!,
            hitlGates: { qaManualSmoke: true, reviewPr: false, deployRelease: true },
          },
        };
        f.task.kanban!.hitlGates = saved;
        f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(f.task.kanban));
        await f.workflow.start({ task: stale, ...origin });
        expect(f.metadata().hitlGates).toEqual({
          qaManualSmoke: false,
          reviewPr: saved?.reviewPr ?? false,
          deployRelease: false,
        });
      },
    );
  });

  it("honors an explicit all-off manual selection over freshly saved approvals", async () => {
    const f = fixture();
    f.task.kanban!.hitlGates = { qaManualSmoke: false, reviewPr: true };
    f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(f.task.kanban));
    const hitlGates = { qaManualSmoke: false, reviewPr: false, deployRelease: false };
    await f.workflow.start({ task: f.task, hitlGates });
    expect(f.metadata().hitlGates).toEqual(hitlGates);
  });

  it.each([
    "read:trace.md:2",
    "write:kanban.json:3",
    "write:trace.md:2",
    "refresh:3",
    "refreshArtifacts:1",
    "release:1",
  ])("confirmed execution stays active despite later bookkeeping failure %s", async (failure) => {
    const f = fixture(failure);
    await expect(f.workflow.start({ task: f.task })).rejects.toContain(failure);
    expect(f.files.get(`${f.task.path}/checklist.md`)).toContain("## Status: 🟡 In progress");
    expect(f.events.filter((e) => e === "launch")).toHaveLength(1);
  });
  it("waits for positive acceptance, not optimistic Running or submission", async () => {
    const f = fixture();
    let confirm!: () => void;
    f.ports.sessions.startInput = async () => {
      f.events.push("submitted");
      await new Promise<void>((resolve) => {
        confirm = resolve;
      });
    };
    const pending = f.workflow.start({ task: f.task });
    await vi.waitFor(() => expect(f.events).toContain("submitted"));
    expect(f.events).toContain("running");
    expect(f.files.get(`${f.task.path}/checklist.md`)).toContain("🟡 Not started");
    confirm();
    await pending;
    expect(f.files.get(`${f.task.path}/checklist.md`)).toContain("🟡 In progress");
  });

  it.each(["rejected", "unconfirmed timeout"])("does not promote %s input", async (reason) => {
    const f = fixture();
    f.ports.sessions.startInput = async () => {
      throw new Error(reason);
    };
    const before = f.files.get(`${f.task.path}/checklist.md`);
    await expect(f.workflow.start({ task: f.task })).rejects.toContain(reason);
    expect(f.files.get(`${f.task.path}/checklist.md`)).toBe(before);
    expect(f.events).not.toContain("write:checklist.md");
    expect(f.events).not.toContain("release");
  });

  it.each(["✅ Done", "❌ Cancelled", "🔵 Proposed", "unsupported"])(
    "preserves newer lifecycle %s",
    async (status) => {
      const f = fixture();
      const path = `${f.task.path}/checklist.md`;
      f.ports.sessions.startInput = async () => {
        f.files.set(path, `# Task\n## Status: ${status}\n`);
      };
      await expect(f.workflow.start({ task: f.task })).rejects.toContain("terminal or unsupported");
      expect(f.files.get(path)).toBe(`# Task\n## Status: ${status}\n`);
      expect(f.events).not.toContain("write:checklist.md");
    },
  );

  it("uses current content, is idempotent for Active, and leaves Resume unchanged", async () => {
    const f = fixture();
    const path = `${f.task.path}/checklist.md`;
    f.ports.sessions.startInput = async () => {
      f.files.set(path, "# Current\r\n## Status: 🟡 In progress\r\noperator edit\r\n");
    };
    await f.workflow.start({ task: f.task });
    expect(f.events).not.toContain("write:checklist.md");
    await f.workflow.resume({ task: { ...f.task, kanban: f.metadata() } });
    expect(f.files.get(path)).toBe("# Current\r\n## Status: 🟡 In progress\r\noperator edit\r\n");
    expect(f.events).not.toContain("write:checklist.md");
  });

  it("preserves unrelated fresh content and CRLF when promoting Blocked", async () => {
    const f = fixture();
    const path = `${f.task.path}/checklist.md`;
    f.ports.sessions.startInput = async () => {
      f.files.set(path, "# Current\r\n## Status: 🔴 Blocked\r\nBlocked by: retained\r\n");
    };
    await f.workflow.start({ task: f.task });
    expect(f.files.get(path)).toBe(
      "# Current\r\n## Status: 🟡 In progress\r\nBlocked by: retained\r\n",
    );
  });

  it.each(["checklist", "ownership"])(
    "refuses stale %s instead of retrying over a competing write",
    async (surface) => {
      const f = fixture();
      const path = `${f.task.path}/checklist.md`;
      const write = f.ports.files.write;
      const read = f.ports.files.read;
      f.ports.files.read = async (requested) => {
        const text = await read(requested);
        if (requested === path) {
          if (surface === "checklist") f.files.set(path, "## Status: ✅ Done\n");
          else {
            const metadata = f.metadata();
            metadata.scheduler.runId = "foreign";
            f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(metadata));
          }
        }
        return text;
      };
      const writes = vi.spyOn(f.ports.files, "write").mockImplementation(write);
      await expect(createKanbanRunWorkflows(f.ports).start({ task: f.task })).rejects.toContain(
        surface === "checklist" ? "concurrent edit" : "linkage changed",
      );
      expect(writes.mock.calls.filter(([requested]) => requested === path)).toHaveLength(
        surface === "checklist" ? 1 : 0,
      );
      expect(f.events).not.toContain("release");
    },
  );

  it("promotes confirmed execution even if Stop arrived after acceptance, retaining the control", async () => {
    const f = fixture();
    f.ports.sessions.startInput = async () => {
      const metadata = f.metadata();
      metadata.scheduler.stopRequested = true;
      f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(metadata));
    };
    await expect(f.workflow.start({ task: f.task })).rejects.toContain("Stop/Pause");
    expect(f.files.get(`${f.task.path}/checklist.md`)).toContain("🟡 In progress");
    expect(f.metadata().scheduler.stopRequested).toBe(true);
  });

  it.each([false, true])(
    "explicit failed-task Start reaches input with operator claim=%s and retains observations",
    async (operatorClaim) => {
      const f = fixture();
      await f.workflow.start({ task: f.task });
      f.task.kanban = f.metadata();
      f.events.length = 0;
      f.task.statusText = "🔴 Blocked";
      f.task.kanban!.scheduler = {
        ...f.task.kanban!.scheduler!,
        runState: "failed",
        runId: "old",
        attempt: 9,
        lastOutcome: "tests failed",
      };
      f.task.kanban!.guardrails = [
        {
          label: "Tests",
          status: "failed",
          checked: false,
          group: null,
          evidence: "red.log",
          reason: "assertion",
          command: "test",
        },
      ];
      f.task.kanban!.hitlGates = { reviewPr: true, qaManualSmoke: true };
      f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(f.task.kanban));
      const prior = structuredClone(f.task.kanban);
      await f.workflow.start({
        task: f.task,
        ...(operatorClaim
          ? { taskStartClaim: { sessionId: "origin", requestId: "explicit" } }
          : {}),
      });
      expect(f.events.filter((e) => e === "launch")).toHaveLength(1);
      expect(f.events.filter((e) => e === "input")).toHaveLength(1);
      expect(f.metadata().guardrails).toEqual(prior!.guardrails);
      expect(f.metadata().hitlGates.reviewPr).toBe(true);
      expect(f.metadata().historicalExecutionEvidence).toContainEqual(
        expect.objectContaining({ field: "scheduler", value: prior!.scheduler }),
      );
      expect(f.task.statusText).toBe("🔴 Blocked");
    },
  );

  it("Resume reads the current exact linkage, preserves changed controls and prior failure", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    const stale = { ...f.task, kanban: f.metadata() };
    const current = f.metadata();
    current.scheduler.runState = "failed";
    current.scheduler.lastOutcome = "original failed worker";
    current.scheduler.piSessionPath = "/fixture/current.jsonl";
    f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(current));
    const resolve = vi
      .spyOn(f.ports.sessions, "resolvePath")
      .mockResolvedValue("/fixture/current.jsonl");
    f.ports.sessions.loadActivity = async () => {
      const changed = f.metadata();
      changed.hitlGates = { reviewPr: true, qaManualSmoke: true, deployRelease: true };
      changed.forbiddenActions = ["No release"];
      f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(changed));
      return { entries: [] };
    };
    await createKanbanRunWorkflows(f.ports).resume({ task: stale });
    expect(resolve).toHaveBeenCalledWith("/fixture/current.jsonl");
    expect(f.metadata().hitlGates).toEqual({
      reviewPr: true,
      qaManualSmoke: true,
      deployRelease: true,
    });
    expect(f.metadata().forbiddenActions).toEqual(["No release"]);
    expect(f.metadata().historicalExecutionEvidence).toContainEqual(
      expect.objectContaining({
        value: expect.objectContaining({
          lastOutcome: "original failed worker",
          runState: "failed",
        }),
      }),
    );
  });

  it.each(["stopRequested", "pauseRequested"] as const)(
    "Resume honors %s arriving during file lookup or history without stale writes/input",
    async (control) => {
      for (const stage of ["resolvePath", "loadActivity"] as const) {
        const f = fixture();
        await f.workflow.start({ task: f.task });
        const stale = { ...f.task, kanban: f.metadata() };
        f.events.length = 0;
        const change = () => {
          const current = f.metadata();
          current.scheduler[control] = true;
          f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(current));
        };
        if (stage === "resolvePath")
          f.ports.sessions.resolvePath = async () => {
            change();
            return "/fixture/session.jsonl";
          };
        else
          f.ports.sessions.loadActivity = async () => {
            change();
            return { entries: [] };
          };
        await expect(createKanbanRunWorkflows(f.ports).resume({ task: stale })).rejects.toContain(
          "Stop/Pause",
        );
        expect(f.events).not.toContain("input");
        if (stage === "resolvePath") expect(f.events).not.toContain("launch");
        expect(f.metadata().scheduler[control]).toBe(true);
      }
    },
  );

  it("records a native Resume refusal without replacing the prior run or dispatching input", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    const kanbanPath = `${f.task.path}/kanban.json`;
    const before = f.files.get(kanbanPath);
    const claim = { sessionId: "origin", requestId: "resume-fixture" };
    const message = "No worker was spawned. The primary checkout is detached.";
    f.ports.sessions.start = vi.fn(async (id) => {
      throw new PiRpcPreSpawnRejection(id, message);
    });
    f.ports.admission.start = vi.fn(async () => ({ status: "skipped" }));
    f.events.length = 0;

    await expect(f.workflow.resume({ task: f.task, taskStartClaim: claim })).rejects.toContain(
      message,
    );
    expect(f.ports.sessions.start).toHaveBeenCalledWith(
      expect.any(String),
      undefined,
      expect.objectContaining({
        taskGuidanceRole: "task-worker",
        taskStartClaim: claim,
      }),
    );
    expect(f.ports.admission.start).toHaveBeenCalledWith(claim, "finish", "skipped");
    expect(f.files.get(kanbanPath)).toBe(before);
    expect(f.files.get(`${f.task.path}/trace.md`)).toContain(
      `Resume rejected before spawn: ${message}`,
    );
    expect(f.events).not.toContain("registered");
    expect(f.events).not.toContain("input");
  });

  it("changed ownership during Resume lookup prevents native launch", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    const stale = { ...f.task, kanban: f.metadata() };
    f.events.length = 0;
    f.ports.sessions.resolvePath = async () => {
      const current = f.metadata();
      current.scheduler.piSession = "other-worker cockpit:99";
      f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(current));
      return "/fixture/session.jsonl";
    };
    await expect(createKanbanRunWorkflows(f.ports).resume({ task: stale })).rejects.toContain(
      "linkage changed",
    );
    expect(f.events).not.toContain("launch");
  });
  it("records definite pre-spawn failure, releases only its acquired claim and allows a fresh manual Start", async () => {
    const f = fixture();
    const tokenRelease = vi.spyOn(f.ports.admission, "claim");
    const skipped = vi.spyOn(f.ports.admission, "start");
    const launch = vi.spyOn(f.ports.sessions, "start").mockImplementationOnce(async (id) => {
      throw new PiRpcPreSpawnRejection(id, "Protected channel capacity");
    });
    const workflow = createKanbanRunWorkflows(f.ports);
    await expect(
      workflow.start({
        task: f.task,
        taskStartClaim: { sessionId: "origin", requestId: "request" },
      }),
    ).rejects.toContain("Protected channel capacity");
    expect(f.metadata().scheduler.runState).toBe("failed");
    expect(f.metadata().scheduler.lastOutcome).toContain("before spawn");
    expect(f.metadata().scheduler.piSession).not.toContain("cockpit:");
    expect(f.files.get(`${f.task.path}/trace.md`)).toContain("rejected before spawn");
    expect(tokenRelease).toHaveBeenLastCalledWith(f.task.path, "claim-token");
    expect(skipped).toHaveBeenCalledWith(
      { sessionId: "origin", requestId: "request" },
      "finish",
      "skipped",
    );
    expect(f.events).not.toContain("input");
    expect(launch).toHaveBeenCalledTimes(1);
    f.task.kanban = f.metadata();
    await workflow.start({ task: f.task });
    expect(launch).toHaveBeenCalledTimes(2);
    expect(f.metadata().scheduler.runState).toBe("running");
  });

  it("a foreign rejection cannot roll back this invocation", async () => {
    const f = fixture();
    vi.spyOn(f.ports.sessions, "start").mockRejectedValue(
      new PiRpcPreSpawnRejection("foreign", "capacity"),
    );
    const workflow = createKanbanRunWorkflows(f.ports);
    await expect(workflow.start({ task: f.task })).rejects.toContain("capacity");
    expect(f.events).not.toContain("release");
    expect(f.metadata().scheduler.runState).toBe("preflight");
  });

  it("pre-spawn proof never overwrites a changed scheduler run", async () => {
    const f = fixture();
    vi.spyOn(f.ports.sessions, "start").mockImplementation(async (id) => {
      const changed = f.metadata();
      changed.scheduler.runId = "other-run";
      changed.scheduler.piSession = "other-rpc";
      f.files.set(`${f.task.path}/kanban.json`, JSON.stringify(changed));
      throw new PiRpcPreSpawnRejection(id, "capacity");
    });
    const workflow = createKanbanRunWorkflows(f.ports);
    await expect(workflow.start({ task: f.task })).rejects.toContain("capacity");
    expect(f.metadata().scheduler.runId).toBe("other-run");
    expect(f.metadata().scheduler.runState).toBe("preflight");
    expect(f.events).toContain("release");
  });
  it.each([null, new Error("model unavailable")])(
    "keeps model absence/failure fallback policy semantic: %s",
    async (outcome) => {
      const f = fixture();
      f.ports.sessions.readCurrentModel = async () => {
        if (outcome instanceof Error) throw outcome;
        return outcome;
      };
      await f.workflow.start({ task: f.task });
      expect(f.metadata().scheduler.executionModel).toContain(
        "Pi default/configured model — unresolved",
      );
      expect(f.metadata().scheduler.executionModel).toContain(
        outcome ? "model unavailable" : "get_state returned no model",
      );
      expect(f.events.filter((e) => e === "input")).toHaveLength(1);
    },
  );
  it("falls back after a semantic model override failure before thinking and initial input", async () => {
    const f = fixture("setModel:1");
    f.ports.preferences.applyThinking = async ({ modelLabel }) => {
      f.events.push("thinking");
      expect(modelLabel).toBe("requested/model");
      return { applied: true, warning: null };
    };
    await createKanbanRunWorkflows(f.ports).start({
      task: f.task,
      sessionOverrides: { model: { provider: "requested", id: "model" }, thinkingLevel: "high" },
    });
    expect(f.metadata().scheduler.executionModel).toBe("fixture/model (Pi current model)");
    expect(f.metadata().scheduler.lastOutcome).toContain("Model override could not be applied");
    expect(f.events.indexOf("readModel")).toBeGreaterThan(f.events.indexOf("setModel"));
    expect(f.events.indexOf("thinking")).toBeGreaterThan(f.events.indexOf("readModel"));
    expect(f.events.indexOf("input")).toBeGreaterThan(f.events.indexOf("thinking"));
  });
  it.each([false, true])(
    "uses verified guided preferences before prompt, including model fallback=%s",
    async (failModel) => {
      const f = fixture(failModel ? "setModel:1" : undefined);
      const captured = { model: { provider: "origin", id: "worker" }, thinkingLevel: "adaptive" };
      f.ports.admission.ready = async (_session, _event, operation) => {
        f.events.push(`ready:${operation}`);
        return { status: "claimed", implementationOverrides: captured };
      };
      const setModel = vi.spyOn(f.ports.sessions, "setModel");
      const applyThinking = vi.fn(async ({ requestedLevel }: { requestedLevel: string }) => {
        f.events.push("capability/thinking");
        expect(requestedLevel).toBe("adaptive");
        return {
          applied: !failModel,
          warning: failModel ? "Unsupported on actual fallback model" : null,
        };
      });
      f.ports.preferences.applyThinking = applyThinking;
      await createKanbanRunWorkflows(f.ports).start({
        task: f.task,
        guidedReady: { rpcSessionId: "creator", eventId: "event" },
        sessionOverrides: { model: { provider: "untrusted", id: "dialog" }, thinkingLevel: "low" },
      });
      expect(setModel).toHaveBeenCalledWith(expect.any(String), captured.model);
      expect(f.events.indexOf("ready:verify")).toBeLessThan(f.events.indexOf("launch"));
      expect(f.events.indexOf("setModel")).toBeLessThan(f.events.indexOf("capability/thinking"));
      expect(f.events.indexOf("capability/thinking")).toBeLessThan(f.events.indexOf("input"));
      expect(f.metadata().scheduler.executionModel).toContain(
        failModel ? "fixture/model" : "origin/worker",
      );
      if (failModel)
        expect(f.metadata().scheduler.lastOutcome).toContain(
          "Unsupported on actual fallback model",
        );
    },
  );
  it("omitted guided preferences cannot inherit caller choices and still samples defaults", async () => {
    const f = fixture();
    const setModel = vi.spyOn(f.ports.sessions, "setModel");
    const defaults = vi.fn(async () => ({ applied: false, warning: null, modelLabel: null }));
    f.ports.preferences.applyModel = defaults;
    await createKanbanRunWorkflows(f.ports).start({
      task: f.task,
      guidedReady: { rpcSessionId: "legacy", eventId: "event" },
      sessionOverrides: { model: { provider: "planning", id: "model" } },
    });
    expect(setModel).not.toHaveBeenCalled();
    expect(defaults).toHaveBeenCalledOnce();
  });
  it("captures saved B/high before startup and waits for restoration before any Resume publication/input", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    f.events.length = 0;
    const savedSettings = { model: { provider: "fixture", id: "B" }, thinkingLevel: "high" };
    f.ports.sessions.loadActivity = async () => {
      f.events.push("savedRead");
      return { entries: [], savedSettings };
    };
    let release!: () => void;
    const restore = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    f.ports.preferences.restoreResume = restore;
    const pending = createKanbanRunWorkflows(f.ports).resume({ task: f.task });
    await vi.waitFor(() => expect(restore).toHaveBeenCalled());
    expect(restore.mock.calls[0]).toEqual([expect.objectContaining({ savedSettings })]);
    expect(f.events.indexOf("savedRead")).toBeLessThan(f.events.indexOf("launch"));
    expect(f.events).not.toContain("register");
    expect(f.events).not.toContain("input");
    release();
    await pending;
    expect(f.events).toContain("input");
  });

  it("names only an unnamed Resume and waits for confirmation before publishing or input", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    f.events.length = 0;
    f.ports.sessions.readSessionName = async () => null;
    let confirm!: () => void;
    const naming = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          confirm = resolve;
        }),
    );
    f.ports.sessions.setSessionName = naming;
    const resumed = f.workflow.resume({ task: { ...f.task, kanban: f.metadata() } });
    await vi.waitFor(() => expect(naming).toHaveBeenCalledWith(expect.any(String), "Pi 12"));
    expect(f.events).not.toContain("registered");
    expect(f.events).not.toContain("input");
    confirm();
    await resumed;
    expect(f.metadata().scheduler.piSessionName).toBe("Pi 12");
    expect(f.events.filter((e) => e === "input")).toHaveLength(1);
  });
  it("rejects failed Resume name confirmation without publishing, input or metadata overwrite", async () => {
    const f = fixture();
    await f.workflow.start({ task: f.task });
    const before = f.files.get(`${f.task.path}/kanban.json`);
    f.events.length = 0;
    f.ports.sessions.readSessionName = async () => {
      throw new Error("name not confirmed");
    };
    await expect(
      f.workflow.resume({ task: { ...f.task, kanban: f.metadata() } }),
    ).rejects.toContain("name not confirmed");
    expect(f.events).not.toContain("registered");
    expect(f.events).not.toContain("input");
    expect(f.files.get(`${f.task.path}/kanban.json`)).toBe(before);
  });
  it.each(["kanban-dispatcher"] as const)(
    "template transport failure %s preserves the launch boundary",
    async (id) => {
      const reader = vi.mocked(readBundledPromptTemplate);
      const original = reader.getMockImplementation()!;
      reader.mockImplementation(async (requested) => {
        if (requested === id) throw new Error(`missing template ${id}`);
        return original(requested);
      });
      try {
        const f = fixture();
        await expect(f.workflow.start({ task: f.task })).rejects.toContain(
          `missing template ${id}`,
        );
        expect(f.events.includes("launch")).toBe(false);
        expect(f.events.includes("release")).toBe(true);
      } finally {
        reader.mockImplementation(original);
      }
    },
  );
  it("creates missing trace through exclusive native-style creation and reaches Start", async () => {
    const f = fixture();
    f.files.delete(`${f.task.path}/trace.md`);
    await f.workflow.start({ task: f.task });
    expect(f.events).toContain("create:trace.md");
    expect(f.events).toContain("launch");
    expect(f.files.get(`${f.task.path}/trace.md`)).toContain("started Pi RPC session");
    expect(f.metadata().scheduler.runState).toBe("running");
  });
  it("does not overwrite a trace added concurrently during missing-file creation", async () => {
    const f = fixture();
    f.files.delete(`${f.task.path}/trace.md`);
    const create = f.ports.files.create;
    f.ports.files.create = async (parent, name, content) => {
      if (name === "trace.md") f.files.set(`${parent}/${name}`, "Concurrent author log\n");
      return create(parent, name, content);
    };
    const workflow = createKanbanRunWorkflows(f.ports);
    await expect(workflow.start({ task: f.task })).rejects.toContain("missing");
    expect(f.files.get(`${f.task.path}/trace.md`)).toBe("Concurrent author log\n");
    expect(f.events).not.toContain("launch");
    expect(f.events).toContain("release");
  });
  it.each([
    "claim:1",
    "scan:1",
    "read:trace.md:1",
    "buildPath:1",
    "write:kanban.json:1",
    "write:trace.md:1",
    "refresh:1",
  ])(
    "prelaunch failure %s does not start a worker and releases only an acquired claim",
    async (failure) => {
      const f = fixture(failure);
      await expect(f.workflow.start({ task: f.task })).rejects.toContain(failure);
      expect(f.events).not.toContain("launch");
      expect(f.events).not.toContain("input");
      expect(f.events.filter((e) => e === "release")).toHaveLength(failure === "claim:1" ? 0 : 1);
      expect(f.metadata().successor).toBe(f.task.kanban?.successor);
    },
  );
  it.each([
    "launch:1",
    "write:kanban.json:2",
    "refresh:2",
    "setName:1",
    "activate:1",
    "input:1",
    "read:trace.md:2",
    "write:kanban.json:3",
    "write:trace.md:2",
    "read:kanban.json:3",
    "refresh:3",
  ])("uncertain startup at %s retains the claim without retry", async (failure) => {
    const f = fixture(failure);
    await expect(f.workflow.start({ task: f.task })).rejects.toContain(failure);
    expect(f.events.filter((e) => e === "launch")).toHaveLength(1);
    expect(f.events.filter((e) => e === "input").length).toBeLessThanOrEqual(1);
    expect(f.events).not.toContain("release");
    expect(f.metadata().scheduler.piSessionPath).toBe("/fixture/session.jsonl");
  });
  it("keeps the existing partial metadata write on trace failure; does not pretend to roll it back", async () => {
    const f = fixture("write:trace.md:1");
    await expect(f.workflow.start({ task: f.task })).rejects.toContain("write:trace.md:1");
    expect(f.metadata().scheduler.runState).toBe("preflight");
    expect(f.files.get(`${f.task.path}/trace.md`)).toBe("# Trace\n");
  });
  it("native successor revocation after preflight prevents startup and reports skipped", async () => {
    const f = fixture("successor:begin:1");
    await expect(
      f.workflow.start({ task: f.task, successorRequestId: "request" }),
    ).rejects.toContain("successor:begin:1");
    expect(f.events).not.toContain("launch");
    expect(f.events).toContain("successor:finish");
    expect(f.events).toContain("release");
  });
  it("verifies automatic claims before writing and preserves saved gates rather than caller overrides", async () => {
    const f = fixture();
    f.task.kanban!.hitlGates = { reviewPr: true, qaManualSmoke: false, deployRelease: true };
    await f.workflow.start({
      task: f.task,
      taskStartClaim: { sessionId: "origin", requestId: "request" },
      hitlGates: { reviewPr: false },
    });
    expect(f.events.indexOf("start:verify")).toBeLessThan(f.events.indexOf("write:kanban.json"));
    expect(f.metadata().hitlGates).toEqual(f.task.kanban!.hitlGates);
    expect(f.events.filter((e) => e === "launch")).toHaveLength(1);
  });
  it("release failure after successful startup remains a failure, never an automatic second launch", async () => {
    const f = fixture("release:1");
    await expect(f.workflow.start({ task: f.task })).rejects.toContain("release:1");
    expect(f.metadata().scheduler.runState).toBe("running");
    expect(f.events.filter((e) => e === "launch")).toHaveLength(1);
  });
  it.each(["resolvePath:1", "launch:2", "history:1", "readName:1", "activate:2", "input:2"])(
    "Resume failure %s has no retry or fabricated saved completion",
    async (failure) => {
      const f = fixture(failure);
      await f.workflow.start({ task: f.task });
      const before = f.files.get(`${f.task.path}/kanban.json`);
      await expect(
        f.workflow.resume({ task: { ...f.task, kanban: f.metadata() } }),
      ).rejects.toContain(failure);
      expect(f.files.get(`${f.task.path}/kanban.json`)).toBe(before);
      expect(f.events.filter((e) => e === "launch").length).toBeLessThanOrEqual(2);
    },
  );
});
