import { expect, it } from "vitest";
import {
  classifyAppShortcut,
  copyableSelectionText,
  sidebarShortcutChanges,
} from "../app/appShortcutRules";

type Keys = Parameters<typeof classifyAppShortcut>[0];
const cmd = { metaKey: true };
const ctrl = { ctrlKey: true };
const alt = { altKey: true };
const shift = { shiftKey: true };

it.each<[string, Partial<Keys>, ReturnType<typeof classifyAppShortcut>]>([
  ["F5", {}, { kind: "reload" }],
  ["r", cmd, { kind: "reload" }],
  ["R", { ...ctrl, ...shift }, { kind: "reload" }],
  ["r", { ...cmd, ...alt }, null],
  ["r", {}, null],
  ["C", { ...cmd, ...shift }, { kind: "copy" }],
  ["c", ctrl, null],
  ["c", { ...cmd, ...ctrl }, null],
  ["c", { ...cmd, ...alt }, null],
  ["e", cmd, { kind: "recents" }],
  ["e", { ...ctrl, ...alt }, { kind: "recents" }],
  ["e", { ...cmd, ...shift }, null],
  ["E", cmd, null],
  ["1", cmd, { kind: "sidebar", view: "pi-sessions" }],
  ["2", cmd, { kind: "sidebar", view: "project" }],
  ["3", cmd, { kind: "sidebar", view: "diff" }],
  ["4", cmd, { kind: "sidebar", view: "tasks" }],
  ["2", ctrl, null],
  ["1", { ...cmd, ...alt }, null],
  ["4", { ...cmd, ...shift }, null],
])("classifies %s with modifiers %j", (key, modifiers, expected) => {
  expect(
    classifyAppShortcut({
      key,
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      ...modifiers,
    }),
  ).toEqual(expected);
});

type Sidebar = Parameters<typeof sidebarShortcutChanges>;
it.each<[string, Sidebar[0], Sidebar[1], ReturnType<typeof sidebarShortcutChanges>]>([
  [
    "switches visible tabs",
    "diff",
    { sidebarView: "tasks", sidebarHidden: false, aiSessionsSubtab: "open" },
    { view: "diff" },
  ],
  [
    "hides the visible matching tab",
    "tasks",
    { sidebarView: "tasks", sidebarHidden: false, aiSessionsSubtab: "open" },
    { hidden: true },
  ],
  [
    "reveals the hidden matching tab",
    "tasks",
    { sidebarView: "tasks", sidebarHidden: true, aiSessionsSubtab: "open" },
    { hidden: false },
  ],
  [
    "reveals and switches a hidden tab",
    "project",
    { sidebarView: "tasks", sidebarHidden: true, aiSessionsSubtab: "open" },
    { view: "project", hidden: false },
  ],
  [
    "resets visible Pinned without hiding",
    "pi-sessions",
    { sidebarView: "pi-sessions", sidebarHidden: false, aiSessionsSubtab: "pinned" },
    { view: "pi-sessions" },
  ],
  [
    "resets hidden Pinned and reveals",
    "pi-sessions",
    { sidebarView: "pi-sessions", sidebarHidden: true, aiSessionsSubtab: "pinned" },
    { view: "pi-sessions", hidden: false },
  ],
])("%s", (_name, target, state, expected) => {
  expect(sidebarShortcutChanges(target, state)).toEqual(expected);
});

it.each([
  ["exact text", " text\n", true, " text\n"],
  ["blank text", "  \t\n", true, null],
  ["missing text", null, true, null],
  ["selection outside the target", "text", false, null],
] as const)("copies only eligible selection: %s", (_name, text, intersects, expected) => {
  expect(copyableSelectionText(text, intersects)).toBe(expected);
});
