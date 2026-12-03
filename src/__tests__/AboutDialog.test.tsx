import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AboutDialog } from "../features/preferences/ui/AboutDialog";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { installClipboardMock, readAppCssWithImports, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { AboutInfo, RuntimeToolDiagnostic } from "../services/about";
import { captureStartupDiagnostics } from "../features/onboarding/diagnostics";
import { checkWorkspaceTemplateDrift } from "../services/workspace";
import type { WorkspaceTemplateDriftReport } from "../shared/onboarding";

const { mockGetAboutInfo, mockGetRuntimeCliTools, mockGetMemorySnapshot, mockRestartApp } =
  vi.hoisted(() => ({
    mockGetAboutInfo: vi.fn(),
    mockGetRuntimeCliTools: vi.fn(),
    mockGetMemorySnapshot: vi.fn(),
    mockRestartApp: vi.fn(),
  }));

vi.mock("../services/taskRetention", () => ({
  getCleanupPreferences: vi.fn(async () => ({
    revision: 0,
    policy: {
      worktreeSeconds: 21600,
      disposableScratchSeconds: 21600,
      evidenceScratchSeconds: 604800,
      originBranchSeconds: 604800,
    },
  })),
  saveCleanupPreferences: vi.fn(),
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
  checkWorkspaceTemplateDrift: vi.fn(async (workspaceRoot: string) => ({
    workspaceRoot,
    checkedRequiredFileCount: 18,
    missingRequiredFiles: [],
    changedRequiredFiles: [],
  })),
  getMemorySnapshot: mockGetMemorySnapshot,
  resetWorkspaceAndRestart: mockRestartApp,
  getPivanWorktreeRootInfo: vi.fn(async () => ({ root: "/fixture/worktrees" })),
}));

const appCssSource = readAppCssWithImports();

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
  uiReloadCount: 0,
  processUptimeMs: 0,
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
  mockRestartApp.mockResolvedValue(undefined);
  installClipboardMock();
});

describe("AboutDialog", () => {
  it.each([0, 2])(
    "shows the passive reload snapshot %i beside a full Commit across remounts",
    async (count) => {
      const sha = "abcdef0123456789abcdef0123456789abcdef01";
      mockGetAboutInfo.mockResolvedValue({ ...ABOUT_INFO, commitSha: sha, uiReloadCount: count });
      const first = renderAboutDialog();
      await screen.findByText(sha);
      const assertSnapshot = () => {
        const commit = screen.getByText("Commit").parentElement!;
        const reloads = screen.getByText("UI reloads").parentElement!;
        expect(commit).toHaveClass("about-build-commit");
        expect(commit.nextElementSibling).toBe(reloads);
        expect(within(reloads).getByRole("definition")).toHaveTextContent(String(count));
        expect(screen.queryByRole("button", { name: /reload|refresh/i })).toBeNull();
      };
      assertSnapshot();
      first.unmount();
      renderAboutDialog();
      await screen.findByText(sha);
      assertSnapshot();
      expect(mockGetAboutInfo).toHaveBeenCalledTimes(2);
      expect(appCssSource).toMatch(
        /\.about-build-grid \.about-build-commit \{[^}]*grid-column: 1;/,
      );
      expect(appCssSource).toMatch(
        /\.about-build-grid \.about-build-reloads \{[^}]*grid-column: 2;/,
      );
      expect(appCssSource).toMatch(
        /\.about-build-grid \.about-build-running-time \{[^}]*grid-column: 3;/,
      );
    },
  );

  it("shows Running time third in the Build row and ticks locally without extra native calls", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
      mockGetAboutInfo.mockResolvedValue({ ...ABOUT_INFO, processUptimeMs: 312_000 });
      const { unmount } = renderAboutDialog();
      await act(async () => {});
      const row = screen.getByText("Running time").parentElement!;
      expect(row).toHaveClass("about-build-running-time");
      expect(row.previousElementSibling).toBe(screen.getByText("UI reloads").parentElement);
      expect(within(row).getByRole("definition")).toHaveTextContent("5m 12s");
      act(() => vi.advanceTimersByTime(3_000));
      expect(within(row).getByRole("definition")).toHaveTextContent("5m 15s");
      focus.mockReturnValue(false);
      act(() => window.dispatchEvent(new Event("blur")));
      act(() => vi.advanceTimersByTime(7_000));
      expect(within(row).getByRole("definition")).toHaveTextContent("5m 15s");
      focus.mockReturnValue(true);
      act(() => window.dispatchEvent(new Event("focus")));
      expect(within(row).getByRole("definition")).toHaveTextContent("5m 22s");
      expect(mockGetAboutInfo).toHaveBeenCalledTimes(1);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      focus.mockRestore();
      vi.useRealTimers();
    }
  });

  it("shows a dash, not zero, when native uptime is unavailable", async () => {
    mockGetAboutInfo.mockResolvedValue({ ...ABOUT_INFO, processUptimeMs: null });
    renderAboutDialog();
    await screen.findByText("Running time");
    const row = screen.getByText("Running time").parentElement!;
    expect(within(row).getByRole("definition")).toHaveTextContent("—");
  });

  it("never invents zero while the native snapshot is pending or failed", async () => {
    let reject!: (error: Error) => void;
    mockGetAboutInfo.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    renderAboutDialog();
    const reloads = screen.getByText("UI reloads").parentElement!;
    expect(within(reloads).getByRole("definition")).toHaveTextContent("Loading…");
    await act(async () => reject(new Error("native unavailable")));
    await screen.findByText("About details unavailable: native unavailable");
    expect(within(reloads).getByRole("definition")).toHaveTextContent("Loading…");
    expect(within(reloads).queryByText("0")).toBeNull();
  });
  it("keeps template results tied to selected workspace rather than an old About snapshot", async () => {
    let finishOld!: (report: WorkspaceTemplateDriftReport) => void;
    const check = vi.mocked(checkWorkspaceTemplateDrift);
    check.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve;
        }),
    );
    const { store } = renderAboutDialog();
    await screen.findByText("0.1.0");
    expect(check).toHaveBeenLastCalledWith("/ws");
    act(() => store.dispatch(workspaceLoaded({ root: "/next", epics: [], repos: [] })));
    await waitFor(() => expect(check).toHaveBeenLastCalledWith("/next"));
    await act(async () =>
      finishOld({
        workspaceRoot: "/ws",
        checkedRequiredFileCount: 18,
        missingRequiredFiles: ["old-workspace-only.md"],
        changedRequiredFiles: [],
      }),
    );
    const template = screen.getByLabelText("Workspace template");
    expect(within(template).getByRole("status")).toHaveTextContent("Up to date");
    expect(screen.getByText("/next")).toBeInTheDocument();
    expect(screen.queryByText(/old-workspace-only/)).not.toBeInTheDocument();
    expect(mockRestartApp).not.toHaveBeenCalled();
    expect(mockGetMemorySnapshot).not.toHaveBeenCalled();
  });

  it("preserves the connected settings → remount → diagnostics → dismissal journey", async () => {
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
    await waitFor(() => expect(store.getState().uiPrefs.cleanup.applying).toBe(false));
    remount.unmount();
    const before = store.getState();
    renderWithProviders(<AboutDialog onClose={() => {}} />, { store });
    await screen.findByText("0.1.0");
    expect(screen.queryByRole("button", { name: "Copy memory export" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Free WebContent memory" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await screen.findByText("Copied diagnostics");
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
      expect.stringContaining("Pivan 0.1.0"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(mockRestartApp).not.toHaveBeenCalled();
    expect(mockGetMemorySnapshot).not.toHaveBeenCalled();
    expect(store.getState()).toEqual(before);
    expect(localStorage.getItem("pivan.unrelated")).toBe("keep");
  });
  it("shows exactly six effective tools and copies the displayed snapshot including failures and full paths", async () => {
    renderAboutDialog();
    const section = screen.getByRole("heading", { name: "Runtime CLI tools" }).closest("section")!;
    await waitFor(() => expect(section.querySelectorAll("dt")).toHaveLength(6));
    expect(Array.from(section.querySelectorAll("dt"), (node) => node.textContent)).toEqual([
      "Python",
      "Pi",
      "Git",
      "External Node",
      "npm",
      "gh",
    ]);
    expect(Array.from(section.querySelectorAll("h4"), (node) => node.textContent)).toEqual([
      "Pivan-provided",
      "Not Pivan-provided",
    ]);
    const piSection = screen.getByRole("heading", { name: "Pi runtime" }).closest("section")!;
    expect(within(piSection).queryByText("External Node")).toBeNull();
    const lines = Array.from(section.querySelectorAll("dd"), (node) => node.textContent!);
    expect(lines[3]).toContain(TOOLS[0].path);
    expect(lines[4]).toContain("not bundled with Pivan");
    expect(lines[5]).toContain("fallback, not Pivan-managed");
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
    expect(screen.getByText("/ws")).toBeTruthy();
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
    expect(buildLabels).toEqual([
      "Version",
      "Mode",
      "Runtime",
      "Commit",
      "UI reloads",
      "Running time",
    ]);
    expect(buildSection?.querySelector(".about-build-commit dd")?.textContent).toBe("—");
    expect(buildSection?.querySelector(".about-build-reloads dd")?.textContent).toBe("0");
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
    expect(screen.getByText("⌘1").closest(".about-shortcut-row")).toHaveTextContent(
      "Toggle Sidebar AI Sessions",
    );
    expect(screen.getByText("⌘2")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar Files")).toBeTruthy();
    expect(screen.getByText("⌘3")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar Diff")).toBeTruthy();
    expect(screen.getByText("⌘E")).toBeTruthy();
    expect(screen.getByText("Open Recent files")).toBeTruthy();
    expect(screen.getByText("⌘4")).toBeTruthy();
    expect(screen.getByText("⌘4").closest(".about-shortcut-row")).toHaveTextContent(
      "Toggle Sidebar Epics",
    );
    expect(screen.getByText("⌘5")).toBeTruthy();
    expect(screen.getByText("Open the live cockpit")).toBeTruthy();
    expect(screen.getByText("⌘6")).toBeTruthy();
    expect(screen.getByText("Open the Kanban board")).toBeTruthy();
    expect(screen.getByText("⌘⇧N")).toBeTruthy();
    expect(screen.getByText("New AI Session")).toBeTruthy();
    const shortcutKeys = Array.from(
      screen.getByLabelText("Application shortcuts").querySelectorAll("kbd"),
    ).map((element) => element.textContent);
    expect(shortcutKeys).toEqual(["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6", "⌘7", "⌘E", "⌘⇧N"]);
  });

  it("shows compact diagnostics by default", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText(/Build mode: development/)).toBeTruthy();
    const diagnostics = screen.getByRole("heading", { name: "Diagnostics" }).closest("section");
    expect(diagnostics).toContainElement(screen.getByRole("group", { name: "Web Inspector" }));
    expect(diagnostics).toContainElement(
      screen.getByRole("heading", { level: 4, name: "Web Inspector memory capture" }),
    );
    expect(screen.queryByText("No startup warnings")).toBeNull();
    expect(screen.queryByLabelText("Startup diagnostics")).toBeNull();
    expect(screen.queryByText(/Warning-only readiness findings/)).toBeNull();
    expect(screen.queryByText("Inspection disabled.")).toBeNull();
    expect(screen.getByRole("button", { name: "Enable Web Inspector" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        expect.stringContaining("Startup warnings: none captured"),
      ),
    );
    expect(appCssSource).toMatch(/\.about-startup-diagnostics \{[\s\S]*max-height: 170px;/);
    expect(appCssSource).toMatch(/\.about-startup-diagnostics \{[\s\S]*overflow: auto;/);
    expect(appCssSource).toMatch(/\.about-diagnostics \{[\s\S]*max-height: 88px;/);
  });

  it("shows persisted startup warning details in diagnostics and copied summary", async () => {
    captureStartupDiagnostics({
      ready: true,
      checking: false,
      blockers: [],
      warnings: [
        {
          id: "workspace-template",
          title: "Workspace template drift",
          explanation: "Template-owned harness files differ from the app scaffold.",
          source: "prerequisite",
          status: "warning",
          command: null,
          outputSummary:
            "checked 8 template-owned harness file(s); changed: AGENTS.md; 2 workspace-side extra file(s) ignored as informational; sample: local.md",
          remediationCommand: "Update the workspace harness files from the current scaffold",
          docsUrl: "https://github.com/codexa-bh/pivan#new-machine-install-with-pivan-workspace",
        },
      ],
    });
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText("1 startup warning")).toBeInTheDocument();
    expect(screen.getByText("Startup warnings captured")).toBeTruthy();
    expect(screen.getByText("Workspace template drift")).toBeTruthy();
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
    expect(copied).toContain("Startup warning: Workspace template drift [warning]");
    expect(copied).toContain("ignored as informational");
    expect(screen.getByText("Copied diagnostics")).toBeTruthy();
  });

  it("shows plural metadata and every meaningful warning", async () => {
    captureStartupDiagnostics({
      ready: true,
      checking: false,
      blockers: [],
      warnings: ["first", "second"].map((id) => ({
        id,
        title: `${id} warning`,
        explanation: `${id} actionable explanation`,
        source: "prerequisite" as const,
        status: "warning" as const,
        command: null,
        outputSummary: null,
        remediationCommand: null,
        docsUrl: null,
      })),
    });
    renderAboutDialog();
    await screen.findByText("0.1.0");
    expect(screen.getByText("2 startup warnings")).toBeInTheDocument();
    const warnings = screen.getByLabelText("Startup diagnostics");
    expect(warnings.querySelectorAll("article")).toHaveLength(2);
    expect(warnings).toHaveTextContent("first actionable explanation");
    expect(warnings).toHaveTextContent("second actionable explanation");
  });

  it.each(["loaded Pivan repository", "no selected Pivan repository"])(
    "removes the About links section with a %s",
    async (scenario) => {
      renderAboutDialog((store) => {
        if (scenario === "no selected Pivan repository") {
          store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
        }
      });
      await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

      expect(screen.queryByRole("button", { name: "GitHub repo" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Latest release" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Overview doc" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Workspace folder" })).not.toBeInTheDocument();
      expect(screen.queryByRole("heading", { name: "Links" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Release notes" })).not.toBeInTheDocument();
      expect(document.querySelector('[aria-labelledby="about-links-title"]')).toBeNull();
      expect(screen.getByRole("heading", { name: "Runtime CLI tools" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Diagnostics" })).toBeInTheDocument();
    },
  );

  it.each(["Close", "Escape", "backdrop"])(
    "keeps removed actions absent through %s dismissal and remount without collecting memory or mutating state",
    async (action) => {
      const { store, onClose, unmount } = renderAboutDialog();
      const before = store.getState();
      await screen.findByText("0.1.0");
      expect(
        screen.queryByRole("button", {
          name: /Free WebContent memory|Copy memory export|Restart Pivan/,
        }),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Enable Web Inspector" })).toBeInTheDocument();
      if (action === "Escape") fireEvent.keyDown(window, { key: "Escape" });
      else if (action === "backdrop") fireEvent.click(screen.getByRole("presentation"));
      else fireEvent.click(screen.getByRole("button", { name: action }));
      expect(onClose).toHaveBeenCalledOnce();
      unmount();
      renderWithProviders(<AboutDialog onClose={onClose} />, { store });
      await screen.findByText("0.1.0");
      expect(
        screen.queryByText(/reclaim|Copied memory export|Memory export failed/i),
      ).not.toBeInTheDocument();
      expect(mockGetMemorySnapshot).not.toHaveBeenCalled();
      expect(mockRestartApp).not.toHaveBeenCalled();
      expect(store.getState()).toEqual(before);
    },
  );

  it.each(["clipboard unavailable", "clipboard rejected", "About unavailable"])(
    "reports ordinary diagnostics failure and still dismisses when %s",
    async (failure) => {
      if (failure === "clipboard unavailable")
        Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
      if (failure === "clipboard rejected")
        vi.mocked(navigator.clipboard.writeText).mockRejectedValue(new Error("denied"));
      if (failure === "About unavailable")
        mockGetAboutInfo.mockRejectedValue(new Error("details unavailable"));
      const { onClose } = renderAboutDialog();
      if (failure === "About unavailable") {
        await screen.findByText("About details unavailable: details unavailable");
        expect(screen.getByRole("button", { name: "Copy diagnostics" })).toBeDisabled();
      } else {
        await screen.findByText("0.1.0");
        fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));
        await screen.findByText("Copy failed");
      }
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledOnce();
      expect(mockGetMemorySnapshot).not.toHaveBeenCalled();
      expect(mockRestartApp).not.toHaveBeenCalled();
    },
  );

  it("keeps the existing close actions in a sticky footer", () => {
    renderAboutDialog();

    const closeButton = screen.getByRole("button", { name: "Close" });
    const actionRow = closeButton.closest(".modal-actions");

    expect(actionRow).toBeTruthy();
    expect(actionRow?.classList.contains("artifact-actions")).toBe(true);
    expect(actionRow?.querySelector(".modal-actions-meta")?.textContent).toBe("");
    expect(actionRow?.querySelectorAll("button")).toHaveLength(2);
    expect(actionRow?.querySelector("button:nth-of-type(1)")?.textContent).toBe("Copy diagnostics");
    expect(actionRow?.querySelector("button:nth-of-type(2)")).toBe(closeButton);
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
