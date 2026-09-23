import { describe, expect, it, vi } from "vitest";
import {
  createMemoryReclaim,
  type MemoryReclaimFacts,
} from "../features/preferences/application/memoryReclaim";
import { copyDiagnosticText } from "../features/preferences/application/diagnosticExport";
import {
  decodePreference,
  decodeKanbanStayPreferences,
  encodePreference,
} from "../features/preferences/domain/preferenceCodec";
import { memorySnapshot } from "./factories/memorySnapshot";

function reclaimFixture() {
  const facts: MemoryReclaimFacts = {
    status: "confirming",
    error: null,
    pressure: null,
    stalePiCleanupSummary: null,
  };
  const capabilities = {
    snapshot: vi.fn(async () => memorySnapshot()),
    safetyState: () => ({
      piRpcSessions: {},
      registeredCockpitSessionIds: [] as number[],
      openTabs: [],
    }),
    cleanup: vi.fn(async () => ({
      inspectedPids: [],
      candidatePids: [],
      signaledPids: [],
      remainingPids: [],
      beforeCount: 0,
      signaledCount: 0,
      remainingCount: 0,
    })),
    restart: vi.fn(async () => {}),
    publish: (update: Partial<MemoryReclaimFacts>) => Object.assign(facts, update),
  };
  return { facts, capabilities, workflow: createMemoryReclaim(capabilities) };
}

describe("preferences capability workflows", () => {
  it("requires confirmation/readiness and cancels a pending snapshot without a native handoff", async () => {
    const { facts, capabilities, workflow } = reclaimFixture();
    await workflow.confirm(false, true);
    expect(capabilities.snapshot).not.toHaveBeenCalled();
    await workflow.confirm(true, false);
    expect(facts.status).toBe("failed");
    expect(capabilities.snapshot).not.toHaveBeenCalled();
    let resolve!: (value: ReturnType<typeof memorySnapshot>) => void;
    capabilities.snapshot.mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = workflow.confirm(true, true);
    workflow.cancel();
    resolve(memorySnapshot());
    await pending;
    expect(facts.status).toBe("idle");
    expect(capabilities.restart).not.toHaveBeenCalled();
    expect(capabilities.cleanup).not.toHaveBeenCalled();
  });

  it("uses current safety facts and preserves native rejection text", async () => {
    const { facts, capabilities, workflow } = reclaimFixture();
    capabilities.safetyState = () => ({
      piRpcSessions: {},
      registeredCockpitSessionIds: [7],
      openTabs: [],
    });
    await workflow.confirm(true, true);
    expect(facts.status).toBe("blocked");
    expect(facts.pressure?.blockers).toEqual(["1 displayed Pi tab"]);
    expect(capabilities.restart).not.toHaveBeenCalled();
    capabilities.safetyState = () => ({
      piRpcSessions: {},
      registeredCockpitSessionIds: [],
      openTabs: [],
    });
    capabilities.restart.mockRejectedValue(new Error("native admission refused"));
    await workflow.confirm(true, true);
    expect(facts.status).toBe("failed");
    expect(facts.error).toBe("native admission refused");
  });

  it("keeps unavailable/failed clipboard and collection outcomes explicit", async () => {
    const text = vi.fn(async () => "safe diagnostic text");
    expect(await copyDiagnosticText(text, undefined)).toBe("failed");
    expect(text).not.toHaveBeenCalled();
    const write = vi.fn(async (_text: string) => {});
    expect(await copyDiagnosticText(text, write)).toBe("copied");
    expect(write).toHaveBeenCalledWith("safe diagnostic text");
    write.mockRejectedValue(new Error("denied"));
    expect(await copyDiagnosticText(text, write)).toBe("failed");
    write.mockClear();
    expect(
      await copyDiagnosticText(() => {
        throw new Error("snapshot unavailable");
      }, write),
    ).toBe("failed");
    expect(write).not.toHaveBeenCalled();
  });

  it("preserves permissive preference JSON, malformed defaults and workspace filtering", () => {
    expect(decodePreference(null, false)).toBe(false);
    expect(decodePreference("malformed", 310)).toBe(310);
    expect(decodePreference("null", true)).toBeNull();
    expect(decodePreference(encodePreference({ provider: "p", id: "m" }), null)).toEqual({
      provider: "p",
      id: "m",
    });
    expect(
      decodeKanbanStayPreferences('{"/ws":true,"/other":false,"":true,"/bad":"true"}'),
    ).toEqual({ "/ws": true, "/other": false });
    expect(decodeKanbanStayPreferences("[]")).toEqual({});
  });
});
