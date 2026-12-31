import { describe, expect, it } from "vitest";
import { decisionLogPathForSession } from "../features/cockpit/domain/decisionLog";

const epics = [
  { id: "E0005", path: "/ws/epics/E0005-pivan" },
  { id: "E0009", path: "/ws/epics/E0009-docs/" },
];
const epicTab = { cockpitSessionId: 3, displayRole: "epic", groupId: "E0005" } as const;

describe("decisionLogPathForSession", () => {
  const resolve = (overrides: Partial<Parameters<typeof decisionLogPathForSession>[0]> = {}) =>
    decisionLogPathForSession({
      liveCockpitSessionId: 3,
      taskPath: null,
      tabs: [epicTab],
      epics,
      ...overrides,
    });

  it.each(["epic", "duty"] as const)(
    "resolves the epic decision log for live %s",
    (displayRole) => {
      expect(resolve({ tabs: [{ ...epicTab, displayRole }] })).toBe(
        "/ws/epics/E0005-pivan/decisions.md",
      );
      expect(resolve({ tabs: [{ ...epicTab, displayRole, groupId: "E0009" }] })).toBe(
        "/ws/epics/E0009-docs/decisions.md",
      );
    },
  );

  it.each([
    ["no live session", { liveCockpitSessionId: null }],
    ["an assigned task", { taskPath: "/ws/epics/E0005-pivan/T0001-a" }],
    ["a task role", { tabs: [{ ...epicTab, displayRole: "task" }] }],
    ["a creator role", { tabs: [{ ...epicTab, displayRole: "creator" }] }],
    ["a plain session", { tabs: [{ ...epicTab, displayRole: "other" }] }],
    ["another session", { tabs: [{ ...epicTab, cockpitSessionId: 4 }] }],
    ["a missing epic", { tabs: [{ ...epicTab, groupId: "E0099" }] }],
    ["no epic group", { tabs: [{ ...epicTab, groupId: null }] }],
  ] as const)("has no decision log for %s", (_name, overrides) => {
    expect(resolve(overrides)).toBeNull();
  });
});
