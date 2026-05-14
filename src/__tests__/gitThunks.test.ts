import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { gitSlice } from "../store/slices/gitSlice";
import { tabsSlice } from "../store/slices/tabsSlice";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { loadAllGitStatus, commitAndPushRepo } from "../store/thunks/gitThunks";

const { mockListAllGitChanges, mockReadGitHeadFile, mockCommitAndPushAll, mockReadWorkspaceFile } =
  vi.hoisted(() => ({
    mockListAllGitChanges: vi.fn(),
    mockReadGitHeadFile: vi.fn(),
    mockCommitAndPushAll: vi.fn(),
    mockReadWorkspaceFile: vi.fn(),
  }));

vi.mock("../services/git", () => ({
  listAllGitChanges: () => mockListAllGitChanges(),
  readGitHeadFile: (path: string) => mockReadGitHeadFile(path),
  commitAndPushAll: (path: string, message?: string) => mockCommitAndPushAll(path, message),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: (path: string) => mockReadWorkspaceFile(path),
}));

function createStore() {
  const store = configureStore({
    reducer: {
      git: gitSlice.reducer,
      tabs: tabsSlice.reducer,
      workspace: workspaceSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
  });

  store.dispatch(
    workspaceLoaded({
      root: "/ws",
      epics: [],
      repos: [],
    }),
  );

  return store;
}

describe("gitThunks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("loadAllGitStatus stores grouped repo status and selects the first changed file", async () => {
    mockListAllGitChanges.mockResolvedValue([
      {
        repoRoot: "/ws",
        branch: "main",
        files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
      },
      {
        repoRoot: "/ws/repos/km-payment",
        branch: "dev",
        files: [
          {
            path: "/ws/repos/km-payment/src/main.ts",
            repoRelativePath: "km-payment/src/main.ts",
            status: "??",
          },
        ],
      },
    ]);

    const store = createStore();
    await store.dispatch(loadAllGitStatus());

    const state = store.getState();
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(1);
    expect(state.git.allReposGitStatus).toHaveLength(2);
    expect(state.git.selectedDiffPath).toBe("/ws/README.md");
    expect(state.git.isLoadingAllReposGitStatus).toBe(false);
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("background loadAllGitStatus does not set isLoadingAllReposGitStatus", async () => {
    mockListAllGitChanges.mockResolvedValue([]);
    const store = createStore();
    // Intercept intermediate state mid-thunk to confirm loading flag never toggled.
    let loadingDuringFetch = false;
    const orig = mockListAllGitChanges.getMockImplementation()!;
    mockListAllGitChanges.mockImplementation(async () => {
      loadingDuringFetch = store.getState().git.isLoadingAllReposGitStatus;
      return orig();
    });
    await store.dispatch(loadAllGitStatus({ background: true }));
    expect(loadingDuringFetch).toBe(false);
    expect(store.getState().git.isLoadingAllReposGitStatus).toBe(false);
  });

  it("loadAllGitStatus surfaces a workspace error on failure", async () => {
    mockListAllGitChanges.mockRejectedValue(new Error("scan failed"));

    const store = createStore();
    await store.dispatch(loadAllGitStatus());

    const state = store.getState();
    expect(state.git.isLoadingAllReposGitStatus).toBe(false);
    expect(state.uiPrefs.workspaceError).toContain("load all git status");
  });

  it("commitAndPushRepo refreshes all-repo status and diff content", async () => {
    mockCommitAndPushAll.mockResolvedValue("Committed and pushed abc123");
    mockListAllGitChanges
      .mockResolvedValueOnce([
        {
          repoRoot: "/ws",
          branch: "main",
          files: [{ path: "/ws/README.md", repoRelativePath: "README.md", status: "M" }],
        },
      ])
      .mockResolvedValueOnce([
        {
          repoRoot: "/ws/repos/km-payment",
          branch: "dev",
          files: [
            {
              path: "/ws/repos/km-payment/src/main.ts",
              repoRelativePath: "km-payment/src/main.ts",
              status: "M",
            },
          ],
        },
      ]);
    mockReadGitHeadFile.mockResolvedValue("old content");
    mockReadWorkspaceFile.mockResolvedValue("new content");

    const store = createStore();
    await store.dispatch(loadAllGitStatus());
    const result = await store.dispatch(commitAndPushRepo("/ws"));

    expect(result.type).toBe("git/commitAndPushRepo/fulfilled");
    expect(mockCommitAndPushAll).toHaveBeenCalledWith(
      "/ws",
      "wip: commit all uncommitted files",
    );
    expect(mockListAllGitChanges).toHaveBeenCalledTimes(2);
    expect(mockReadGitHeadFile).toHaveBeenCalledWith("/ws/repos/km-payment/src/main.ts");
    expect(mockReadWorkspaceFile).toHaveBeenCalledWith("/ws/repos/km-payment/src/main.ts");

    const state = store.getState();
    expect(state.git.selectedDiffPath).toBe("/ws/repos/km-payment/src/main.ts");
    expect(state.git.diffOriginalContent).toBe("old content");
    expect(state.git.diffModifiedContent).toBe("new content");
  });
});
