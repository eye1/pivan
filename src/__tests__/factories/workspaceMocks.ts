import { vi } from "vitest";
import type * as workspace from "../../services/workspace";

type WorkspaceOperations = Pick<
  typeof workspace,
  | "readWorkspaceFile"
  | "getPivanWorktreeRootInfo"
  | "readWorkspaceAssetDataUrl"
  | "readWorkspaceDirectory"
  | "writeWorkspaceFile"
  | "openWorkspacePathInDefaultApp"
>;

/** Only the repeated service subset; unconfigured operations reject instead of doing IPC. */
export function createWorkspaceMocks(overrides: Partial<WorkspaceOperations> = {}) {
  const unconfigured = (operation: keyof WorkspaceOperations) => async () => {
    throw new Error(`Unconfigured workspace mock: ${operation}`);
  };
  const mocks = {
    getPivanWorktreeRootInfo: vi.fn<WorkspaceOperations["getPivanWorktreeRootInfo"]>(
      overrides.getPivanWorktreeRootInfo ?? unconfigured("getPivanWorktreeRootInfo"),
    ),
    readWorkspaceFile: vi.fn<WorkspaceOperations["readWorkspaceFile"]>(
      overrides.readWorkspaceFile ?? unconfigured("readWorkspaceFile"),
    ),
    readWorkspaceAssetDataUrl: vi.fn<WorkspaceOperations["readWorkspaceAssetDataUrl"]>(
      overrides.readWorkspaceAssetDataUrl ?? unconfigured("readWorkspaceAssetDataUrl"),
    ),
    readWorkspaceDirectory: vi.fn<WorkspaceOperations["readWorkspaceDirectory"]>(
      overrides.readWorkspaceDirectory ?? unconfigured("readWorkspaceDirectory"),
    ),
    writeWorkspaceFile: vi.fn<WorkspaceOperations["writeWorkspaceFile"]>(
      overrides.writeWorkspaceFile ?? unconfigured("writeWorkspaceFile"),
    ),
    openWorkspacePathInDefaultApp: vi.fn<WorkspaceOperations["openWorkspacePathInDefaultApp"]>(
      overrides.openWorkspacePathInDefaultApp ?? unconfigured("openWorkspacePathInDefaultApp"),
    ),
  };

  return {
    mocks,
    // Vitest restores each vi.fn(initialImplementation), including clearing once queues.
    reset() {
      Object.values(mocks).forEach((mock) => mock.mockReset());
    },
  };
}
