import { expect, it } from "vitest";
import {
  selectAllRoute,
  type EditMenuFocus,
  type EditMenuSelection,
} from "../app/nativeEditMenuRules";

const field = { kind: "field", disabled: false, hasSelectionApi: true } as const;
const other = { kind: "other" } as const;
const selection = { collapsed: false, connectedSurface: true, focus: "document" } as const;

it.each<
  [string, boolean, EditMenuFocus, EditMenuSelection | null, ReturnType<typeof selectAllRoute>]
>([
  ["registered editor wins over a field and surface", true, field, selection, "editor"],
  ["unregistered Monaco never falls through", false, { kind: "monaco" }, selection, null],
  ["enabled text field wins over document selection", false, field, selection, "field"],
  ["disabled field never falls through", false, { ...field, disabled: true }, selection, null],
  [
    "nontext field never falls through",
    false,
    { ...field, hasSelectionApi: false },
    selection,
    null,
  ],
  ["selected surface with body focus", false, other, selection, "surface"],
  [
    "selected surface with focus inside",
    false,
    other,
    { ...selection, focus: "inside" },
    "surface",
  ],
  ["focus outside the selected surface", false, other, { ...selection, focus: "outside" }, null],
  ["collapsed selection", false, other, { ...selection, collapsed: true }, null],
  ["no connected surface", false, other, { ...selection, connectedSurface: false }, null],
  ["no selection", false, other, null, null],
])("routes Select All: %s", (_name, editor, focus, selected, target) => {
  expect(selectAllRoute(editor, focus, selected)).toBe(target);
});
