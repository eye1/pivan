import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupNative } from "../features/onboarding/adapters/setupNative";
import { createSetupWorkflow } from "../features/onboarding/application/setupWorkflow";
import { evaluateWorkspaceActionGate } from "../features/onboarding/domain/workspaceActionGate";
import {
  listAllGitChanges,
  readGitHeadFile,
  readGitWorkingTreeFile,
  readGitImage,
  resolveGitHubUrl,
  commitAndPushAll,
  commitAndPushSelected,
  syncWorkspaceOnPiStart,
  syncWorkspaceOnPiTurnDone,
  syncWorkspaceHarnessChanges,
  getWorkspaceGitBackground,
  subscribeWorkspaceGitBackground,
} from "../services/git";
import {
  getMemorySnapshot,
  scanCurrentWorkspace,
  getWorkspaceSetupState,
  validateWorkspaceRoot,
  pickWorkspaceRoot,
  pickDirectory,
  selectWorkspaceRoot,
  resetWorkspaceAndRestart,
  prepareWorkspaceClone,
  cloneWorkspace,
  prepareWorkspaceScaffold,
  createWorkspaceScaffold,
  runPrerequisiteChecks,
  checkWorkspaceTemplateDrift,
  readWorkspaceDirectory,
  workspaceDirectoryMissing,
  searchWorkspaceFiles,
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  openWorkspacePathInDefaultApp,
  readWorkspaceFile,
  readWorkspaceAssetDataUrl,
  listTaskScreenshots,
  readTaskScreenshot,
  writeWorkspaceFile,
} from "../services/workspace";
import { sourceDirectoryMissing } from "../services/sourceBrowser";
import { runPiReadinessCheck } from "../services/piReadiness";
import {
  piRpcStartSession,
  piRpcBuildKanbanSessionPath,
  piRpcGetAvailableModelsSnapshot,
  piRpcGetSettingsSnapshot,
  piRpcGetConfigControls,
  piRpcSetConfigControl,
  piRpcCreateTempImageAttachment,
  piRpcDeleteTempImageAttachment,
  piRpcSendInput,
  piRpcSendAnswer,
  piRpcSendAbort,
  piRpcSendRaw,
  piRpcCloseSession,
  piRpcUpdateSessionShellContext,
} from "../services/piRpc";

const { mockInvoke, mockDialogOpen, mockListen } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockDialogOpen: vi.fn(),
  mockListen: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: (...args: unknown[]) => mockDialogOpen(...args),
}));

describe("service invoke wrappers", () => {
  it("observes directory absence with exact root/checkout identity and preserves refusal", async () => {
    const root = "/fixture with spaces";
    const path = `${root}/artifacts/E0005/T1467`;
    mockInvoke
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce("denied");
    await expect(workspaceDirectoryMissing(root, path)).resolves.toBe(true);
    expect(mockInvoke).toHaveBeenNthCalledWith(1, "workspace_directory_missing", {
      workspaceRoot: root,
      path,
    });
    await expect(sourceDirectoryMissing(path)).resolves.toBe(false);
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "source_browser", {
      request: { operation: "directoryMissing", checkout: path },
    });
    await expect(workspaceDirectoryMissing(root, path)).rejects.toBe("denied");
  });
  it("reads and subscribes to native Git snapshots without mutation and disposes once", async () => {
    const value = {
      workspaceRoot: "/ws",
      generation: 1,
      revision: 1,
      sequence: 2,
      enabled: true,
      running: false,
      lastAttemptAt: null,
      refreshOpportunity: 0,
      outcome: null,
    };
    mockInvoke.mockResolvedValueOnce(value);
    expect(await getWorkspaceGitBackground()).toEqual(value);
    expect(mockInvoke).toHaveBeenCalledExactlyOnceWith("get_workspace_git_background");
    const receive = vi.fn();
    const unlisten = vi.fn();
    mockListen.mockResolvedValueOnce(unlisten);
    const stop = await subscribeWorkspaceGitBackground(receive);
    const callback = mockListen.mock.calls[0][1];
    callback({ payload: value });
    expect(receive).toHaveBeenCalledExactlyOnceWith(value);
    stop();
    stop();
    callback({ payload: value });
    expect(receive).toHaveBeenCalledTimes(1);
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });
  it("reads/writes only typed global controls without a session and surfaces malformed replies", async () => {
    const snapshot = {
      settings: {
        compactionEnabled: true,
        retryEnabled: false,
        hideThinking: true,
        enableSkillCommands: true,
        autoResizeImages: true,
        blockImages: false,
      },
    };
    mockInvoke.mockResolvedValueOnce(snapshot).mockResolvedValueOnce(snapshot);
    expect(await piRpcGetConfigControls()).toEqual(snapshot);
    expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_get_settings_snapshot");
    expect(await piRpcSetConfigControl("retryEnabled", false)).toEqual(snapshot);
    expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_set_config_control", {
      key: "retryEnabled",
      value: false,
    });
    mockInvoke.mockResolvedValueOnce({ settings: { thinkingLevel: "high" } });
    await expect(piRpcGetConfigControls()).rejects.toThrow("invalid");
  });
  it("serializes narrow task screenshot identity and selected-image version", async () => {
    const root = "/workspace Ü with spaces";
    const task = `${root}/epics/E0005-test/T1180-test`;
    mockInvoke.mockResolvedValueOnce([]).mockResolvedValueOnce("data:image/png;base64,proof");
    expect(await listTaskScreenshots(root, task)).toEqual([]);
    expect(mockInvoke).toHaveBeenCalledWith("list_task_screenshots", {
      workspaceRoot: root,
      taskPath: task,
    });
    expect(await readTaskScreenshot(root, task, "image Ü.png", "version")).toContain("image/png");
    expect(mockInvoke).toHaveBeenCalledWith("read_task_screenshot", {
      workspaceRoot: root,
      taskPath: task,
      name: "image Ü.png",
      version: "version",
    });
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("checks only the requested workspace through the read-only template command", async () => {
    const report = {
      workspaceRoot: "/fixture with spaces",
      checkedRequiredFileCount: 18,
      missingRequiredFiles: [],
      changedRequiredFiles: [],
    };
    mockInvoke.mockResolvedValueOnce(report).mockRejectedValueOnce(new Error("unavailable"));
    await expect(checkWorkspaceTemplateDrift(report.workspaceRoot)).resolves.toEqual(report);
    expect(mockInvoke).toHaveBeenCalledWith("check_workspace_template_drift", {
      workspacePath: report.workspaceRoot,
    });
    await expect(checkWorkspaceTemplateDrift(report.workspaceRoot)).rejects.toThrow("unavailable");
    expect(mockInvoke).toHaveBeenCalledTimes(2);
  });

  it("preserves onboarding review/confirm payloads through the real capability adapter", async () => {
    const path = "/fixture with spaces/workspace";
    const remote = "https://host/team/workspace.git";
    const plan = {
      targetPath: path,
      remote,
      parentPath: "/fixture with spaces",
      command: ["git", "clone", remote, path],
      canClone: true,
      targetExists: false,
      errors: [],
    };
    const workspace = { root: path, epics: [], repos: [] };
    const validation = { path, valid: true, markers: [], errors: [] };
    const setupState = {
      hasWorkspace: true,
      workspaceRoot: path,
      validation,
      recommendedPath: path,
      cloneRemote: remote,
      cloneCommand: plan.command,
    };
    mockInvoke
      .mockResolvedValueOnce(plan)
      .mockResolvedValueOnce({ targetPath: path, selected: true, validation, workspace })
      .mockResolvedValueOnce(setupState);
    const workflow = createSetupWorkflow(setupNative);
    const review = await workflow.prepareClone(path, remote);
    expect(
      await workflow.confirmClone(
        review,
        evaluateWorkspaceActionGate({ checks: [], setupLog: [] }, false),
      ),
    ).toEqual({ kind: "connected", summary: workspace, setupState });
    expect(mockInvoke.mock.calls).toEqual([
      ["prepare_workspace_clone", { targetPath: path, remote }],
      ["clone_workspace", { targetPath: path, remote, confirmed: true }],
      ["get_workspace_setup_state"],
    ]);
  });

  const request = { workspaceRoot: "/repo", enabled: true, revision: 1 };
  it("calls git commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce([{ repoRoot: "/repo", branch: "main", files: [] }]);
    mockInvoke.mockResolvedValueOnce("head");
    mockInvoke.mockResolvedValueOnce("https://github.com/org/repo");
    mockInvoke.mockResolvedValueOnce("done");
    mockInvoke.mockResolvedValueOnce("selected done");
    mockInvoke.mockResolvedValueOnce("pulled");
    mockInvoke.mockResolvedValueOnce("synced");
    mockInvoke.mockResolvedValueOnce("cleaned");

    await expect(listAllGitChanges()).resolves.toEqual([
      { repoRoot: "/repo", branch: "main", files: [] },
    ]);
    await expect(readGitHeadFile("/repo/file.ts")).resolves.toBe("head");
    await expect(resolveGitHubUrl("/repo/file.ts")).resolves.toBe("https://github.com/org/repo");
    await expect(commitAndPushAll("/repo", "message")).resolves.toBe("done");
    await expect(
      commitAndPushSelected("/repo", ["/repo/README.md"], "selected message"),
    ).resolves.toBe("selected done");
    await expect(syncWorkspaceOnPiStart(request)).resolves.toBe("pulled");
    await expect(syncWorkspaceOnPiTurnDone(["/repo/README.md"], request)).resolves.toBe("synced");
    await expect(syncWorkspaceHarnessChanges(request)).resolves.toBe("cleaned");

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "list_all_git_changes", { includeClean: false });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "read_git_head_file", { path: "/repo/file.ts" });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "resolve_git_hub_url", { path: "/repo/file.ts" });
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "commit_and_push_all", {
      path: "/repo",
      message: "message",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(5, "commit_and_push_selected", {
      path: "/repo",
      selectedPaths: ["/repo/README.md"],
      message: "selected message",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(6, "sync_workspace_on_pi_start", { request });
    expect(mockInvoke).toHaveBeenNthCalledWith(7, "sync_workspace_on_pi_turn_done", {
      pendingPaths: ["/repo/README.md"],
      request,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(8, "sync_workspace_harness_changes", { request });
  });

  it("explicitly requests complete Git inventory when clean roots are needed", async () => {
    mockInvoke.mockResolvedValueOnce([]);
    await expect(listAllGitChanges(true)).resolves.toEqual([]);
    expect(mockInvoke).toHaveBeenCalledWith("list_all_git_changes", { includeClean: true });
  });

  it("preserves Git read/error payloads at the native boundary", async () => {
    const path = "/fixture with spaces/image.png";
    const preview = { kind: "image", source: "head", mime: "image/png", data: "aGVhZA==" };
    mockInvoke.mockResolvedValueOnce(preview);
    await expect(readGitImage(path)).resolves.toBe(preview);
    expect(mockInvoke).toHaveBeenLastCalledWith("read_git_image", { path });
    const failure = new Error("Unsupported binary Git preview");
    mockInvoke.mockRejectedValueOnce(failure);
    await expect(readGitWorkingTreeFile(path)).rejects.toBe(failure);
    expect(mockInvoke).toHaveBeenLastCalledWith("read_git_working_tree_file", { path });
    mockInvoke.mockRejectedValueOnce("Unable to create '/fixture/.git/index.lock': File exists");
    await expect(syncWorkspaceOnPiTurnDone(["/fixture/README.md"], request)).rejects.toBe(
      "Unable to create '/fixture/.git/index.lock': File exists",
    );
    expect(mockInvoke).toHaveBeenLastCalledWith("sync_workspace_on_pi_turn_done", {
      pendingPaths: ["/fixture/README.md"],
      request,
    });
  });

  it("calls workspace commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce({ appPid: 1, appFootprintKb: 100, webContentCount: 1 });
    mockInvoke.mockResolvedValueOnce({ root: "/ws", epics: [], repos: [] });
    mockInvoke.mockResolvedValueOnce({ hasWorkspace: false, recommendedPath: "/ws" });
    mockInvoke.mockResolvedValueOnce({ path: "/ws", valid: true, markers: [], errors: [] });
    mockDialogOpen.mockResolvedValueOnce("/picked-ws");
    mockDialogOpen.mockResolvedValueOnce("/picked-parent");
    mockInvoke.mockResolvedValueOnce({ root: "/ws", epics: [], repos: [] });
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce({
      remote: "git@github.com:OWNER/pivan-workspace.git",
      targetPath: "/ws",
      command: ["git", "clone", "git@github.com:OWNER/pivan-workspace.git", "/ws"],
      canClone: true,
      errors: [],
    });
    mockInvoke.mockResolvedValueOnce({ root: "/ws", epics: [], repos: [] });
    mockInvoke.mockResolvedValueOnce({ targetPath: "/new-ws", canCreate: true, errors: [] });
    mockInvoke.mockResolvedValueOnce({ root: "/new-ws", epics: [], repos: [] });
    mockInvoke.mockResolvedValueOnce({ checks: [], setupLog: [] });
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

    await expect(getMemorySnapshot()).resolves.toEqual({
      appPid: 1,
      appFootprintKb: 100,
      webContentCount: 1,
    });
    await expect(scanCurrentWorkspace()).resolves.toEqual({ root: "/ws", epics: [], repos: [] });
    await expect(getWorkspaceSetupState()).resolves.toEqual({
      hasWorkspace: false,
      recommendedPath: "/ws",
    });
    await expect(validateWorkspaceRoot("/ws")).resolves.toEqual({
      path: "/ws",
      valid: true,
      markers: [],
      errors: [],
    });
    await expect(pickWorkspaceRoot()).resolves.toBe("/picked-ws");
    await expect(
      pickDirectory("Choose destination folder for pivan-workspace clone"),
    ).resolves.toBe("/picked-parent");
    await expect(selectWorkspaceRoot("/ws")).resolves.toEqual({
      root: "/ws",
      epics: [],
      repos: [],
    });
    await expect(resetWorkspaceAndRestart()).resolves.toBeUndefined();
    await expect(
      prepareWorkspaceClone("/ws", "git@github.com:OWNER/pivan-workspace.git"),
    ).resolves.toEqual({
      remote: "git@github.com:OWNER/pivan-workspace.git",
      targetPath: "/ws",
      command: ["git", "clone", "git@github.com:OWNER/pivan-workspace.git", "/ws"],
      canClone: true,
      errors: [],
    });
    await expect(
      cloneWorkspace("/ws", true, "git@github.com:OWNER/pivan-workspace.git"),
    ).resolves.toEqual({ root: "/ws", epics: [], repos: [] });
    await expect(prepareWorkspaceScaffold("/new-ws")).resolves.toEqual({
      targetPath: "/new-ws",
      canCreate: true,
      errors: [],
    });
    await expect(createWorkspaceScaffold("/new-ws", true)).resolves.toEqual({
      root: "/new-ws",
      epics: [],
      repos: [],
    });
    await expect(runPrerequisiteChecks("/ws")).resolves.toEqual({ checks: [], setupLog: [] });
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

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "get_memory_snapshot");
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "scan_current_workspace");
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "get_workspace_setup_state");
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "validate_workspace_root", { path: "/ws" });
    expect(mockDialogOpen).toHaveBeenNthCalledWith(1, {
      directory: true,
      multiple: false,
      title: "Select Pivan workspace folder",
    });
    expect(mockDialogOpen).toHaveBeenNthCalledWith(2, {
      directory: true,
      multiple: false,
      title: "Choose destination folder for pivan-workspace clone",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(5, "select_workspace_root", { path: "/ws" });
    expect(mockInvoke).toHaveBeenNthCalledWith(6, "reset_workspace_and_restart");
    expect(mockInvoke).toHaveBeenNthCalledWith(7, "prepare_workspace_clone", {
      targetPath: "/ws",
      remote: "git@github.com:OWNER/pivan-workspace.git",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(8, "clone_workspace", {
      targetPath: "/ws",
      remote: "git@github.com:OWNER/pivan-workspace.git",
      confirmed: true,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(9, "prepare_workspace_scaffold", {
      targetPath: "/new-ws",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(10, "create_workspace_scaffold", {
      targetPath: "/new-ws",
      confirmed: true,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(11, "run_prerequisite_checks", {
      workspacePath: "/ws",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(12, "read_workspace_directory", { path: "/ws" });
    expect(mockInvoke).toHaveBeenNthCalledWith(13, "search_workspace_files", {
      query: "readme",
      limit: 5,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(14, "create_workspace_directory", {
      parentPath: "/ws",
      name: "new-dir",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(15, "create_workspace_file", {
      parentPath: "/ws",
      name: "new-file.md",
      content: "body",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(16, "delete_workspace_entry", {
      path: "/ws/old.md",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(17, "open_workspace_path_in_default_app", {
      path: "/ws/README.md",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(18, "read_workspace_file", {
      path: "/ws/README.md",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(19, "read_workspace_asset_data_url", {
      path: "/ws/logo.png",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(20, "write_workspace_file", {
      path: "/ws/README.md",
      content: "updated",
    });
  });

  it.each(["", "# Checklist\n\n- [ ] Unicode ✓", "malformed markdown ["])(
    "preserves artifact read content verbatim: %j",
    async (content) => {
      mockInvoke.mockResolvedValueOnce(content);
      await expect(readWorkspaceFile("/ws/task/checklist.md")).resolves.toBe(content);
      expect(mockInvoke).toHaveBeenCalledWith("read_workspace_file", {
        path: "/ws/task/checklist.md",
      });
    },
  );

  it.each(["missing artifact", "permission denied"])(
    "preserves artifact transport rejection for workflow fallback: %s",
    async (message) => {
      const error = new Error(message);
      mockInvoke.mockRejectedValueOnce(error);
      await expect(readWorkspaceFile("/ws/task/tech-spec.md")).rejects.toBe(error);
    },
  );

  it("calls Pi readiness check", async () => {
    mockInvoke.mockResolvedValueOnce({ status: "ready" });

    await expect(runPiReadinessCheck()).resolves.toEqual({ status: "ready" });

    expect(mockInvoke).toHaveBeenCalledWith("run_pi_readiness_check");
  });

  it("calls pi-rpc commands with the expected payloads", async () => {
    mockInvoke.mockResolvedValueOnce(3);
    mockInvoke.mockResolvedValueOnce("/sessions/kanban.jsonl");
    mockInvoke.mockResolvedValueOnce({ models: [{ provider: "openai", id: "gpt-5" }] });
    mockInvoke.mockResolvedValueOnce({ settings: { thinkingLevels: ["low", "high"] } });
    mockInvoke.mockResolvedValueOnce({
      id: "img-1",
      name: "clip.png",
      mimeType: "image/png",
      byteSize: 12,
      tempPath: "/tmp/pivan/clip.png",
    });
    mockInvoke.mockResolvedValueOnce(true);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);
    mockInvoke.mockResolvedValueOnce(undefined);

    await expect(piRpcStartSession("sid-1", "hello", { displayType: "epic" })).resolves.toBe(3);
    await expect(
      piRpcBuildKanbanSessionPath("/ws/epics/E0007-demo/T0001-demo", "workflow-1", 2),
    ).resolves.toBe("/sessions/kanban.jsonl");
    await expect(piRpcGetAvailableModelsSnapshot()).resolves.toEqual({
      models: [{ provider: "openai", id: "gpt-5" }],
    });
    await expect(piRpcGetSettingsSnapshot()).resolves.toEqual({
      settings: { thinkingLevels: ["low", "high"] },
    });
    await expect(
      piRpcCreateTempImageAttachment({
        name: "clip.png",
        mimeType: "image/png",
        dataBase64: "aW1n",
      }),
    ).resolves.toEqual({
      id: "img-1",
      name: "clip.png",
      mimeType: "image/png",
      byteSize: 12,
      tempPath: "/tmp/pivan/clip.png",
    });
    await expect(piRpcDeleteTempImageAttachment("/tmp/pivan/clip.png")).resolves.toBe(true);
    await expect(
      piRpcSendInput("sid-1", "message", [
        { tempPath: "/tmp/pivan/clip.png", mimeType: "image/png" },
      ]),
    ).resolves.toBeUndefined();
    await expect(piRpcSendAnswer("sid-1", "q-1", "yes")).resolves.toBeUndefined();
    await expect(piRpcSendAbort("sid-1")).resolves.toBeUndefined();
    await expect(piRpcSendRaw("sid-1", '{"type":"get_state"}')).resolves.toBeUndefined();
    await expect(piRpcCloseSession("sid-1")).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenNthCalledWith(1, "pi_rpc_start_session", {
      sessionId: "sid-1",
      sessionPrompt: "hello",
      displayType: "epic",
      sessionPath: null,
      sessionContext: null,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(2, "pi_rpc_build_kanban_session_path", {
      taskPath: "/ws/epics/E0007-demo/T0001-demo",
      runId: "workflow-1",
      attempt: 2,
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(3, "pi_rpc_get_available_models_snapshot");
    expect(mockInvoke).toHaveBeenNthCalledWith(4, "pi_rpc_get_settings_snapshot");
    expect(mockInvoke).toHaveBeenNthCalledWith(5, "pi_rpc_create_temp_image_attachment", {
      name: "clip.png",
      mimeType: "image/png",
      dataBase64: "aW1n",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(6, "pi_rpc_delete_temp_image_attachment", {
      tempPath: "/tmp/pivan/clip.png",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(7, "pi_rpc_send_input", {
      sessionId: "sid-1",
      message: "message",
      images: [{ tempPath: "/tmp/pivan/clip.png", mimeType: "image/png" }],
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(8, "pi_rpc_send_answer", {
      sessionId: "sid-1",
      questionId: "q-1",
      value: "yes",
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(9, "pi_rpc_send_abort", { sessionId: "sid-1" });
    expect(mockInvoke).toHaveBeenNthCalledWith(10, "pi_rpc_send_raw", {
      sessionId: "sid-1",
      json: '{"type":"get_state"}',
    });
    expect(mockInvoke).toHaveBeenNthCalledWith(11, "pi_rpc_close_session", { sessionId: "sid-1" });
  });

  it("updates pi-rpc shell context with allowlisted session facts", async () => {
    mockInvoke.mockResolvedValueOnce(undefined);

    await expect(
      piRpcUpdateSessionShellContext("sid-1", {
        taskPath: "/ws/epics/E0007-demo/T0001-demo",
        epicId: "E0007",
      }),
    ).resolves.toBeUndefined();

    expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_update_session_shell_context", {
      sessionId: "sid-1",
      sessionContext: {
        taskPath: "/ws/epics/E0007-demo/T0001-demo",
        epicId: "E0007",
      },
    });
  });

  it("normalizes missing pi-rpc session prompt to null", async () => {
    mockInvoke.mockResolvedValueOnce(9);

    await expect(piRpcStartSession("sid-2")).resolves.toBe(9);

    expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_start_session", {
      sessionId: "sid-2",
      sessionPrompt: null,
      sessionPath: null,
      sessionContext: null,
    });
  });
});
