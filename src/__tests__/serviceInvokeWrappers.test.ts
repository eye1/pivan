import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listAllGitChanges,
  readGitHeadFile,
  resolveGitHubUrl,
  commitAndPushAll,
} from "../services/git";
import {
  createTerminalSession,
  terminalWrite,
  resizeTerminalSession,
  closeTerminalSession,
} from "../services/terminal";
import {
  scanCurrentWorkspace,
  readWorkspaceDirectory,
  searchWorkspaceFiles,
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  openWorkspacePathInDefaultApp,
  readWorkspaceFile,
  readWorkspaceAssetDataUrl,
  writeWorkspaceFile,
} from "../services/workspace";
import { startDictation, stopDictation } from "../services/dictation";
import {
  piRpcStartSession,
  piRpcSendInput,
  piRpcSendAnswer,
  piRpcSendAbort,
  piRpcSendRaw,
  piRpcCloseSession,
} from "../services/piRpc";

const { mockInvoke } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe("service invoke wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("calls git commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce([{ repoRoot: "/repo", branch: "main", files: [] }]);
    mockInvoke.mockResolvedValueOnce("head");
    mockInvoke.mockResolvedValueOnce("https://github.com/org/repo");
    mockInvoke.mockResolvedValueOnce("done");

    await expect(listAllGitChanges()).resolves.toEqual([
      { repoRoot: "/repo", branch: "main", files: [] },
    ]);
    await expect(readGitHeadFile("/repo/file.ts")).resolves.toBe("head");
    await expect(resolveGitHubUrl("/repo/file.ts")).resolves.toBe("https://github.com/org/repo");
    await expect(commitAndPushAll("/repo", "message")).resolves.toBe("done");

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "list_all_git_changes");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "read_git_head_file", { path: "/repo/file.ts" });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "resolve_git_hub_url", { path: "/repo/file.ts" });
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "commit_and_push_all", {
      path: "/repo",
      message: "message",
    });
  });

  it("calls terminal commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce({ id: 7, cwd: "/ws", shell: "/bin/zsh" });
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);

    await expect(createTerminalSession("/ws")).resolves.toEqual({
      id: 7,
      cwd: "/ws",
      shell: "/bin/zsh",
    });
    await expect(terminalWrite(7, "ls\n")).resolves.toBeUndefined();
    await expect(resizeTerminalSession(7, 120, 40)).resolves.toBeUndefined();
    await expect(closeTerminalSession(7)).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "create_terminal_session", { cwd: "/ws" });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "terminal_write", { sessionId: 7, data: "ls\n" });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "resize_terminal_session", {
      sessionId: 7,
      cols: 120,
      rows: 40,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "close_terminal_session", { sessionId: 7 });
  });

  it("calls workspace commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce({ root: "/ws", epics: [], repos: [] });
    mockInvoke.mockResolvedValueOnce([
      { name: "epics", path: "/ws/epics", isDirectory: true, isFile: false },
    ]);
    mockInvoke.mockResolvedValueOnce([
      { name: "README.md", path: "/ws/README.md", relativePath: "README.md" },
    ]);
    mockInvoke.mockResolvedValueOnce("/ws/new-dir");
    mockInvoke.mockResolvedValueOnce("/ws/new-file.md");
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce("# hello");
    mockInvoke.mockResolvedValueOnce("data:image/png;base64,abc");
    mockInvoke.mockResolvedValueOnce(undefined);

    await expect(scanCurrentWorkspace()).resolves.toEqual({ root: "/ws", epics: [], repos: [] });
    await expect(readWorkspaceDirectory("/ws")).resolves.toEqual([
      { name: "epics", path: "/ws/epics", isDirectory: true, isFile: false },
    ]);
    await expect(searchWorkspaceFiles("readme", 5)).resolves.toEqual([
      { name: "README.md", path: "/ws/README.md", relativePath: "README.md" },
    ]);
    await expect(createWorkspaceDirectory("/ws", "new-dir")).resolves.toBe("/ws/new-dir");
    await expect(createWorkspaceFile("/ws", "new-file.md", "body")).resolves.toBe(
      "/ws/new-file.md",
    );
    await expect(deleteWorkspaceEntry("/ws/old.md")).resolves.toBeUndefined();
    await expect(openWorkspacePathInDefaultApp("/ws/README.md")).resolves.toBeUndefined();
    await expect(readWorkspaceFile("/ws/README.md")).resolves.toBe("# hello");
    await expect(readWorkspaceAssetDataUrl("/ws/logo.png")).resolves.toBe(
      "data:image/png;base64,abc",
    );
    await expect(writeWorkspaceFile("/ws/README.md", "updated")).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "scan_current_workspace");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "read_workspace_directory", { path: "/ws" });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "search_workspace_files", {
      query: "readme",
      limit: 5,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "create_workspace_directory", {
      parentPath: "/ws",
      name: "new-dir",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(5, "create_workspace_file", {
      parentPath: "/ws",
      name: "new-file.md",
      content: "body",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(6, "delete_workspace_entry", { path: "/ws/old.md" });
    expect(mockInvoke).toHaveBeenNthCalledWith(7, "open_workspace_path_in_default_app", {
      path: "/ws/README.md",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(8, "read_workspace_file", { path: "/ws/README.md" });
    expect(mockInvoke).toHaveBeenNthCalledWith(9, "read_workspace_asset_data_url", {
      path: "/ws/logo.png",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(10, "write_workspace_file", {
      path: "/ws/README.md",
      content: "updated",
    });
  });

  it("calls dictation commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);

    await expect(startDictation()).resolves.toBeUndefined();
    await expect(stopDictation()).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "start_dictation");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "stop_dictation");
  });

  it("calls pi-rpc commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce(3);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);

    await expect(piRpcStartSession("sid-1", "hello")).resolves.toBe(3);
    await expect(piRpcSendInput("sid-1", "message")).resolves.toBeUndefined();
    await expect(piRpcSendAnswer("sid-1", "q-1", "yes")).resolves.toBeUndefined();
    await expect(piRpcSendAbort("sid-1")).resolves.toBeUndefined();
    await expect(piRpcSendRaw("sid-1", '{"type":"get_state"}')).resolves.toBeUndefined();
    await expect(piRpcCloseSession("sid-1")).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "pi_rpc_start_session", {
      sessionId: "sid-1",
      sessionPrompt: "hello",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "pi_rpc_send_input", {
      sessionId: "sid-1",
      message: "message",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "pi_rpc_send_answer", {
      sessionId: "sid-1",
      questionId: "q-1",
      value: "yes",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "pi_rpc_send_abort", { sessionId: "sid-1" });
    expect(mockInvoke).toHaveBeenNthCalledWith(5, "pi_rpc_send_raw", {
      sessionId: "sid-1",
      json: '{"type":"get_state"}',
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(6, "pi_rpc_close_session", { sessionId: "sid-1" });
  });

  it("normalizes missing pi-rpc session prompt to null", async () => {
    mockInvoke.mockResolvedValueOnce(9);

    await expect(piRpcStartSession("sid-2")).resolves.toBe(9);

    expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_start_session", {
      sessionId: "sid-2",
      sessionPrompt: null,
    });
  });
});
