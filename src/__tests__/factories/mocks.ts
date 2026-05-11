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
  vi.mock("../../parsers/checklist-parser", () => ({
    parseChecklistDocument: vi.fn(() => ({
      sections: [],
      whatsLeft: [],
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
    isPhaseHeading: vi.fn(() => false),
    isSectionBodyComplete: vi.fn(() => false),
    sortPhaseHeadingSections: vi.fn((s) => s),
  }));

  vi.mock("../../parsers/trace-parser", () => ({
    parseTraceDocument: vi.fn(() => ({
      entries: [],
      hasStructuredSurface: false,
    })),
  }));
}

/**
 * Mock Tauri service modules — workspace, git, terminal, harness listener.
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

  vi.mock("../../services/terminal", () => ({
    spawnTerminal: vi.fn(() => Promise.resolve({ sessionId: 1 })),
    killTerminal: vi.fn(() => Promise.resolve()),
    sendInput: vi.fn(() => Promise.resolve()),
    resizeTerminal: vi.fn(() => Promise.resolve()),
  }));

  vi.mock("../../store/harnessListener", () => ({
    startHarnessListener: vi.fn(),
    stopHarnessListener: vi.fn(),
  }));
}
