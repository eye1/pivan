import { beforeEach, expect, it, vi } from "vitest";
import { readWorkspaceFile, workspaceDirectoryMissing } from "../services/workspace";
import {
  refreshCockpitContentForTouchedFiles,
  syncEpicAssistantArtifact,
} from "../store/thunks/harnessThunks";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { createTestStore, makePivanWorkspaceWithTasks } from "./factories";

vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof import("../services/workspace")>()),
  readWorkspaceFile: vi.fn<(path: string) => Promise<string>>(),
  workspaceDirectoryMissing: vi.fn<(root: string, path: string) => Promise<boolean>>(),
}));

const epic = "/ws/epics/E0007-repohub-gui";
const dir = `${epic}/briefs`;
const first = `${dir}/first.md`;
const second = `${dir}/second.md`;
const log = `${epic}/decisions.md`;
const sessionId = 1;

function setup() {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    workspace: { ...defaults.workspace, summary: makePivanWorkspaceWithTasks([]) },
  });
  return {
    store,
    session: () => store.getState().sessions.byId[sessionId],
    sync: (path: string, kind: "brief" | "decisions" = "brief") =>
      store.dispatch(syncEpicAssistantArtifact({ sessionId, kind, path })).unwrap(),
    refresh: (...filePaths: string[]) =>
      store.dispatch(refreshCockpitContentForTouchedFiles({ sessionId, filePaths })).unwrap(),
  };
}

beforeEach(() => {
  vi.mocked(workspaceDirectoryMissing).mockReset().mockResolvedValue(false);
  vi.mocked(readWorkspaceFile)
    .mockReset()
    .mockImplementation(async (path) => `text:${path}`);
});

it("clears stale preview on deletion, distinguishes errors, and restores empty readable text", async () => {
  const f = setup();
  await f.sync(first);
  expect(f.session().cockpitBrief?.read?.content).toBe(`text:${first}`);
  vi.mocked(readWorkspaceFile).mockRejectedValueOnce(
    `Failed to resolve path ${first}: No such file or directory (os error 2)`,
  );
  await f.refresh(first);
  expect(f.session().cockpitBrief).toEqual({ path: first, read: { content: null, error: null } });

  vi.mocked(readWorkspaceFile).mockRejectedValueOnce("stream did not contain valid UTF-8");
  await f.refresh(first);
  expect(f.session().cockpitBrief?.read).toEqual({
    content: null,
    error: "stream did not contain valid UTF-8",
  });

  vi.mocked(readWorkspaceFile).mockResolvedValueOnce("");
  await f.refresh(first);
  expect(f.session().cockpitBrief?.read).toEqual({ content: "", error: null });
});

it("does not preview a brief under an aliased directory", async () => {
  const f = setup();
  vi.mocked(workspaceDirectoryMissing).mockRejectedValueOnce(
    "Directory observation encountered an alias or non-directory",
  );
  await f.sync(first);
  expect(f.session().cockpitBrief?.read?.error).toContain("alias");
  expect(readWorkspaceFile).not.toHaveBeenCalled();
});

it("switching briefs during a refresh keeps the new brief and still publishes the decision log", async () => {
  const f = setup();
  await f.sync(first);
  await f.sync(log, "decisions");
  let finish!: (content: string) => void;
  let started!: () => void;
  const pending = new Promise<string>((resolve) => (finish = resolve));
  const startedRead = new Promise<void>((resolve) => (started = resolve));
  vi.mocked(readWorkspaceFile).mockImplementation(async (path) => {
    if (path === first) {
      started();
      return pending;
    }
    return `fresh:${path}`;
  });
  const older = f.refresh(first, log);
  await startedRead;
  await f.sync(second);
  finish("old brief read");
  await older;
  expect(f.session().cockpitBrief).toEqual({
    path: second,
    read: { content: `fresh:${second}`, error: null },
  });
  expect(f.session().cockpitTraceContent).toBe(`fresh:${log}`);
  f.store.dispatch(taskRemembered({ sessionId, taskPath: `${epic}/T0001-task` }));
  await f.sync(first);
  expect(f.session().cockpitBrief).toBeUndefined();
});
