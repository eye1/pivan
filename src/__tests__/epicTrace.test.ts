import { describe, expect, it } from "vitest";
import { epicTracePathForSession } from "../features/cockpit/domain/epicTrace";

const epics = [
  { id: "E0005", path: "/ws/epics/E0005-pivan" },
  { id: "E0009", path: "/ws/epics/E0009-docs/" },
];
const epicTab = { cockpitSessionId: 3, displayRole: "epic", groupId: "E0005" };

describe("epicTracePathForSession", () => {
  const resolve = (overrides: Partial<Parameters<typeof epicTracePathForSession>[0]> = {}) =>
    epicTracePathForSession({
      liveCockpitSessionId: 3,
      taskPath: null,
      tabs: [epicTab],
      epics,
      ...overrides,
    });

  it("resolves the epic-root trace for a live epic assistant", () => {
    expect(resolve()).toBe("/ws/epics/E0005-pivan/trace.md");
    expect(resolve({ tabs: [{ ...epicTab, groupId: "E0009" }] })).toBe(
      "/ws/epics/E0009-docs/trace.md",
    );
  });

  it.each([
    ["no live session", { liveCockpitSessionId: null }],
    ["an assigned task", { taskPath: "/ws/epics/E0005-pivan/T0001-a" }],
    ["a task role", { tabs: [{ ...epicTab, displayRole: "task" }] }],
    ["a creator role", { tabs: [{ ...epicTab, displayRole: "creator" }] }],
    ["a plain session", { tabs: [{ ...epicTab, displayRole: "other" }] }],
    ["another session", { tabs: [{ ...epicTab, cockpitSessionId: 4 }] }],
    ["a missing epic", { tabs: [{ ...epicTab, groupId: "E0099" }] }],
    ["no epic group", { tabs: [{ ...epicTab, groupId: null }] }],
  ])("has no trace for %s", (_name, overrides) => {
    expect(resolve(overrides)).toBeNull();
  });
});
