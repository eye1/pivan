import { describe, expect, it } from "vitest";
import { sessionTreeParents, sessionTreeRows } from "../features/session-launch/domain/sessionTree";
import type { PiRpcSessionRelations } from "../types/piRpc";

const workspace = "/workspace";
const task = "epics/E0001-demo/T0001-task";
const tab = (sessionId: string, taskPath?: string, transcript = `/${sessionId}`) => ({
  sessionId,
  transcript,
  taskPath,
});
const child = tab("child", `${workspace}/${task}`);
const owner = tab("owner");
const watcher = tab("watcher");
const other = tab("other");

function relations(createdBy: string | null, watchers: string[] = []): PiRpcSessionRelations {
  return { creators: [], tasks: [{ task, createdBy, watchers }] };
}

describe("session tree parent candidates", () => {
  it.each([
    [
      "delegation before publication",
      [tab("planner"), owner],
      { creators: [{ transcript: "/planner", coordinator: "/owner" }], tasks: [] },
      [["planner", "owner"]],
    ],
    [
      "explicit delegation before an already known task owner",
      [child, watcher, owner],
      { ...relations("/watcher"), creators: [{ transcript: "/child", coordinator: "/owner" }] },
      [["child", "owner"]],
    ],
    [
      "published owner ahead of earlier watcher",
      [watcher, child, owner],
      relations("/owner", ["/watcher"]),
      [["child", "owner"]],
    ],
    [
      "watchers in tab order rather than wire order",
      [other, child, watcher],
      relations(null, ["/watcher", "/other"]),
      [["child", "other"]],
    ],
    [
      "closed owner falls back to an open watcher",
      [child, watcher],
      relations("/owner", ["/watcher", "/closed"]),
      [["child", "watcher"]],
    ],
    [
      "planner assigned to the same task cannot parent its worker",
      [child, tab("owner", task), watcher],
      relations("/owner", ["/watcher"]),
      [
        ["child", "watcher"],
        ["owner", "watcher"],
      ],
    ],
    ["self link cannot parent a tab", [child], relations("/child", ["/child"]), []],
    ["unknown relation data leaves rows flat", [child, owner], null, []],
    [
      "foreign task path cannot accidentally match",
      [tab("child", `/elsewhere/${task}`), owner],
      relations("/owner"),
      [],
    ],
  ] as const)("uses %s", (_label, tabs, links, expected) => {
    expect([...sessionTreeParents(tabs, links, workspace)]).toEqual(expected);
  });

  it("groups planner, worker and reviewer with Duty during a handoff, otherwise with the creator", () => {
    const planner = tab("planner", task);
    const reviewer = tab("reviewer", task);
    const duty = tab("duty");
    const tabs = [planner, child, reviewer, owner, watcher, duty];
    const fallback = relations("/owner", ["/watcher", "/duty"]);
    const handed = {
      ...fallback,
      tasks: fallback.tasks.map((link) => ({ ...link, dutyCoordinator: "/duty" })),
    };
    const grouped = (parent: string) => ["planner", "child", "reviewer"].map((id) => [id, parent]);
    expect([...sessionTreeParents(tabs, handed, workspace)]).toEqual(grouped("duty"));
    expect([
      ...sessionTreeParents(
        tabs.filter((tab) => tab !== duty),
        handed,
        workspace,
      ),
    ]).toEqual(grouped("owner"));
    expect([...sessionTreeParents(tabs, fallback, workspace)]).toEqual(grouped("owner"));
  });

  it("returns children to their groups while their coordinator is closed and rejoins on exact transcript Resume", () => {
    const links = relations("/owner");
    expect([...sessionTreeParents([child], links, workspace)]).toEqual([]);
    expect([
      ...sessionTreeParents([child, tab("resumed", undefined, "/owner")], links, workspace),
    ]).toEqual([["child", "resumed"]]);
  });

  it("does not give a child its own children or reassign its rejected descendants", () => {
    const links = {
      creators: [
        { transcript: "/child", coordinator: "/owner" },
        { transcript: "/watcher", coordinator: "/child" },
      ],
      tasks: [],
    };
    expect([...sessionTreeParents([child, owner, watcher], links, workspace)]).toEqual([
      ["child", "owner"],
    ]);
  });

  it("drops cyclic links", () => {
    const links = {
      creators: [
        { transcript: "/child", coordinator: "/owner" },
        { transcript: "/owner", coordinator: "/watcher" },
        { transcript: "/watcher", coordinator: "/child" },
      ],
      tasks: [],
    };
    expect([...sessionTreeParents([child, owner, watcher], links, workspace)]).toEqual([]);
  });
});

it("keeps top-level headings and order, removes emptied groups, and orders children like the input", () => {
  const row = (sessionId: string, groupId: string) => ({ tab: { sessionId, groupId } });
  const childA = row("child-a", "E0001");
  const childB = row("child-b", "E0002");
  const coordinator = row("owner", "E0002");
  const unlinked = row("unlinked", "E0002");
  const rows = [childA, childB, coordinator, unlinked];
  const parents = new Map([
    ["child-a", "owner"],
    ["child-b", "owner"],
  ]);
  expect(sessionTreeRows(rows, parents)).toEqual([
    {
      row: coordinator,
      startsGroup: true,
      children: [
        { row: childA, parentId: "owner" },
        { row: childB, parentId: "owner" },
      ],
    },
    { row: unlinked, startsGroup: false, children: [] },
  ]);
  expect(sessionTreeRows([childA, childB, unlinked], parents)).toEqual([
    { row: childA, startsGroup: true, children: [] },
    { row: childB, startsGroup: true, children: [] },
    { row: unlinked, startsGroup: false, children: [] },
  ]);
});
