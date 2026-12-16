export type EditMenuFocus =
  | { kind: "monaco" }
  | { kind: "field"; disabled: boolean; hasSelectionApi: boolean }
  | { kind: "other" };

export type EditMenuSelection = {
  collapsed: boolean;
  connectedSurface: boolean;
  focus: "document" | "inside" | "outside";
};

export function selectAllRoute(
  editorFocused: boolean,
  active: EditMenuFocus,
  selection: EditMenuSelection | null,
): "editor" | "field" | "surface" | null {
  if (editorFocused) return "editor";
  if (active.kind === "monaco") return null;
  if (active.kind === "field") return !active.disabled && active.hasSelectionApi ? "field" : null;
  return selection &&
    !selection.collapsed &&
    selection.connectedSurface &&
    selection.focus !== "outside"
    ? "surface"
    : null;
}
