import { invoke } from "@tauri-apps/api/core";
import { beforeEach, expect, it, vi } from "vitest";
import { listEpicTaskTemplates } from "../features/session-launch/adapters/epicTaskTemplates";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
beforeEach(() => {
  vi.mocked(invoke).mockReset();
});
it("sends epic identity and workspace comparison token, never a file read path", async () => {
  const result = { templates: [], diagnostics: [] };
  vi.mocked(invoke).mockResolvedValue(result);
  expect(await listEpicTaskTemplates("/workspace", "E0005")).toBe(result);
  expect(invoke).toHaveBeenCalledWith("list_epic_task_templates", {
    expectedWorkspaceRoot: "/workspace",
    epicId: "E0005",
  });
});
it("preserves unavailable-command errors for visible recovery", async () => {
  vi.mocked(invoke).mockRejectedValue(new Error("Unknown command"));
  await expect(listEpicTaskTemplates("/workspace", "E0005")).rejects.toThrow("Unknown command");
});
