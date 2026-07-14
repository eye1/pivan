import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { AboutDialog } from "../components/AboutDialog";
import { installClipboardMock, readAppCssWithImports, renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../store/slices/workspaceSlice";
import type { AboutInfo } from "../services/about";
import { captureStartupDiagnostics } from "../lib/startupDiagnostics";

const { mockGetAboutInfo, mockOpenWorkspacePath, mockOpenUrl } = vi.hoisted(() => ({
  mockGetAboutInfo: vi.fn(),
  mockOpenWorkspacePath: vi.fn(),
  mockOpenUrl: vi.fn(),
}));

vi.mock("../services/about", () => ({
  getAboutInfo: mockGetAboutInfo,
}));

vi.mock("../services/workspace", () => ({
  openWorkspacePathInDefaultApp: mockOpenWorkspacePath,
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: mockOpenUrl,
}));

const appCssSource = readAppCssWithImports();

const ABOUT_INFO: AboutInfo = {
  appName: "Pivan",
  packageName: "pivan",
  version: "0.1.0",
  buildMode: "development",
  commitSha: null,
  workspaceRoot: "/ws",
  devInstanceId: "t196",
  devPort: "15196",
  devBridgePort: "18196",
  os: "macos",
  arch: "aarch64",
  pid: 1234,
};

function renderAboutDialog() {
  const store = createTestStore();
  store.dispatch(
    workspaceLoaded({
      root: "/ws",
      repositoriesRoot: "/application support/repositories",
      epics: [],
      repos: [
        {
          name: "repohub-gui",
          path: "/application support/repositories/repohub-gui",
          isGitRepo: true,
        },
      ],
    }),
  );
  const onClose = vi.fn();
  renderWithProviders(<AboutDialog onClose={onClose} />, { store });
  return { onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  captureStartupDiagnostics({ ready: true, checking: false, blockers: [], warnings: [] });
  mockGetAboutInfo.mockResolvedValue(ABOUT_INFO);
  installClipboardMock();
});

describe("AboutDialog", () => {
  it("renders useful app, build, workspace, and runtime details with fallbacks", async () => {
    renderAboutDialog();

    expect(screen.getByRole("dialog", { name: "Pivan" })).toBeTruthy();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText("development")).toBeTruthy();
    expect(screen.getByText("—")).toBeTruthy();
    expect(screen.getByText("/ws")).toBeTruthy();
    expect(screen.getByText("/application support/repositories/repohub-gui")).toBeTruthy();
    expect(screen.getByText("macos/aarch64 · pid 1234")).toBeTruthy();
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
    expect(screen.queryByText("⌘⇧E")).toBeNull();
    expect(
      screen.queryByText("Open Recent AI messages; press again to include thinking"),
    ).toBeNull();
    expect(screen.getByText("⌘4")).toBeTruthy();
    expect(screen.getByText("Toggle Sidebar Pi Sessions")).toBeTruthy();
    expect(screen.getByText("⌘5")).toBeTruthy();
    expect(screen.getByText("Open the live cockpit")).toBeTruthy();
    expect(screen.getByText("⌘6")).toBeTruthy();
    expect(screen.getByText("Open the Kanban board")).toBeTruthy();
    expect(screen.queryByText("⌘⇧T")).toBeNull();
    expect(screen.queryByText("Create task")).toBeNull();
    expect(screen.getByText("⌘⇧N")).toBeTruthy();
    expect(screen.getByText("New Pi Session")).toBeTruthy();
    expect(screen.getByText("⌘⇧D")).toBeTruthy();

    const shortcutKeys = Array.from(
      screen.getByLabelText("Application shortcuts").querySelectorAll("kbd"),
    ).map((element) => element.textContent);
    expect(shortcutKeys).toEqual(["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘6", "⌘E", "⌘⇧N", "⌘⇧D"]);
  });

  it("shows compact diagnostics by default without a collapse toggle", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText(/Build mode: development/)).toBeTruthy();
    expect(screen.getByText("No startup warnings captured")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "View diagnostics" })).toBeNull();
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
          docsUrl: "https://github.com/OWNER/repohub-gui#new-machine-install-with-km-repo-tasks",
        },
      ],
    });
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    expect(screen.getByText("Startup warnings captured")).toBeTruthy();
    expect(screen.getByText("Workspace template drift")).toBeTruthy();
    expect(screen.getByText("warning")).toBeTruthy();
    expect(screen.getAllByText(/changed: AGENTS\.md/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/ignored as informational/).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByRole("button", { name: "Copy diagnostics" }));

    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled());
    const copied = String(vi.mocked(navigator.clipboard.writeText).mock.calls[0][0]);
    expect(copied).toContain("Pivan 0.1.0");
    expect(copied).toContain("Startup warning: Workspace template drift [warning]");
    expect(copied).toContain("ignored as informational");
    expect(screen.getByText("Copied diagnostics")).toBeTruthy();
  });

  it("opens repo support links and local diagnostic paths", async () => {
    renderAboutDialog();
    await waitFor(() => expect(screen.getByText("0.1.0")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "GitHub repo" }));
    fireEvent.click(screen.getByRole("button", { name: "Latest release" }));
    fireEvent.click(screen.getByRole("button", { name: "Overview doc" }));
    fireEvent.click(screen.getByRole("button", { name: "Release notes" }));
    fireEvent.click(screen.getByRole("button", { name: "Workspace folder" }));

    expect(mockOpenUrl).toHaveBeenCalledWith("https://github.com/OWNER/repohub-gui");
    expect(mockOpenUrl).toHaveBeenCalledWith(
      "https://github.com/OWNER/repohub-gui/releases/latest",
    );
    expect(mockOpenWorkspacePath).toHaveBeenCalledWith(
      "/application support/repositories/repohub-gui/docs/pivan-overview.md",
    );
    expect(mockOpenWorkspacePath).toHaveBeenCalledWith(
      "/application support/repositories/repohub-gui/RELEASE_NOTES.md",
    );
    expect(mockOpenWorkspacePath).toHaveBeenCalledWith("/ws");
  });

  it("keeps the existing close actions in a sticky footer", () => {
    renderAboutDialog();

    const closeButton = screen.getByRole("button", { name: "Close" });
    const actionRow = closeButton.closest(".modal-actions");

    expect(actionRow).toBeTruthy();
    expect(actionRow?.classList.contains("artifact-actions")).toBe(true);
    expect(actionRow?.querySelector(".modal-actions-meta")?.textContent).toBe("");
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
