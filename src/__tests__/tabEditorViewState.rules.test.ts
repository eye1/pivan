import { expect, it } from "vitest";
import {
  emptyEditorViewState,
  initialViewFromRecent,
  mergePreviewScroll,
  snapshotRecentPosition,
} from "../features/editor/domain/tabView";
import type { MarkdownMode, OpenTab } from "../shared/editorTabs";

const offset = (scrollTop: number, scrollLeft: number) => ({ scrollTop, scrollLeft });
const preview = (markdownPreviewScrollTop: number, markdownPreviewScrollLeft: number) => ({
  markdownPreviewScrollTop,
  markdownPreviewScrollLeft,
});

it.each([
  {
    name: "no preview retains previous offsets",
    dom: null,
    live: null,
    expected: preview(777, 22),
  },
  {
    name: "unobserved reset keeps nonzero offsets",
    dom: offset(0, 0),
    live: null,
    expected: preview(777, 22),
  },
  {
    name: "live scroll to the top accepts zero",
    dom: offset(555, 13),
    live: offset(0, 0),
    expected: preview(0, 0),
  },
  {
    name: "unobserved nonzero offsets are captured",
    dom: offset(333, 11),
    live: null,
    expected: preview(333, 11),
  },
])("merges preview scroll: $name", ({ dom, live, expected }) => {
  expect(mergePreviewScroll(preview(777, 22), dom, live)).toEqual(expected);
});

const path = "/ws/readme.md";
const view = {
  ...emptyEditorViewState(),
  position: { lineNumber: 5, column: 7 },
  scrollTop: 240,
  markdownPreviewScrollTop: 555,
};

it.each<{ kind: OpenTab["kind"]; mode: MarkdownMode; isMarkdown: boolean; scroll: number | null }>([
  { kind: "project-file", mode: "preview", isMarkdown: true, scroll: 555 },
  { kind: "task-artifact", mode: "source", isMarkdown: true, scroll: 240 },
  { kind: "project-file", mode: "preview", isMarkdown: false, scroll: 240 },
  { kind: "built-in", mode: "preview", isMarkdown: true, scroll: null },
])(
  "projects a recent position for $kind in $mode (Markdown: $isMarkdown)",
  ({ kind, mode, isMarkdown, scroll }) => {
    expect(snapshotRecentPosition({ kind, path, isMarkdown }, mode, view)).toEqual(
      scroll === null
        ? undefined
        : { path, position: { scrollTop: scroll, cursorLine: 5, cursorColumn: 7 } },
    );
  },
);

it("uses the origin for a missing cursor or negative scroll", () => {
  expect(
    snapshotRecentPosition({ kind: "project-file", path, isMarkdown: false }, "source", {
      ...view,
      position: null,
      scrollTop: -8,
    }),
  ).toEqual({ path, position: { scrollTop: 0, cursorLine: 1, cursorColumn: 1 } });
});

it.each([
  { recent: null, expected: null },
  {
    recent: { scrollTop: 1200, cursorLine: 43, cursorColumn: 3 },
    expected: {
      position: { lineNumber: 43, column: 3 },
      selection: null,
      scrollTop: 1200,
      scrollLeft: 0,
      markdownPreviewScrollTop: 1200,
      markdownPreviewScrollLeft: 0,
      monacoViewState: null,
    },
  },
])("initializes the view from $recent", ({ recent, expected }) => {
  expect(initialViewFromRecent(recent)).toEqual(expected);
});
