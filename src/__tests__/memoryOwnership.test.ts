import { describe, expect, it } from "vitest";
import type { EditRecord, DiffRecord } from "../shared/cockpitFacts";
import type { AgentDiffTab, OpenTab } from "../shared/editorTabs";
import { tabsSlice } from "../features/editor/state/tabsSlice";
import { diffRecordsSlice } from "../store/slices/diffRecordsSlice";
import {
  MEMORY_OWNERSHIP_SCAN_LIMITS as limits,
  memoryOwnershipForExport,
  projectMemoryOwnership,
  type MemoryOwnershipInput,
} from "../shared/diagnostics/memoryOwnership";

type ProjectFileTab = Extract<OpenTab, { kind: "project-file" }>;

const runtime = {
  sharedListeners: 2,
  handlerRegistrations: 3,
  pendingResponseWaits: 4,
  pendingMutationSessions: 1,
};
const edit: EditRecord = {
  ts: 1,
  before: "😀a",
  after: "bb",
  hunks: [
    {
      path: "SECRET_PATH",
      beforeStartLine: null,
      beforeEndLine: null,
      afterStartLine: null,
      afterEndLine: null,
      oldText: "old",
      newText: "new",
    },
  ],
};
const file: ProjectFileTab = {
  id: "SECRET_ID",
  path: "SECRET_PATH",
  name: "SECRET_NAME",
  kind: "project-file",
  content: "secret",
  savedContent: "secret",
  isDirty: false,
  language: "text",
  isMarkdown: false,
  isImage: false,
  imageUrl: null,
  isReadOnly: false,
};
const review: AgentDiffTab = {
  ...file,
  kind: "agent-diff",
  content: "",
  savedContent: "",
  agentDiffEdits: [edit],
  agentDiffSelectedIndex: 0,
  agentDiffWindowStart: 0,
};
const record: DiffRecord = {
  id: "SECRET_ID",
  path: "SECRET_PATH",
  source: "pi-rpc-tool-result-diff",
  createdTs: 1,
  sessionId: 1,
  before: edit.before,
  after: edit.after,
  hunks: edit.hunks,
};
const sample = (input: Pick<MemoryOwnershipInput, "tabs" | "diffRecords">) =>
  projectMemoryOwnership(
    { ...input, tabIds: Object.keys(input.tabs), diffRecordIds: Object.keys(input.diffRecords) },
    runtime,
  );

function unread(): never {
  throw new Error("Out-of-budget/private payload was inspected");
}

describe("numeric memory ownership projection", () => {
  it("counts logical UTF-16 slots and aliases separately without exposing content or metadata", () => {
    const stats = sample({
      tabs: { privateFile: file, privateReview: review },
      diffRecords: { privateRecord: record },
    });
    expect(stats).toEqual({
      editor: { tabs: 2, contentChars: 6, savedContentChars: 6, truncated: false },
      agentDiff: {
        tabs: 1,
        records: 1,
        beforeAfterChars: 5,
        hunks: 1,
        hunkChars: 6,
        truncated: false,
      },
      indexedDiff: { records: 1, beforeAfterChars: 5, hunks: 1, hunkChars: 6, truncated: false },
      rpc: runtime,
    });
    expect(stats.rpc).not.toBe(runtime);
    expect(JSON.stringify(stats)).not.toMatch(/SECRET|secret|😀|privateFile|privateRecord|old|new/);
    expect(record.hunks).toBe(edit.hunks);
    expect(file.content).toBe(file.savedContent);
  });

  it("does not serialize records, inspect unrelated fields, mutate owners, or expose extra runtime data", () => {
    const guarded = { ...record };
    Object.defineProperties(guarded, {
      toJSON: { get: unread },
      notice: { get: unread },
      path: { get: unread },
    });
    Object.freeze(guarded);
    const runtimeWithExtra = { ...runtime, raw: "SECRET" };
    const stats = projectMemoryOwnership(
      {
        tabs: { file: Object.freeze(file) },
        tabIds: ["file"],
        diffRecords: { record: guarded },
        diffRecordIds: ["record"],
      },
      runtimeWithExtra,
    );
    expect(stats.indexedDiff.beforeAfterChars).toBe(5);
    expect(JSON.stringify(stats)).not.toContain("SECRET");
  });

  it("shows independent open-review roots surviving registry clear, then explicit tab close", () => {
    let diffs = diffRecordsSlice.reducer(
      undefined,
      diffRecordsSlice.actions.diffRecordUpserted(record),
    );
    let tabs = tabsSlice.reducer(
      undefined,
      tabsSlice.actions.agentDiffTabOpened({ path: record.path, edits: [edit] }),
    );
    diffs = diffRecordsSlice.reducer(
      diffs,
      diffRecordsSlice.actions.diffRecordsClearedForSession(1),
    );
    const afterSessionClear = sample({ tabs: tabs.byId, diffRecords: diffs.byId });
    expect(afterSessionClear.indexedDiff.records).toBe(0);
    expect(afterSessionClear.agentDiff).toMatchObject({
      records: 1,
      beforeAfterChars: 5,
      hunkChars: 6,
    });
    tabs = tabsSlice.reducer(tabs, tabsSlice.actions.tabClosed(`agent-diff:${record.path}`));
    expect(sample({ tabs: tabs.byId, diffRecords: diffs.byId }).agentDiff.records).toBe(0);
  });

  it("bounds tab/map scans before reading extra values and flags unseen review roots", () => {
    const tabs = Object.fromEntries(
      Array.from({ length: limits.tabs }, (_, i) => [String(i), file]),
    );
    Object.defineProperty(tabs, "extra", { enumerable: true, get: unread });
    const diffs = Object.fromEntries(
      Array.from({ length: limits.indexedDiffRecords }, (_, i) => [String(i), record]),
    );
    Object.defineProperty(diffs, "extra", { enumerable: true, get: unread });
    const stats = sample({ tabs, diffRecords: diffs });
    expect(stats.editor).toMatchObject({ tabs: limits.tabs, truncated: true });
    expect(stats.agentDiff.truncated).toBe(true);
    expect(stats.indexedDiff).toMatchObject({
      records: limits.indexedDiffRecords,
      truncated: true,
    });
  });

  it("bounds review snapshots and hunks across the whole group, not per tab/record", () => {
    const edits = Array.from({ length: limits.agentDiffSnapshots }, () => edit);
    Object.defineProperty(edits, limits.agentDiffSnapshots, { get: unread });
    const hunks = Array.from({ length: limits.hunksPerGroup }, () => edit.hunks![0]);
    Object.defineProperty(hunks, limits.hunksPerGroup, { get: unread });
    const stats = sample({
      tabs: { one: { ...review, agentDiffEdits: edits }, two: review },
      diffRecords: { one: { ...record, hunks }, two: record },
    });
    expect(stats.agentDiff).toMatchObject({
      tabs: 2,
      records: limits.agentDiffSnapshots,
      truncated: true,
    });
    expect(stats.indexedDiff).toMatchObject({
      records: 2,
      hunks: limits.hunksPerGroup,
      truncated: true,
    });
  });

  it("reads existing indexes without enumeration, ignores unindexed/missing entries, and distinguishes exact limits", () => {
    const byId = new Proxy({ file }, { ownKeys: unread });
    const indexed = projectMemoryOwnership(
      {
        tabs: byId,
        tabIds: ["missing", "file"],
        diffRecords: { unindexed: record },
        diffRecordIds: [],
      },
      runtime,
    );
    expect(indexed.editor.tabs).toBe(1);
    expect(indexed.indexedDiff.records).toBe(0);
    const tabs: Record<string, ProjectFileTab> = Object.assign(
      Object.create({ inherited: file }),
      Object.fromEntries(Array.from({ length: limits.tabs }, (_, i) => [String(i), file])),
    );
    expect(sample({ tabs, diffRecords: {} }).editor).toMatchObject({
      tabs: limits.tabs,
      truncated: false,
    });
    expect(sample({ tabs: {}, diffRecords: {} }).indexedDiff).toEqual({
      records: 0,
      beforeAfterChars: 0,
      hunks: 0,
      hunkChars: 0,
      truncated: false,
    });
  });

  it("keeps export ownership closed, omitted unknown, and invalid numeric counters unavailable", () => {
    const stats = sample({ tabs: {}, diffRecords: {} });
    expect(memoryOwnershipForExport(undefined)).toBeNull();
    expect(memoryOwnershipForExport(null)).toBeNull();
    const extra = {
      ...stats,
      raw: "SECRET",
      editor: { ...stats.editor, path: "SECRET" },
      rpc: { ...stats.rpc, requestIds: ["SECRET"] },
    };
    expect(memoryOwnershipForExport(extra)).toEqual(stats);
    expect(JSON.stringify(memoryOwnershipForExport(extra))).not.toContain("SECRET");
    expect(
      memoryOwnershipForExport({
        ...stats,
        rpc: { ...stats.rpc, pendingResponseWaits: Number.NaN },
      }),
    ).toBeNull();
  });
});
