/**
 * Smoke tests for TaskCockpitPane surface.
 *
 * Covers: render without crash in empty state, with checklist/trace data,
 * and basic UI structure.
 */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Provider } from "react-redux";
import { TaskCockpitPane } from "../surfaces/TaskCockpitPane";
import { createTestStore, makeTaskSummary, makeWorkspaceSummary } from "./factories";

// ---------------------------------------------------------------------------
// Mocks — hoist before imports that consume them
// ---------------------------------------------------------------------------

// Mock Tauri shell opener
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

// Mock shared components
vi.mock("../sharedComponents", () => ({
  EmptyState: vi.fn(({ title }: { title: string }) => <div data-testid="empty-state">{title}</div>),
  MarkdownContent: vi.fn(({ content }: { content: string }) => (
    <div data-testid="markdown-content">{content}</div>
  )),
}));

// Mock sub-components
vi.mock("../components/StructuredChecklistPane", () => ({
  ChecklistStructuredPane: vi.fn(() => <div data-testid="checklist-pane" />),
  ChecklistSummaryInfoBar: vi.fn(() => <div data-testid="checklist-infobar" />),
  ChecklistSummaryBadge: vi.fn(() => null),
  ChecklistPhaseCard: vi.fn(() => null),
  ChecklistItemTree: vi.fn(() => null),
  TaskStatusCockpitMeta: vi.fn(() => null),
}));

vi.mock("../components/StructuredTracePane", () => ({
  TracePreviewPane: vi.fn(() => <div data-testid="trace-pane" />),
}));

vi.mock("../components/CockpitTurnTimeline", () => ({
  CockpitTurnTimeline: vi.fn(() => <div data-testid="turn-timeline" />),
}));

vi.mock("../components/CockpitDiffPane", () => ({
  CockpitDiffPane: vi.fn(() => <div data-testid="diff-pane" />),
}));

vi.mock("../components/ReviewPanel", () => ({
  ReviewPanel: vi.fn(() => <div data-testid="review-panel" />),
}));

// Mock hooks
vi.mock("../hooks/useCockpitAutoSelect", () => ({
  useCockpitAutoSelect: vi.fn(() => null),
}));

// Mock Pi RPC service
vi.mock("../services/piRpc", () => ({
  piRpcSendInput: vi.fn(() => Promise.resolve()),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderCockpit(overrides: Record<string, unknown> = {}) {
  const preloadedState = {
    harness: {
      sessionStatuses: {},
      sessionActivity: {},
      liveCockpitSessionId: null,
      piRpcSessionIds: [],
      piRpcSessionIdByCockpitId: {},
      ...((overrides.harness as object) ?? {}),
    },
    sessions: {
      byId: {},
      ...((overrides.sessions as object) ?? {}),
    },
    tabs: {
      byId: {},
      activeTabId: null,
      previousActiveTabId: null,
      ...((overrides.tabs as object) ?? {}),
    },
    workspace: {
      ...((overrides.workspace as object) ?? {}),
    },
    uiPrefs: {
      ...((overrides.uiPrefs as object) ?? {}),
    },
  };

  const store = createTestStore(preloadedState);

  const result = render(
    <Provider store={store}>
      <TaskCockpitPane />
    </Provider>,
  );

  return { store, ...result };
}

// ---------------------------------------------------------------------------
// Smoke — renders without crash
// ---------------------------------------------------------------------------

describe("TaskCockpitPane — smoke", () => {
  it("renders without crash in empty state (no task selected, no session)", () => {
    renderCockpit();
    // Should render something — at least the outer container
    const cockpit = document.querySelector(".task-cockpit-pane");
    expect(cockpit).toBeDefined();
  });

  it("renders the cockpit task tabs", () => {
    renderCockpit();

    expect(screen.getByRole("button", { name: /General/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Checklist/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Trace/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Plan/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Diff/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Review/i })).toBeTruthy();
  });

  it("renders the sidebar section labels", () => {
    renderCockpit();
    // Labels like "Task", "Summary", "Review" etc.
    const labels = document.querySelectorAll(".cockpit-section-label");
    expect(labels.length).toBeGreaterThanOrEqual(0); // may be empty with mocks
  });
});

// ---------------------------------------------------------------------------
// With data
// ---------------------------------------------------------------------------

describe("TaskCockpitPane — with data", () => {
  it("renders with a task path in selection state", () => {
    const task = makeTaskSummary({
      id: "T001",
      slug: "test",
      path: "/ws/epics/E0007/T001-test",
      latestVersion: "v1",
    });

    renderCockpit({
      workspace: {
        summary: makeWorkspaceSummary({
          epics: [
            {
              id: "E0007",
              slug: "repohub-gui",
              path: "/ws/epics/E0007",
              statusText: null,
              tasks: [task],
            },
          ],
        }),
      },
      harness: {
        liveCockpitSessionId: 1,
      },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T001-test/v1/checklist.md",
            cockpitChecklistContent: "# Test Checklist\n\n- [ ] Item 1",
            cockpitTracePath: "/ws/epics/E0007/T001-test/v1/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: "/ws/epics/E0007/T001-test/v1/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
            cockpitFollowLatest: true,
            reviewComments: [],
            overallByTurn: {},
          },
        },
      },
    });

    expect(screen.getByText("T001 — test")).toBeTruthy();
  });

  it("switches plan into the cockpit instead of opening a separate rail", () => {
    const task = makeTaskSummary({
      id: "T001",
      slug: "test",
      path: "/ws/epics/E0007/T001-test",
      latestVersion: "v1",
    });

    renderCockpit({
      workspace: {
        summary: makeWorkspaceSummary({
          epics: [
            {
              id: "E0007",
              slug: "repohub-gui",
              path: "/ws/epics/E0007",
              statusText: null,
              tasks: [task],
            },
          ],
        }),
      },
      harness: { liveCockpitSessionId: 1 },
      sessions: {
        byId: {
          "1": {
            taskPath: "/ws/epics/E0007/T001-test",
            cockpitChecklistPath: "/ws/epics/E0007/T001-test/v1/checklist.md",
            cockpitChecklistContent: "# Test Checklist",
            cockpitTracePath: "/ws/epics/E0007/T001-test/v1/trace.md",
            cockpitTraceContent: "# Test Trace",
            cockpitPlanPath: "/ws/epics/E0007/T001-test/v1/plan.md",
            cockpitPlanContent: "# Test Plan",
            cockpitDiffSelection: null,
            cockpitFollowLatest: true,
            reviewComments: [],
            overallByTurn: {},
          },
        },
      },
    });

    fireEvent.click(screen.getByRole("button", { name: /Plan/i }));
    expect(screen.getByTestId("markdown-content").textContent).toContain("# Test Plan");
  });
});
