import { describe, expect, it } from "vitest";
import type { OpenTab } from "../shared/editorTabs";
import {
  MEMORY_OWNERSHIP_SCAN_LIMITS as limits,
  memoryOwnershipForExport,
  projectMemoryOwnership,
} from "../shared/diagnostics/memoryOwnership";

type ProjectFileTab = Extract<OpenTab, { kind: "project-file" }>;

const runtime = {
  sharedListeners: 2,
  handlerRegistrations: 3,
  pendingResponseWaits: 4,
  pendingMutationSessions: 1,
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
const sample = (tabs: Record<string, OpenTab>) =>
  projectMemoryOwnership({ tabs, tabIds: Object.keys(tabs) }, runtime);

function unread(): never {
  throw new Error("Out-of-budget/private payload was inspected");
}

describe("numeric memory ownership projection", () => {
  it("counts logical UTF-16 slots without exposing content or metadata", () => {
    const stats = sample({ privateFile: file });
    expect(stats).toEqual({
      editor: { tabs: 1, contentChars: 6, savedContentChars: 6, truncated: false },
      rpc: runtime,
    });
    expect(stats.rpc).not.toBe(runtime);
    expect(JSON.stringify(stats)).not.toMatch(/SECRET|secret|privateFile/);
    expect(file.content).toBe(file.savedContent);
  });

  it("does not mutate owners or expose extra runtime data", () => {
    const stats = projectMemoryOwnership(
      { tabs: { file: Object.freeze(file) }, tabIds: ["file"] },
      { ...runtime, raw: "SECRET" } as typeof runtime,
    );
    expect(JSON.stringify(stats)).not.toContain("SECRET");
  });

  it("bounds tab scans before reading extra values", () => {
    const tabs = Object.fromEntries(
      Array.from({ length: limits.tabs }, (_, i) => [String(i), file]),
    );
    Object.defineProperty(tabs, "extra", { enumerable: true, get: unread });
    expect(sample(tabs).editor).toMatchObject({ tabs: limits.tabs, truncated: true });
  });

  it("reads the existing index without enumeration, ignores unindexed/missing entries, and distinguishes the exact limit", () => {
    const byId = new Proxy({ file }, { ownKeys: unread });
    const indexed = projectMemoryOwnership({ tabs: byId, tabIds: ["missing", "file"] }, runtime);
    expect(indexed.editor.tabs).toBe(1);
    const tabs: Record<string, ProjectFileTab> = Object.assign(
      Object.create({ inherited: file }),
      Object.fromEntries(Array.from({ length: limits.tabs }, (_, i) => [String(i), file])),
    );
    expect(sample(tabs).editor).toMatchObject({ tabs: limits.tabs, truncated: false });
  });

  it("keeps export ownership closed, omitted unknown, and invalid numeric counters unavailable", () => {
    const stats = sample({});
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
