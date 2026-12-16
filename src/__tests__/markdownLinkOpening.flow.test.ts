import { openUrl } from "@tauri-apps/plugin-opener";
import { createAsyncThunk } from "@reduxjs/toolkit";
import { expect, it, vi } from "vitest";
import { openMarkdownLink } from "../features/editor/commands";
import type { OpenDocumentRequest } from "../features/editor/domain/documents";
import * as tabCommands from "../features/editor/state/tabsThunks";
import { openSessionActivityLink } from "../features/session-interaction/state/panelActivityEffects";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { readWorkspaceFile } from "../services/workspace";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { createTestStore, makeWorkspaceSummary } from "./factories";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(),
  openOutsidePreviewInDefaultApp: vi.fn(async () => false),
}));

const markdownLabel = "Unsupported markdown link protocol";
const unsupported = "ftp://example.invalid/file";
const url = "https://example.invalid/";
const earlier = "Earlier error";
const callers = {
  editor: { basePath: "/ws/docs/readme.md", source: "project" },
  artifact: { basePath: "/ws/task/notes.md", source: "task-artifact" },
  cockpit: { basePath: "/ws/task/checklist.md", source: "task-artifact" },
  cockpitActivity: { basePath: "/ws/__pi_rpc_activity__.md", source: "project" },
  builtIn: { basePath: "pivan-bundled://skills/task/SKILL.md", source: "built-in" },
} as const;

const rejectedOpen = createAsyncThunk<void, OpenDocumentRequest>("fixture/rejectedOpen", () => {
  throw new Error("fixture rejection");
});

type Scenario = {
  name: string;
  caller: keyof typeof callers | "session";
  href?: string;
  failure?: "url" | "read" | "thunk";
  expectedError: string | null;
  expectedRead?: string;
  recentSource?: "project" | "task-artifact";
  expectedUrl?: string;
};

it.each<Scenario>([
  {
    name: "editor project link",
    caller: "editor",
    href: "child.md",
    expectedRead: "/ws/docs/child.md",
    recentSource: "project",
    expectedError: null,
  },
  {
    name: "editor artifact link",
    caller: "artifact",
    href: "child.md",
    expectedRead: "/ws/task/child.md",
    recentSource: "task-artifact",
    expectedError: null,
  },
  {
    name: "Cockpit artifact link",
    caller: "cockpit",
    href: "child.md",
    expectedRead: "/ws/task/child.md",
    recentSource: "task-artifact",
    expectedError: null,
  },
  {
    name: "Cockpit activity link",
    caller: "cockpitActivity",
    href: "child.md",
    expectedRead: "/ws/child.md",
    recentSource: "project",
    expectedError: null,
  },
  {
    name: "Session activity link",
    caller: "session",
    href: "child.md",
    expectedRead: "/ws/child.md",
    recentSource: "project",
    expectedError: null,
  },
  {
    name: "editor protocol wording",
    caller: "editor",
    href: unsupported,
    expectedError: `${markdownLabel}: ${unsupported}`,
  },
  {
    name: "Cockpit protocol wording",
    caller: "cockpit",
    href: unsupported,
    expectedError: `${markdownLabel}: ${unsupported}`,
  },
  {
    name: "Session protocol wording",
    caller: "session",
    href: unsupported,
    expectedError: `Unsupported Pi markdown link protocol: ${unsupported}`,
  },
  {
    name: "successful external open clears the error",
    caller: "session",
    href: url,
    expectedUrl: url,
    expectedError: null,
  },
  {
    name: "failed external open includes the URL",
    caller: "session",
    href: url,
    failure: "url",
    expectedUrl: url,
    expectedError: `Failed to open URL ${url}: fixture denial`,
  },
  { name: "missing href keeps the error", caller: "session", expectedError: earlier },
  { name: "fragment keeps the error", caller: "session", href: "#anchor", expectedError: earlier },
  {
    name: "handled native read keeps its own error",
    caller: "session",
    href: "child.md",
    failure: "read",
    expectedRead: "/ws/child.md",
    expectedError: "Failed to open file /ws/child.md: outside configured preview roots",
  },
  {
    name: "rejected file command uses raw href",
    caller: "editor",
    href: "./child.md",
    failure: "thunk",
    expectedError: "Failed to open link ./child.md: [object Object]",
  },
  {
    name: "built-in relative link cannot read",
    caller: "builtIn",
    href: "../helper.md",
    expectedError: earlier,
  },
  {
    name: "built-in external link cannot launch",
    caller: "builtIn",
    href: url,
    expectedError: earlier,
  },
])(
  "$name",
  async ({ caller, href, failure, expectedError, expectedRead, recentSource, expectedUrl }) => {
    const { dispatch, getState } = createTestStore();
    dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    dispatch(workspaceErrorSet(earlier));
    vi.mocked(readWorkspaceFile).mockReset().mockResolvedValue("# Linked file");
    vi.mocked(openUrl).mockReset().mockResolvedValue(undefined);
    if (failure === "read")
      vi.mocked(readWorkspaceFile).mockRejectedValueOnce(
        new Error("outside configured preview roots"),
      );
    if (failure === "url") vi.mocked(openUrl).mockRejectedValueOnce(new Error("fixture denial"));
    if (failure === "thunk") {
      vi.spyOn(tabCommands, "openFile").mockImplementationOnce(rejectedOpen);
    }
    try {
      if (caller === "session") await openSessionActivityLink(dispatch, "/ws", href);
      else
        await openMarkdownLink(dispatch, {
          ...callers[caller],
          href,
          unsupportedLabel: markdownLabel,
        });
      expect(getState().uiPrefs.workspaceError).toBe(expectedError);
      expect(vi.mocked(readWorkspaceFile).mock.calls).toEqual(expectedRead ? [[expectedRead]] : []);
      expect(vi.mocked(openUrl).mock.calls).toEqual(expectedUrl ? [[expectedUrl]] : []);
      expect(Object.values(getState().tabs.byId).map(({ path }) => path)).toEqual(
        recentSource ? [expectedRead] : [],
      );
      expect(getState().recents.entries.map(({ source }) => source)).toEqual(
        recentSource ? [recentSource] : [],
      );
    } finally {
      vi.restoreAllMocks();
    }
  },
);
