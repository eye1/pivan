/**
 * Shared mock factories for test setup.
 *
 * Use these instead of local vi.mock() calls to reduce duplication and
 * keep mock signatures consistent across test files.
 */
import { vi } from "vitest";

/**
 * Mock shared components that most surface tests need.
 * - EmptyState
 * - TaskProgressBar
 * - MarkdownRenderer
 * - ErrorBanner
 */
export function mockSharedComponents() {
  vi.mock("../../sharedComponents", () => ({
    EmptyState: vi.fn(({ title }: { title: string }) => title),
    TaskProgressBar: vi.fn(({ percent }: { percent: number }) => `${percent}%`),
    MarkdownRenderer: vi.fn(({ content }: { content: string }) => content),
    ErrorBanner: vi.fn(() => null),
  }));
}

/**
 * Mock parser modules that cockpit/surface tests commonly need.
 */
export function mockParsers() {
  vi.mock("../../shared/documents/checklist-parser", () => ({
    parseChecklistDocument: vi.fn(() => ({
      sections: [],
      phases: [],
      outputs: [],
      narrativeSections: [],
      hasStructuredSurface: false,
    })),
    parseChecklistItems: vi.fn(() => []),
    parseChecklistSectionItems: vi.fn(() => []),
    isChecklistItemComplete: vi.fn(() => false),
    summarizeChecklistItems: vi.fn(() => ({ total: 0, checked: 0 })),
    prioritizeIncompleteItems: vi.fn((items) => items),
    prioritizeIncompleteThenReverseCompleted: vi.fn((items) => items),
    isPhaseHeading: vi.fn(() => false),
    isSectionBodyComplete: vi.fn(() => false),
    sortPhaseHeadingSections: vi.fn((s) => s),
  }));

  vi.mock("../../shared/documents/trace-parser", () => ({
    parseTraceDocument: vi.fn(() => ({
      entries: [],
      hasStructuredSurface: false,
    })),
  }));
}

/**
 * Mock Tauri service modules — workspace and git.
 * Use before component tests that import service-backed hooks.
 */
export function mockTauriServices() {
  vi.mock("../../services/workspace", () => ({
    readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
    readDir: vi.fn(() => Promise.resolve([])),
    readTextFile: vi.fn(() => Promise.resolve("")),
    writeTextFile: vi.fn(() => Promise.resolve()),
    createEntry: vi.fn(() => Promise.resolve()),
    deleteEntry: vi.fn(() => Promise.resolve()),
    renameEntry: vi.fn(() => Promise.resolve()),
    getWorkspaceRoot: vi.fn(() => Promise.resolve("/ws")),
  }));

  vi.mock("../../services/git", () => ({
    getGitStatus: vi.fn(() => Promise.resolve({ branch: "main", status: {} })),
    getGitDiff: vi.fn(() => Promise.resolve("")),
  }));
}
