import { expect, it } from "vitest";
import {
  comparisonGroupRows,
  comparisonReadStatus,
  comparisonRowStatus,
  defaultComparisonSelection,
  missingRootsLabel,
  type TaskGitStateView,
} from "../features/git/domain/taskGitState";
import type { GitComparison, GitComparisonContext, GitComparisonEntry } from "../shared/git";

const branch = { path: "committed.ts", oldPath: null, status: "M", scope: "branch" } as const;
const staged = { ...branch, path: "about.ts", status: "A", scope: "staged" } as const;
const unstaged = { ...staged, status: "M", scope: "unstaged" } as const;
const untracked = {
  ...staged,
  path: "eslint.config.mjs",
  status: "??",
  scope: "untracked",
} as const;
const observation = {
  root: "/repo",
  branch: "feature",
  head: "head",
  target: {
    repository: "o/r",
    reference: "origin/main",
    source: "Recorded base",
    confirmed: true,
    sha: "base",
    mergeBase: "merge-base",
  },
  metadataPaths: [],
  branchError: null,
  branchEntries: [branch],
  localEntries: [unstaged, staged],
  branchLimited: false,
  localLimited: false,
  observedAt: 1,
} satisfies GitComparison;
const review = {
  visibleCount: 100,
  collapsedRoots: [],
  viewport: { listTop: 0, viewerTop: 0, viewerLeft: 0 },
};
const context = {
  taskPath: "/task",
  active: true,
  review,
  invalidationRevision: 0,
  dirtyRoots: {},
  refreshTarget: false,
  rootErrors: {},
  contentError: null,
  contentObservation: null,
  selected: null,
  selectionRevision: 0,
  observations: [observation],
  revision: 1,
  error: null,
  requestId: null,
  contentRequestId: null,
  contentKey: null,
  content: null,
} satisfies GitComparisonContext;
const local = { root: "/repo", entry: staged };
const committed = { root: "/repo", entry: branch };
const unavailable = { ...observation, target: null, branchError: "Provider unavailable" };
const empty = { ...observation, branchEntries: [], localEntries: [] };
const second = { ...observation, root: "/second", localEntries: [] };
const cleanView = {
  status: "clean",
  changedFileCount: 0,
  repos: [],
  repoLabels: ["pivan"],
} satisfies TaskGitStateView;

it.each([
  [branch, "M · Committed"],
  [staged, "A · Staged"],
  [unstaged, "M · Unstaged"],
  [untracked, "?? · New"],
])("labels scope %o", (entry, label) => expect(comparisonRowStatus(entry)).toBe(label));

it.each([
  [{ status: "loading", changedFileCount: 0, repos: [] }, "Loading task git state"],
  [{ status: "no-task-repos", changedFileCount: 0, repos: [] }, "No task repository metadata"],
  [
    { status: "no-match", changedFileCount: 0, repos: [], repoLabels: ["pivan"] },
    "No matching task git root",
  ],
] satisfies [TaskGitStateView, string][])("reports missing inventory: %o", (view, message) => {
  expect(comparisonReadStatus(undefined, view)).toEqual({
    loading: true,
    message,
    statusMessage: message,
    reviewStatus: "",
  });
});

const ready = { loading: false, message: null, statusMessage: "", reviewStatus: "" };
const incomplete = { statusMessage: "Comparison incomplete" };
it.each([
  ["first observation pending", { revision: 0, observations: [] }, { loading: true }],
  ["refresh pending with known rows", { requestId: "refresh" }, { loading: true }],
  ["observed clean", { observations: [empty] }, {}],
  [
    "branch failure does not stain local review",
    { observations: [unavailable], selected: local },
    incomplete,
  ],
  [
    "branch failure without accepted content",
    { observations: [unavailable], selected: committed },
    { ...incomplete, reviewStatus: "Comparison unavailable · Refresh Git to retry" },
  ],
  [
    "branch failure with accepted content",
    { observations: [unavailable], selected: committed, contentObservation: observation },
    { ...incomplete, reviewStatus: "Last successful comparison · Refresh Git to retry" },
  ],
  [
    "selected root failed",
    { selected: local, rootErrors: { "/repo": "Offline" }, error: "Offline" },
    {
      statusMessage: "Last-known / incomplete: Offline",
      reviewStatus: "Comparison unavailable · Refresh Git to retry",
    },
  ],
  ["unrelated root failed", { selected: local, rootErrors: { "/other": "Offline" } }, {}],
  [
    "first content read failed",
    { contentError: "Read failed" },
    { reviewStatus: "Comparison unavailable · Read failed" },
  ],
  [
    "content error takes precedence over stale hint",
    {
      contentError: "Read failed",
      contentObservation: observation,
      selected: committed,
      observations: [unavailable],
    },
    { ...incomplete, reviewStatus: "Last successful comparison · Read failed" },
  ],
] satisfies [
  string,
  Partial<GitComparisonContext>,
  Partial<ReturnType<typeof comparisonReadStatus>>,
][])("reports comparison status: %s", (_name, facts, expected) =>
  expect(comparisonReadStatus({ ...context, ...facts }, cleanView)).toEqual({
    ...ready,
    ...expected,
  }),
);

const localRows = [
  staged,
  unstaged,
  untracked,
  ...["docs/file2.md", "docs/file10.md", "src/piAuth.ts"].map((path) => ({ ...unstaged, path })),
];
const mixed = { ...observation, localEntries: [...localRows].reverse() };
const many = Array.from({ length: 120 }, (_, i) => ({ ...branch, path: `file-${i}.ts` }));
const paged = { ...observation, branchEntries: [...many].reverse() };
const localPaths = [
  "about.ts",
  "eslint.config.mjs",
  "docs/file2.md",
  "docs/file10.md",
  "src/piAuth.ts",
];
const pagedPaths = many.map(({ path }) => path);
it.each([
  ["one A–Z filename list across local scopes", mixed, "local", 100, localPaths, localRows, true],
  [
    "two scopes share one unique-path slot",
    mixed,
    "local",
    1,
    localPaths,
    [staged, unstaged],
    true,
  ],
  ["first 100 natural-sort paths", paged, "branch", 100, pagedPaths, many.slice(0, 100), true],
  ["expanded window", paged, "branch", 200, pagedPaths, many, true],
  ["known empty", empty, "branch", 100, [], [], true],
  [
    "unavailable is not known empty",
    { ...unavailable, branchEntries: [] },
    "branch",
    100,
    [],
    [],
    false,
  ],
  [
    "unavailable branch leaves local usable",
    unavailable,
    "local",
    100,
    [staged.path],
    [staged, unstaged],
    true,
  ],
] satisfies [
  string,
  GitComparison,
  "local" | "branch",
  number,
  string[],
  GitComparisonEntry[],
  boolean,
][])("groups comparison rows: %s", (_name, value, group, limit, names, rows, available) =>
  expect(comparisonGroupRows(value, group, limit)).toEqual({ names, rows, available }),
);

const collapsedReview = { ...review, collapsedRoots: ["/repo"] };
const secondSelection = { root: "/second", entry: branch };
it.each([
  ["no context", true, undefined, null],
  ["hidden panel", false, context, null],
  [
    "existing selection even if unavailable",
    true,
    { ...context, selected: { ...committed, root: "/gone" } },
    null,
  ],
  [
    "existing selection even if collapsed",
    true,
    {
      ...context,
      selected: committed,
      review: collapsedReview,
      observations: [observation, second],
    },
    null,
  ],
  [
    "first sorted local row before branch",
    true,
    { ...context, observations: [mixed, second] },
    local,
  ],
  [
    "committed-only first repo before local of later repo",
    true,
    {
      ...context,
      observations: [
        { ...observation, localEntries: [] },
        { ...second, localEntries: [staged] },
      ],
    },
    committed,
  ],
  [
    "skip collapsed roots",
    true,
    { ...context, observations: [observation, second], review: collapsedReview },
    secondSelection,
  ],
  [
    "skip unavailable branch even with retained rows",
    true,
    { ...context, observations: [{ ...unavailable, localEntries: [] }, second] },
    secondSelection,
  ],
  ["empty groups", true, { ...context, observations: [empty] }, null],
  [
    "no rows in the displayed window",
    true,
    { ...context, review: { ...review, visibleCount: 0 } },
    null,
  ],
] satisfies [
  string,
  boolean,
  GitComparisonContext | undefined,
  ReturnType<typeof defaultComparisonSelection>,
][])("chooses default comparison: %s", (_name, active, value, expected) =>
  expect(defaultComparisonSelection(active, value)).toEqual(expected),
);

it.each([
  ["no labels", { status: "no-task-repos", changedFileCount: 0, repos: [] }, 0, null],
  ["all matched", cleanView, 1, null],
  ["extra roots", cleanView, 2, null],
  [
    "one missing repository",
    { ...cleanView, repoLabels: ["pivan", "docs"] },
    1,
    "1 recorded repository has no unique matching checkout. Counts are incomplete.",
  ],
  [
    "two missing repositories",
    { ...cleanView, repoLabels: ["pivan", "docs"] },
    0,
    "2 recorded repositories have no unique matching checkout. Counts are incomplete.",
  ],
  [
    "one missing allocation",
    { ...cleanView, repoLabels: ["pivan", "pivan"] },
    1,
    "1 recorded allocation has no unique matching checkout. Counts are incomplete.",
  ],
  [
    "two missing allocations",
    { ...cleanView, repoLabels: ["pivan", "pivan"] },
    0,
    "2 recorded allocations have no unique matching checkout. Counts are incomplete.",
  ],
] satisfies [string, TaskGitStateView, number, string | null][])(
  "labels unmatched roots: %s",
  (_name, view, rootCount, expected) => expect(missingRootsLabel(view, rootCount)).toBe(expected),
);
