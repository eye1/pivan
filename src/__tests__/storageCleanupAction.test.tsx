import { readFileSync } from "node:fs";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { buildStorageCleanupPrompt } from "../features/workspace/model/storageCleanupPrompt";
import { storageUsageReceived, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { StorageUsageFooter } from "../features/workspace/ui/StorageUsageFooter";
import { readBundledPromptTemplate, type BundledPromptTemplate } from "../services/promptTemplates";
import type { StorageUsageSnapshot } from "../services/storageUsage";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";
import { renderWithProviders } from "./test-utils";

vi.mock("../services/promptTemplates", () => ({ readBundledPromptTemplate: vi.fn() }));
vi.mock("../features/session-interaction/hooks/useModelChoices", () => ({
  useModelChoices: () => ({
    models: [{ provider: "fixture", id: "model", thinkingLevels: ["off", "high"] }],
    loading: false,
  }),
}));

const workspaceRoot = "/fixture/a";
const repositoriesRoot = "/fixture/repos";
const template: BundledPromptTemplate = {
  id: "storage-cleanup",
  relativePath: "harness-prompts/storage-cleanup.md",
  path: "pivan-bundled://harness-prompts/storage-cleanup.md",
  content: readFileSync("src-tauri/harness-prompts/storage-cleanup.md", "utf8"),
};
const role =
  "You are a dedicated Pivan storage cleanup session launched from the Storage widget wrench.";
const read = vi.mocked(readBundledPromptTemplate);
const observed = { allocatedBytes: 0, status: "complete", issues: 0 } as const;
const partial = { allocatedBytes: 2048, status: "partial", issues: 1 } as const;
const snapshot: StorageUsageSnapshot = {
  workspaceRoot,
  generation: 1,
  observedAt: 1,
  refreshing: false,
  stale: false,
  durationMs: 1,
  scratchDefinition: "physical-v1",
  error: null,
  categories: [
    observed,
    partial,
    { ...observed, allocatedBytes: 500 },
    observed,
    observed,
    observed,
    { ...observed, allocatedBytes: 8192 },
  ],
};

function promptCategories(prompt: string) {
  return JSON.parse(prompt.split("Storage snapshot: ")[1].trim());
}

function setup(canOpenPiSession = true) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: workspaceRoot, repositoriesRoot })));
  const { value } = createPiSessionShellMock({ canOpenPiSession, openPiSession: () => "cleanup" });
  const view = renderWithProviders(
    <PiSessionShellContext.Provider value={value}>
      <StorageUsageFooter />
    </PiSessionShellContext.Provider>,
    { store },
  );
  const wrench = screen.getByRole("button", { name: "Find storage to clean up" });
  const dialog = () => screen.getByRole("dialog", { name: "Clean up storage" });
  const start = () => within(dialog()).getByRole("button", { name: "Start session" });
  const cancel = () => within(dialog()).getByRole("button", { name: "Cancel" });
  return { ...view, store, wrench, start, cancel, open: value.openPiSession };
}

function deferTemplate() {
  let resolve!: (value: BundledPromptTemplate) => void;
  read.mockReturnValueOnce(new Promise<BundledPromptTemplate>((done) => (resolve = done)));
  return () => act(async () => resolve(template));
}

beforeEach(() => {
  read.mockReset().mockResolvedValue(template);
});

describe("storage cleanup prompt", () => {
  it("renders literal context and measured categories without passing Task files or System temp", () => {
    const root = '/fixture/"line\n{{notASecondPass}}';
    const prompt = buildStorageCleanupPrompt(template, {
      workspaceRoot: root,
      repositoriesRoot,
      snapshot: { ...snapshot, workspaceRoot: root },
    });
    expect(prompt.split("\n")[0]).toBe(role);
    expect(prompt).toContain(`Workspace root: ${JSON.stringify(root)}\n`);
    expect(prompt).toContain(`Repositories root: "${repositoriesRoot}"`);
    expect(promptCategories(prompt)).toEqual([
      { label: "Main repos", bytes: 0, status: "complete" },
      { label: "Worktrees", bytes: 2048, status: "partial" },
      { label: "Artifacts", bytes: 0, status: "complete" },
      { label: "Disposable scratches", bytes: 0, status: "complete" },
      { label: "Other scratches", bytes: 0, status: "complete" },
    ]);
  });

  it.each([null, { ...snapshot, workspaceRoot: "/fixture/foreign" }])(
    "treats a missing or foreign observation as unknown",
    (snapshot) => {
      const prompt = buildStorageCleanupPrompt(template, { workspaceRoot, snapshot });
      expect(prompt).toContain('Repositories root: "unknown"');
      expect(promptCategories(prompt)).toHaveLength(5);
      for (const row of promptCategories(prompt)) {
        expect(row).toMatchObject({ bytes: null, status: "unavailable" });
      }
    },
  );
});

describe("Storage wrench", () => {
  it("is disabled with an accessible reason when sessions are unavailable", () => {
    const { wrench, open } = setup(false);
    expect(wrench).toBeDisabled();
    expect(wrench).toHaveAccessibleDescription("AI sessions are unavailable in this workspace.");
    fireEvent.click(wrench);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
  });

  it("confirms once, samples the latest snapshot, and passes the chosen overrides", async () => {
    const { wrench, start, open, store } = setup();
    expect(wrench).toBeEnabled();
    expect(wrench).toHaveAttribute("title", "Find storage to clean up");
    fireEvent.click(wrench);
    expect(read).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    act(() => store.dispatch(storageUsageReceived({ root: workspaceRoot, snapshot, error: null })));
    expect(wrench).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Choose session model" })).getByText(
        "fixture/model",
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Choose thinking override" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Choose session thinking" })).getByText("high"),
    );
    const finish = deferTemplate();
    const button = start();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(read).toHaveBeenCalledExactlyOnceWith("storage-cleanup");
    expect(open).not.toHaveBeenCalled();
    await finish();
    expect(open).toHaveBeenCalledExactlyOnceWith({
      showCockpit: true,
      label: "Clean up storage",
      sessionName: "Clean up storage",
      shellContext: null,
      initialPrompt: buildStorageCleanupPrompt(template, {
        workspaceRoot,
        repositoriesRoot,
        snapshot,
      }),
      overrides: { model: { provider: "fixture", id: "model" }, thinkingLevel: "high" },
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("discards Cancel and resets choices even if an old load completes later", async () => {
    const { wrench, start, cancel, open } = setup();
    fireEvent.click(wrench);
    fireEvent.click(cancel());
    expect(read).not.toHaveBeenCalled();
    fireEvent.click(wrench);
    fireEvent.click(screen.getByRole("button", { name: "Choose model override" }));
    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Choose session model" })).getByText(
        "fixture/model",
      ),
    );
    const finish = deferTemplate();
    fireEvent.click(start());
    fireEvent.click(cancel());
    fireEvent.click(wrench);
    expect(screen.getByRole("button", { name: "Choose model override" })).toHaveTextContent(
      "Use Pi default/configured model",
    );
    await finish();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(start());
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(open.mock.calls[0][0]?.overrides).toBeUndefined();
  });

  it.each([false, true])("refuses a stale workspace (switched during IO=%s)", async (duringIo) => {
    const { wrench, start, open, store } = setup();
    fireEvent.click(wrench);
    const finish = duringIo ? deferTemplate() : null;
    if (duringIo) fireEvent.click(start());
    act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture/b" }))));
    if (finish) await finish();
    else fireEvent.click(start());
    expect(read).toHaveBeenCalledTimes(duringIo ? 1 : 0);
    expect(await screen.findByRole("alert")).toHaveTextContent("The workspace changed");
    expect(store.getState().uiPrefs.workspaceError).toContain("The workspace changed");
    expect(open).not.toHaveBeenCalled();
  });

  it("suppresses a late template result after unmount", async () => {
    const { wrench, start, open, unmount } = setup();
    fireEvent.click(wrench);
    const finish = deferTemplate();
    fireEvent.click(start());
    unmount();
    await finish();
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
