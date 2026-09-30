import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AboutDialog } from "../features/preferences/ui/AboutDialog";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { installClipboardMock, readAppCssWithImports, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import type { AboutInfo, RuntimeToolDiagnostic } from "../services/about";
import { captureStartupDiagnostics } from "../features/onboarding/diagnostics";
import { useWorkspaceDriftCheck } from "../features/preferences/hooks/useWorkspaceDriftCheck";
import { WorkspaceDriftBanner } from "../features/preferences/ui/WorkspaceDriftBanner";
import type { PrerequisiteCheckResult } from "../shared/onboarding";

const {
  mockCleanupStalePiRpcChildren,
  mockGetAboutInfo,
  mockGetRuntimeCliTools,
  mockGetMemorySnapshot,
  mockOpenWorkspacePath,
  mockRestartApp,
  mockCheckWorkspaceDrift,
} = vi.hoisted(() => ({
  mockCleanupStalePiRpcChildren: vi.fn(),
  mockGetAboutInfo: vi.fn(),
  mockGetRuntimeCliTools: vi.fn(),
  mockGetMemorySnapshot: vi.fn(),
  mockOpenWorkspacePath: vi.fn(),
  mockRestartApp: vi.fn(),
  mockCheckWorkspaceDrift: vi.fn(),
}));

vi.mock("../services/about", () => ({
  getAboutInfo: mockGetAboutInfo,
  getRuntimeCliTools: mockGetRuntimeCliTools,
  getWebInspectorStatus: vi.fn(async () => ({ available: true, enabled: false, reason: null })),
  setWebInspectorEnabled: vi.fn(async (enabled: boolean) => ({
    available: true,
    enabled,
    reason: null,
  })),
}));

vi.mock("../services/workspace", () => ({
  checkWorkspaceTemplateDrift: mockCheckWorkspaceDrift,
  cleanupStalePiRpcChildren: mockCleanupStalePiRpcChildren,
  getMemorySnapshot: mockGetMemorySnapshot,
  openWorkspacePathInDefaultApp: mockOpenWorkspacePath,
  restartAppForMemoryReclaim: mockRestartApp,
  resetWorkspaceAndRestart: mockRestartApp,
  getPivanWorktreeRootInfo: vi.fn(async () => ({ root: "/fixture/worktrees" })),
}));

const appCssSource = readAppCssWithImports();

const MEMORY_SNAPSHOT = {
  appPid: 1234,
  appIdentity: "1234:birth",
  attributionStatus: "verified",
  sampleId: "sample-1",
  measuredAtMs: 1000,
  appRssKb: 200_000,
  webContentCount: 1,
  webContentTotalRssKb: 500_000,
  webContentLargestRssKb: 500_000,
  webContent: { count: 1, totalRssKb: 500_000, largestRssKb: 500_000 },
  webKitGpu: { count: 1, totalRssKb: 50_000, largestRssKb: 50_000 },
  webKitNetworking: { count: 1, totalRssKb: 10_000, largestRssKb: 10_000 },
  directPiChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
  defunctDirectPiChildren: 0,
  otherDirectChildren: { count: 0, totalRssKb: 0, largestRssKb: 0 },
  processes: {
    webContent: [],
    webKitGpu: [],
    webKitNetworking: [],
    directPiChildren: [],
    otherDirectChildren: [],
    defunctDirectChildren: [],
  },
  totalRssKb: 700_000,
  processTreeTotalRssKb: 760_000,
  footprintStatus: "available",
  footprintError: null,
  footprintTotalKb: 650_000,
  appFootprintKb: 180_000,
  webContentFootprint: { count: 1, totalKb: 420_000, largestKb: 420_000 },
  webKitGpuFootprint: { count: 1, totalKb: 40_000, largestKb: 40_000 },
  webKitNetworkingFootprint: { count: 1, totalKb: 8_000, largestKb: 8_000 },
  footprintAgeMs: 0,
  footprintDurationMs: 200,
};

const TOOLS: RuntimeToolDiagnostic[] = [
  {
    id: "node",
    label: "External Node",
    source: "known location",
    version: "v22.22.0",
    path: "/Users/test/long Application Support/工具/node",
    status: "available",
    reason: null,
  },
  {
    id: "python",
    label: "Python",
    source: "Pivan-managed",
    version: "Python 3.12.9",
    path: "/Library/Pivan/python/bin/python3",
    status: "available",
    reason: null,
  },
  {
    id: "pi",
    label: "Pi",
    source: "bundled",
    version: "0.85.1",
    path: "/app/Resources/bundled-pi-cli/cli.js",
    status: "available",
    reason: null,
  },
  {
    id: "gh",
    label: "gh",
    source: "fallback",
    version: "2.98.0",
    path: "/opt/homebrew/bin/gh",
    status: "available",
    reason: "compatible fallback",
  },
  {
    id: "git",
    label: "Git",
    source: "managed",
    version: "2.55.0",
    path: "/Library/Pivan/git-tools/bin/git",
    status: "available",
    reason: null,
  },
  {
    id: "npm",
    label: "npm",
    source: "external",
    version: null,
    path: null,
    status: "unavailable",
    reason: "not found",
  },
];

const ABOUT_INFO: AboutInfo = {
  appName: "Pivan",
  packageName: "pivan",
  version: "0.1.0",
  buildMode: "development",
  commitSha: null,
  workspaceRoot: "/ws",
  devInstanceId: "t0196",
  devPort: "15196",
  devBridgePort: "18196",
  os: "macos",
  arch: "aarch64",
  pid: 1234,
  piRuntime: {
    activeSource: "bundled",
    overrideSource: null,
    bundledPackage: "@earendil-works/pi-coding-agent",
    bundledExpectedVersion: "0.81.1",
    bundled: {
      status: "available",
      path: "/app/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
      version: "0.81.1",
      reason: null,
    },
    system: { status: "available", path: "/usr/local/bin/pi", version: "0.81.1", reason: null },
    node: { status: "available", path: "/usr/local/bin/node", version: "v22.0.0", reason: null },
    npmRole: "npm is not required at runtime",
  },
};

it("includes retained selected-state failures in About and Copy diagnostics", async () => {
  mockGetAboutInfo.mockResolvedValue({
    ...ABOUT_INFO,
    workspaceSelectionDiagnostics: {
      firstAttempt: {
        statePath: "/isolated/workspace.json",
        outcome: "malformedJson",
        detail: "expected value at line 1 column 1",
        osError: null,
        workspaceRoot: null,
        workspaceValid: null,
        legacyRecovery: null,
      },
      latestAttempt: null,
    },
  });
  renderAboutDialog();
  await screen.findByText(/State file contains malformed JSON/, { selector: "pre" });
  fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
  await waitFor(() =>
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining("State file: /isolated/workspace.json"),
    ),
  );
});

function renderAboutDialog(setupStore?: (store: ReturnType<typeof createTestStore>) => void) {
  const store = createTestStore();
  store.dispatch(
    workspaceLoaded({
      root: "/ws",
      repositoriesRoot: "/application support/repositories",
      epics: [],
      repos: [
        {
          name: "pivan",
          path: "/application support/repositories/pivan",
          isGitRepo: true,
        },
      ],
    }),
  );
  setupStore?.(store);
  const onClose = vi.fn();
  const { unmount } = renderWithProviders(<AboutDialog onClose={onClose} />, { store });
  return { onClose, store, unmount };
}

beforeEach(() => {
  vi.clearAllMocks();
  captureStartupDiagnostics({ ready: true, checking: false, blockers: [], warnings: [] });
  mockGetAboutInfo.mockResolvedValue(ABOUT_INFO);
  mockGetRuntimeCliTools.mockResolvedValue(TOOLS);
  mockGetMemorySnapshot.mockResolvedValue(MEMORY_SNAPSHOT);
  mockCleanupStalePiRpcChildren.mockResolvedValue({
    inspectedPids: [],
    candidatePids: [],
    signaledPids: [],
    remainingPids: [],
    beforeCount: 0,
    signaledCount: 0,
    remainingCount: 0,
  });
  mockRestartApp.mockResolvedValue(undefined);
  installClipboardMock();
});

function DriftLifetime() {
  useWorkspaceDriftCheck();
  return <WorkspaceDriftBanner />;
}

describe("AboutDialog", () => {
  it("keeps saved-root banner, mounted Settings/About and copied diagnostics current through recheck and failure", async () => {
    const warning: PrerequisiteCheckResult = {
      id: "workspace-template",
      title: "Workspace template drift",
      severity: "warning",
      status: "warning",
      explanation: "Current required files differ",
      outputSummary: "changed: AGENTS.md",
      command: null,
      remediationCommand: "Review scaffold files",
      docsUrl: null,
      retryable: true,
    };
    captureStartupDiagnostics({
      ready: true,
      checking: false,
      blockers: [],
      warnings: [
        { ...warning, source: "prerequisite", explanation: "Obsolete template warning" },
        {
          ...warning,
          source: "prerequisite",
          id: "git-ssh",
          title: "Historical SSH warning",
          explanation: "Historical SSH diagnostic",
          outputSummary: null,
        },
      ],
    });
    mockCheckWorkspaceDrift
      .mockReset()
      .mockResolvedValueOnce(warning)
      .mockResolvedValueOnce({
        ...warning,
        status: "passed",
        explanation: "Required files match",
        outputSummary: "extras informational",
      })
      .mockRejectedValueOnce(new Error("Read-only check unavailable"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded({ root: "/saved-root", epics: [], repos: [] }));
    const view = renderWithProviders(
      <>
        <DriftLifetime />
        <AppSettingsModal onClose={() => {}} />
        <AboutDialog onClose={() => {}} />
      </>,
      { store },
    );
    await screen.findByText("Current required files differ");
    const settings = screen.getByRole("dialog", { name: "App Settings" });
    expect(
      within(settings).queryByRole("region", { name: "Current workspace template" }),
    ).toBeNull();
    expect(within(settings).queryByRole("button", { name: "Recheck" })).toBeNull();
    expect(screen.getAllByRole("region", { name: "Current workspace template" })).toHaveLength(1);
    expect(screen.getByRole("status", { name: "Workspace template warning" })).toBeTruthy();
    expect(screen.queryByText("Obsolete template warning")).toBeNull();
    expect(screen.getByText("Historical SSH warning")).toBeTruthy();
    expect(mockCheckWorkspaceDrift).toHaveBeenCalledExactlyOnceWith("/saved-root");
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    await screen.findByText("Template-owned files match");
    const template = screen.getByRole("region", { name: "Current workspace template" });
    expect(within(template).queryByText("Required files match")).toBeNull();
    expect(within(template).queryByText("extras informational")).toBeNull();
    expect(within(template).queryByText("/saved-root")).toBeNull();
    expect(within(template).getByRole("status")).toHaveTextContent("Template-owned files match");
    expect(screen.queryByRole("status", { name: "Workspace template warning" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    let copied = String(vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0]);
    expect(copied).toContain("Current workspace template: Template-owned files match");
    expect(copied).toContain("Selected root: /saved-root");
    expect(copied).toContain(`Checked at: ${store.getState().workspaceDrift.checkedAt}`);
    expect(copied).toContain("Required files match");
    expect(copied).toContain("extras informational");
    expect(copied).toContain("Guidance: Review scaffold files");
    expect(copied).toContain("Historical SSH diagnostic");
    expect(copied).not.toContain("Obsolete template warning");
    expect(copied).not.toContain("changed: AGENTS.md");
    view.rerender(<DriftLifetime />);
    view.rerender(
      <>
        <DriftLifetime />
        <AboutDialog onClose={() => {}} />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Copy diagnostics" })).toBeEnabled(),
    );
    expect(screen.getByText("Template-owned files match")).toBeTruthy();
    expect(mockCheckWorkspaceDrift).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
    await waitFor(() => expect(screen.getByText("Workspace template check failed")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2));
    copied = String(vi.mocked(navigator.clipboard.writeText).mock.lastCall?.[0]);
    expect(copied).toContain("Read-only check unavailable");
    expect(copied).not.toContain("Template-owned files match");
  });
  it("preserves the connected settings → remount → export → cancel journey", async () => {
    localStorage.clear();
    localStorage.setItem("pivan.unrelated", "keep");
    const store = createTestStore();
    const settings = renderWithProviders(<AppSettingsModal onClose={() => {}} />, { store });
    const gate = screen.getByRole("checkbox", { name: /Default QA manual smoke/ });
    fireEvent.click(gate);
    expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(true);
    expect(localStorage.getItem("pivan.kanban-default-qa-smoke-gate")).toBe("true");
    expect(localStorage.getItem("pivan.unrelated")).toBe("keep");
    settings.unmount();
    const remount = renderWithProviders(<AppSettingsModal onClose={() => {}} />, { store });
    expect(screen.getByRole("checkbox", { name: /Default QA manual smoke/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockRestartApp).not.toHaveBeenCalled();
    remount.unmount();
    const before = store.getState();
    renderWithProviders(<AboutDialog onClose={() => {}} />, { store });
    await screen.findByText("0.1.0");
    fireEvent.click(screen.getByRole("button", { name: "Copy memory export" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    const report = JSON.parse(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]);
    expect(report.schemaVersion).toBe("pivan.memory-diagnostic.v2");
    expect(report.bounds.rawPromptContentIncluded).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel restart" }));
    expect(mockRestartApp).not.toHaveBeenCalled();
    expect(mockCleanupStalePiRpcChildren).not.toHaveBeenCalled();
    expect(store.getState()).toEqual(before);
    expect(localStorage.getItem("pivan.unrelated")).toBe("keep");
  });
  it("shows exactly six effective tools and copies the displayed snapshot including failures and full paths", async () => {
    renderAboutDialog();
    const section = screen.getByRole("heading", { name: "Runtime CLI tools" }).closest("section")!;
    await waitFor(() => expect(section.querySelectorAll("dt")).toHaveLength(6));
    expect(Array.from(section.querySelectorAll("dt"), (node) => node.textContent)).toEqual(
      TOOLS.map((tool) => tool.label),
    );
    const piSection = screen.getByRole("heading", { name: "Pi runtime" }).closest("section")!;
    expect(within(piSection).queryByText("External Node")).toBeNull();
    const lines = Array.from(section.querySelectorAll("dd"), (node) => node.textContent!);
    expect(lines[0]).toContain(TOOLS[0].path);
    expect(lines[5]).toContain("unavailable");
    expect(appCssSource).toMatch(/\.about-grid dd \{[^}]*overflow-wrap: anywhere;/);
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    const copied = vi.mocked(navigator.clipboard.writeText).mock.calls[0][0];
    lines.forEach((line) => expect(copied).toContain(line));
    expect(copied).toContain("Workspace: /ws");
    expect(copied).toContain("Bundled Pi:");
  });

  it("loads inventory independently and preserves About and Close when collection fails", async () => {
    let reject!: (error: Error) => void;
    mockGetRuntimeCliTools.mockReturnValue(
      new Promise((_, rejectPromise) => {
        reject = rejectPromise;
      }),
    );
    const { onClose } = renderAboutDialog();
    await screen.findByText("0.1.0");
    expect(screen.getByText("Loading runtime CLI tools…")).toBeTruthy();
    reject(new Error("collector unavailable"));
    await screen.findByText("Runtime CLI tools unavailable: collector unavailable");
    expect(screen.getByText("0.1.0")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("Unavailable: collector unavailable"),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("renders useful app, build, workspace, and runtime details with fallbacks", async () => {
    renderAboutDialog();

    expect(screen.getByRole("dialog", { name: "Pivan" })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText("development")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("bundled")).toBeTruthy();
    expect(screen.getByText("Active source")).toBeTruthy();
    expect(screen.getByText("Bundled Pi")).toBeTruthy();
    expect(screen.getByText("External Node")).toBeTruthy();
    expect(screen.queryByText("System Pi")).toBeNull();
    expect(screen.queryByText("npm role")).toBeNull();
    expect(screen.queryByText(/npm is not required at runtime/)).toBeNull();
    expect(screen.getAllByText("/ws").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("/application support/repositories/pivan")).toBeTruthy();
    expect(screen.getByText("macos/aarch64 · pid 1234")).toBeTruthy();
  });

  it("lays out Build and Workspace as vertical About sections", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    const buildSection = screen.getByRole("heading", { name: "Build" }).closest("section");
    const workspaceSection = screen.getByRole("heading", { name: "Workspace" }).closest("section");
    const flow = buildSection?.parentElement;

    expect(flow?.classList.contains("about-build-workspace-flow")).toBe(true);
    expect(flow?.children).toHaveLength(3);
    expect(flow?.children[0]).toBe(buildSection);
    expect(flow?.children[1]).toBe(
      screen.getByRole("heading", { name: "Shortcuts" }).closest("section"),
    );
    expect(flow?.children[2]).toBe(workspaceSection);
    expect(flow?.querySelector(".about-section-grid")).toBeNull();

    const buildLabels = Array.from(buildSection?.querySelectorAll("dt") ?? []).map(
      (element) => element.textContent,
    );
    expect(buildLabels).toEqual(["Version", "Mode", "Runtime", "Commit"]);
    expect(buildSection?.querySelector(".about-build-grid .about-grid-span dt")?.textContent).toBe(
      "Commit",
    );
    expect(
      workspaceSection?.querySelectorAll(".about-workspace-grid .about-grid-span"),
    ).toHaveLength(3);
    expect(appCssSource).toMatch(/\.about-build-workspace-flow \{[\s\S]*flex-direction: column;/);
    expect(appCssSource).toMatch(
      /\.about-grid\.about-build-grid \{[\s\S]*repeat\(3, minmax\(0, 1fr\)\);/,
    );
    expect(appCssSource).not.toMatch(/\.about-section-grid/);
  });

  it("lists app-level shortcuts in one dedicated section", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByRole("heading", { name: "Shortcuts" })).toBeTruthy();
    expect(screen.getByText("⌘1")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar Tasks")).toBeTruthy();
    expect(screen.getByText("⌘2")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar Files")).toBeTruthy();
    expect(screen.getByText("⌘3")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar Diff")).toBeTruthy();
    expect(screen.getByText("⌘E")).toBeTruthy();
    expect(screen.getByText("Open Recent files")).toBeTruthy();
    expect(screen.getByText("⌘4")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar AI Sessions")).toBeTruthy();
    expect(screen.getByText("⌘5")).toBeTruthy();
    expect(screen.getByText("Open the live cockpit")).toBeTruthy();
    expect(screen.getByText("⌘6")).toBeTruthy();
    expect(screen.getByText("Open the Kanban board")).toBeTruthy();
    expect(screen.getByText("⌘⇧N")).toBeTruthy();
    expect(screen.getByText("New AI Session")).toBeTruthy();
    const shortcutKeys = Array.from(
      screen.getByLabelText("Application shortcuts").querySelectorAll("kbd"),
    ).map((element) => element.textContent);
    expect(shortcutKeys).toEqual(["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6", "⌘E", "⌘⇧N"]);
  });

  it("shows compact diagnostics by default", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText(/Build mode: development/)).toBeTruthy();
    expect(screen.getByText("No startup warnings captured")).toBeTruthy();
    expect(appCssSource).toMatch(/\.about-startup-diagnostics \{[\s\S]*max-height: 170px;/);
    expect(appCssSource).toMatch(/\.about-startup-diagnostics \{[\s\S]*overflow: auto;/);
    expect(appCssSource).toMatch(/\.about-diagnostics \{[\s\S]*max-height: 88px;/);
  });

  it("preserves unrelated historical startup warning details in diagnostics and copied summary", async () => {
    captureStartupDiagnostics({
      ready: true,
      checking: false,
      blockers: [],
      warnings: [
        {
          id: "harness-validation",
          title: "Harness validation warning",
          explanation: "Template-owned harness files differ from the app scaffold.",
          source: "prerequisite",
          status: "warning",
          command: null,
          outputSummary:
            "checked 8 template-owned harness file(s); changed: AGENTS.md; 2 workspace-side extra file(s) ignored as informational; sample: local.md",
          remediationCommand: "Update the workspace harness files from the current scaffold",
          docsUrl: "https://github.com/eye1/pivan#new-machine-install-with-pivan-workspace",
        },
      ],
    });
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText("Startup warnings captured")).toBeTruthy();
    expect(screen.getByText("Harness validation warning")).toBeTruthy();
    expect(screen.getByText("warning")).toBeTruthy();
    expect(screen.getAllByText(/changed: AGENTS\.md/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/ignored as informational/).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    const copied = String(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]);
    expect(copied).toContain("Pivan 0.1.0");
    expect(copied).toContain("Pi runtime: bundled");
    expect(copied).toContain("Bundled Pi:");
    expect(copied).toContain("Node:");
    expect(copied).not.toContain("System Pi:");
    expect(copied).not.toContain("npm role:");
    expect(copied).toContain("Startup warning: Harness validation warning [warning]");
    expect(copied).toContain("ignored as informational");
    expect(screen.getByText("Copied diagnostics")).toBeTruthy();
  });

  it("copies a bounded memory diagnostic export from the About surface", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Copy memory export" }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    const copied = JSON.parse(String(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]));
    expect(copied.schemaVersion).toBe("pivan.memory-diagnostic.v2");
    expect(copied.memory.webContentFootprint.totalKb).toBe(420_000);
    expect(JSON.stringify(copied)).not.toMatch(/rss/i);
    expect(copied.bounds.rawPromptContentIncluded).toBe(false);
    expect(copied.dom.lifecycle.piRpcSessionCount).toBe(0);
    expect(screen.getByText("Copied memory export")).toBeTruthy();
  });

  it("opens Release notes from the Links section", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.queryByRole("button", { name: "GitHub repo" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Latest release" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Overview doc" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Workspace folder" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Release notes" }));

    expect(mockOpenWorkspacePath).toHaveBeenCalledWith(
      "/application support/repositories/pivan/RELEASE_NOTES.md",
    );
  });

  it("requires a visible explicit confirmation even when the Tauri confirm polyfill is async", async () => {
    const confirmSpy = vi
      .spyOn(window, "confirm")
      .mockImplementation(() => Promise.resolve(false) as unknown as boolean);
    renderAboutDialog();
    await screen.findByText("0.1.0");
    fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));
    await screen.findByRole("alertdialog", { name: "Restart to free WebContent memory?" });
    expect(mockRestartApp).not.toHaveBeenCalled();
    expect(mockCleanupStalePiRpcChildren).not.toHaveBeenCalled();
    expect(confirmSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel restart" }));
    expect(mockRestartApp).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it("restarts Pivan to reclaim WebContent memory when state is safe and confirmed", async () => {
    mockGetMemorySnapshot.mockResolvedValue({
      ...MEMORY_SNAPSHOT,
      webContentFootprint: { count: 1, totalKb: 2_500_000, largestKb: 2_500_000 },
    });
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));

    expect(mockGetMemorySnapshot).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restart Pivan" }));
    await waitFor(() => expect(mockRestartApp).toHaveBeenCalledOnce());
  });

  it("cleans up stale Pi children only after confirmation and resnapshots before restart", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce({
        ...MEMORY_SNAPSHOT,
        directPiChildren: { count: 1, totalRssKb: 50_000, largestRssKb: 50_000 },
        processes: {
          ...MEMORY_SNAPSHOT.processes,
          directPiChildren: [
            {
              pid: 777,
              ppid: 1234,
              rssKb: 50_000,
              elapsedSeconds: 300,
              stat: "S",
              commandBasename: "node",
            },
          ],
        },
        webContentFootprint: { count: 1, totalKb: 2_500_000, largestKb: 2_500_000 },
      })
      .mockResolvedValueOnce({
        ...MEMORY_SNAPSHOT,
        webContentFootprint: { count: 1, totalKb: 2_500_000, largestKb: 2_500_000 },
      });
    mockCleanupStalePiRpcChildren.mockResolvedValue({
      inspectedPids: [777],
      candidatePids: [777],
      signaledPids: [777],
      remainingPids: [],
      beforeCount: 1,
      signaledCount: 1,
      remainingCount: 0,
    });
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));

    expect(mockCleanupStalePiRpcChildren).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Restart Pivan" }));
    await waitFor(() => expect(mockRestartApp).toHaveBeenCalledOnce());
    expect(mockCleanupStalePiRpcChildren).toHaveBeenCalledWith([777]);
  });

  it("blocks WebContent memory reclaim without stale cleanup while displayed Pi tabs exist", async () => {
    mockGetMemorySnapshot.mockResolvedValue({
      ...MEMORY_SNAPSHOT,
      directPiChildren: { count: 1, totalRssKb: 50_000, largestRssKb: 50_000 },
      webContentFootprint: { count: 1, totalKb: 2_500_000, largestKb: 2_500_000 },
    });
    renderAboutDialog((store) => {
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s7" }));
    });
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));

    fireEvent.click(screen.getByRole("button", { name: "Restart Pivan" }));
    await waitFor(() => expect(screen.getByText(/1 displayed Pi tab/)).toBeTruthy());
    expect(screen.getByText(/1 live Pi child process/)).toBeTruthy();
    expect(mockCleanupStalePiRpcChildren).not.toHaveBeenCalled();
    expect(mockRestartApp).not.toHaveBeenCalled();
  });

  it.each(["Cancel restart", "Close", "Escape", "backdrop"])(
    "does not restart after %s dismisses confirmation",
    async (action) => {
      renderAboutDialog();
      await screen.findByText("0.1.0");
      fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));
      if (action === "Escape") fireEvent.keyDown(window, { key: "Escape" });
      else if (action === "backdrop") fireEvent.click(screen.getByRole("presentation"));
      else fireEvent.click(screen.getByRole("button", { name: action }));
      expect(mockGetMemorySnapshot).not.toHaveBeenCalled();
      expect(mockCleanupStalePiRpcChildren).not.toHaveBeenCalled();
      expect(mockRestartApp).not.toHaveBeenCalled();
    },
  );

  it.each(["close", "unmount", "new session"])(
    "cancels a pending handoff on %s and reads current safety state",
    async (change) => {
      let resolve!: (snapshot: typeof MEMORY_SNAPSHOT) => void;
      mockGetMemorySnapshot.mockReturnValue(
        new Promise((done) => {
          resolve = done;
        }),
      );
      const { store, unmount } = renderAboutDialog();
      await screen.findByText("0.1.0");
      fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));
      const confirm = screen.getByRole("button", { name: "Restart Pivan" });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      expect(mockGetMemorySnapshot).toHaveBeenCalledOnce();
      if (change === "new session")
        act(() => {
          store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s7" }));
        });
      else if (change === "unmount") unmount();
      else fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await act(async () => {
        resolve(MEMORY_SNAPSHOT);
      });
      expect(mockCleanupStalePiRpcChildren).not.toHaveBeenCalled();
      expect(mockRestartApp).not.toHaveBeenCalled();
    },
  );

  it.each(["snapshot", "cleanup", "restart"])(
    "reports %s failure without silently closing",
    async (stage) => {
      if (stage === "snapshot")
        mockGetMemorySnapshot.mockRejectedValue(new Error("snapshot unavailable"));
      if (stage === "cleanup") {
        mockGetMemorySnapshot.mockResolvedValue({
          ...MEMORY_SNAPSHOT,
          directPiChildren: { count: 1 },
          processes: { ...MEMORY_SNAPSHOT.processes, directPiChildren: [{ pid: 777 }] },
        });
        mockCleanupStalePiRpcChildren.mockRejectedValue(new Error("cleanup unavailable"));
      }
      if (stage === "restart") mockRestartApp.mockRejectedValue(new Error("relaunch unavailable"));
      const { onClose } = renderAboutDialog();
      await screen.findByText("0.1.0");
      fireEvent.click(screen.getByRole("button", { name: "Free WebContent memory" }));
      fireEvent.click(screen.getByRole("button", { name: "Restart Pivan" }));
      await screen.findByText(/Memory reclaim failed: .*unavailable/);
      expect(onClose).not.toHaveBeenCalled();
      if (stage !== "restart") expect(mockRestartApp).not.toHaveBeenCalled();
    },
  );

  it("gates the reclaim button on readiness and confirmation, then enables it after cancel", async () => {
    const { unmount } = renderAboutDialog();
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Free WebContent memory",
    });
    expect(button.disabled).toBe(true);
    await screen.findByText("0.1.0");
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(button.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel restart" }));
    expect(button.disabled).toBe(false);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    unmount();
  });

  it("prioritizes reclaim status over copied diagnostics and memory export", async () => {
    renderAboutDialog((store) => {
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s7" }));
    });
    await screen.findByText("0.1.0");
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await screen.findByText("Copied diagnostics");
    fireEvent.click(screen.getByRole("button", { name: "Copy memory export" }));
    await screen.findByText("Copied memory export");
    let resolve!: (snapshot: typeof MEMORY_SNAPSHOT) => void;
    mockGetMemorySnapshot.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Free WebContent memory",
    });
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Restart Pivan" }));
    expect(screen.getByText("Checking reclaim safety…")).toHaveAttribute("role", "status");
    expect(button.disabled).toBe(true);
    await act(async () => resolve(MEMORY_SNAPSHOT));
    expect(screen.getByText(/1 displayed Pi tab/)).toHaveAttribute("role", "status");
    expect(button.disabled).toBe(false);
    expect(mockRestartApp).not.toHaveBeenCalled();
  });

  it("keeps the existing close actions in a sticky footer", () => {
    renderAboutDialog();

    const closeButton = screen.getByRole("button", { name: "Close" });
    const actionRow = closeButton.closest(".modal-actions");

    expect(actionRow).toBeTruthy();
    expect(actionRow?.classList.contains("artifact-actions")).toBe(true);
    expect(actionRow?.querySelector(".modal-actions-meta")?.textContent).toBe("");
    expect(actionRow?.querySelector("button:nth-of-type(1)")?.textContent).toBe(
      "Free WebContent memory",
    );
    expect(actionRow?.querySelector("button:nth-of-type(2)")?.textContent).toBe(
      "Copy memory export",
    );
    expect(actionRow?.querySelector("button:nth-of-type(3)")?.textContent).toBe("Copy diagnostics");
    expect(actionRow?.querySelector("button:nth-of-type(4)")).toBe(closeButton);
    expect(appCssSource).toMatch(/\.modal-actions \{[\s\S]*display: flex;/);
    expect(appCssSource).toMatch(/\.modal-actions \{[\s\S]*justify-content: flex-end;/);
    expect(appCssSource).toMatch(/\.modal-actions-meta \{[\s\S]*margin-right: auto;/);
    expect(appCssSource).toMatch(/\.about-modal \.modal-actions \{[\s\S]*position: sticky;/);
    expect(appCssSource).toMatch(/\.about-modal \.modal-actions \{[\s\S]*bottom: 0;/);
  });

  it("closes from the Close button, backdrop, and Escape", () => {
    const { onClose } = renderAboutDialog();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("presentation"));
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
