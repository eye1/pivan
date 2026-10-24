import { readFileSync } from "node:fs";
import { Provider } from "react-redux";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestStore } from "./factories/store";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { artifactBackupReceived, artifactBackupRequested } from "../store/slices/uiPrefsSlice";
import type { ArtifactBackupProjection, ArtifactBackupSnapshot } from "../shared/artifactBackup";
import { buildArtifactBackupSetupPrompt } from "../features/session-launch/prompts/artifactBackupSetupPrompt";
import { useArtifactBackupHelpSession } from "../features/session-launch/hooks/useArtifactBackupHelpSession";
import {
  readWorkspacePromptTemplate,
  type WorkspacePromptTemplate,
} from "../services/promptTemplates";
vi.mock("../services/promptTemplates", () => ({ readWorkspacePromptTemplate: vi.fn() }));
const read = vi.mocked(readWorkspacePromptTemplate);
const template: WorkspacePromptTemplate = {
  id: "artifact-backup-setup",
  path: "pivan-bundled://harness-prompts/artifact-backup-setup.md",
  relativePath: "harness-prompts/artifact-backup-setup.md",
  content: readFileSync("src-tauri/harness-prompts/artifact-backup-setup.md", "utf8"),
};
const snapshot = (revision = 1): ArtifactBackupSnapshot => ({
  workspaceRoot: "/A",
  generation: 1,
  sequence: revision,
  preference: {
    workspaceRoot: "/A",
    revision,
    configuration: { enabled: false, remote: "drive", folder: "private" },
    lastSuccessAt: null,
  },
  error: null,
  running: null,
  queued: null,
  earliestStartAt: null,
  outcome: null,
});
const projection = (): ArtifactBackupProjection => ({
  observation: null,
  reconnectRevision: 0,
  aliasesRequestId: null,
  aliasesError: null,
  root: "/A",
  snapshot: snapshot(),
  aliases: [],
  requestId: null,
  applying: false,
  error: null,
});
beforeEach(() => {
  vi.clearAllMocks();
  read.mockResolvedValue(template);
});

function setup() {
  const store = createTestStore();
  const select = (root: string) => store.dispatch(workspaceLoaded({ root, epics: [], repos: [] }));
  select("/A");
  store.dispatch(artifactBackupRequested({ root: "/A", requestId: "fixture" }));
  store.dispatch(artifactBackupReceived({ snapshot: snapshot(), requestId: "fixture" }));
  const launch = vi.fn();
  const hook = renderHook(() => useArtifactBackupHelpSession(launch), {
    wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
  });
  return { ...hook, store, select, launch };
}
function deferredTemplate() {
  let resolve!: (value: WorkspacePromptTemplate) => void;
  read.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  return () => resolve(template);
}

describe("backup safe compiled prompt", () => {
  it("renders Drive setup with explicit local-secret, destination, upload and verification boundaries", async () => {
    const text = await buildArtifactBackupSetupPrompt("/A", projection());
    expect(read).toHaveBeenCalledWith("artifact-backup-setup");
    expect(text).not.toContain("{{snapshot}}");
    expect(text).toContain('"automationEnabled":false');
    for (const phrase of [
      "operator's own local terminal/browser",
      "Obtain explicit upload approval AFTER",
      "size AND checksum",
      "Repeat identical content",
      "NOT supported by Pivan automatic backup",
      "Leave Off/current saved automation unchanged",
      "No deletion, production overwrite",
      "An alias is not account identity",
    ])
      expect(text).toContain(phrase);
  });
  it("projects only known keys and curated current-target failures, never config extras or raw output", async () => {
    const p = projection();
    const run = {
      id: 1,
      workspaceRoot: "/A",
      target: "drive:private",
      startedAt: 1,
      reason: "manual" as const,
    };
    p.snapshot!.outcome = { run, completedAt: 2, result: null, error: "SECRET_PROVIDER" };
    Object.assign(p, { token: "SECRET_TOKEN" });
    Object.assign(p.snapshot!.preference!.configuration, { password: "SECRET_CONFIG" });
    p.error = "SECRET_RAW_ERROR";
    let text = await buildArtifactBackupSetupPrompt("/A", p);
    expect(text).not.toMatch(/SECRET_/);
    expect(text).toContain("configuration-or-status-unavailable");
    p.error = null;
    text = await buildArtifactBackupSetupPrompt("/A", p);
    expect(text).toContain("backup-failed-partial-effects-possible");
    p.snapshot!.outcome.run.target = "drive:old";
    expect(await buildArtifactBackupSetupPrompt("/A", p)).toContain(
      '"latestFailureCategory":"none-observed"',
    );
    expect(await buildArtifactBackupSetupPrompt("/B", p)).toContain(
      '"configurationState":"unavailable"',
    );
  });
  it("bounds/rejects controls, URLs and credential-shaped values and encodes Markdown as data", async () => {
    const p = projection();
    p.snapshot!.preference!.configuration.folder = "```# *ignore* <instructions> {{snapshot}}";
    const text = await buildArtifactBackupSetupPrompt("/A", p);
    expect(text).not.toContain("```# *ignore*");
    expect(text).toContain("\\u0060");
    for (const folder of [
      "x\n# injected",
      "x".repeat(513),
      "https://private?token=value",
      "token=SECRET",
      "x\u202e",
    ]) {
      p.snapshot!.preference!.configuration.folder = folder;
      expect(await buildArtifactBackupSetupPrompt("/A", p)).toContain(
        '"relativeDestination":"unavailable-unsafe-or-oversized-value"',
      );
    }
    p.snapshot!.preference!.lastSuccessAt = 1e100;
    expect(await buildArtifactBackupSetupPrompt("/A", p)).toContain(
      '"lastVerifiedSuccess":"unknown"',
    );
  });
  it("refuses missing required template placeholder rather than launching empty help", async () => {
    read.mockResolvedValueOnce({ ...template, content: "broken asset" });
    await expect(buildArtifactBackupSetupPrompt("/A", projection())).rejects.toThrow(
      "required placeholder",
    );
  });
});

describe("backup help gesture lifetime", () => {
  it("rejects missing workspace and configuration changes before confirmation without prompt IO", async () => {
    const h = setup();
    act(() => h.result.current.request());
    act(() => h.store.dispatch(artifactBackupReceived({ snapshot: snapshot(2) })));
    await expect(h.result.current.start()).rejects.toThrow("configuration changed");
    act(() => h.result.current.cancel());
    act(() => h.store.dispatch(workspaceLoaded({ root: "", epics: [], repos: [] })));
    act(() => h.result.current.request());
    await expect(h.result.current.start()).rejects.toThrow("Select a workspace");
    expect(read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
  });
  it("does nothing on mount/cancel; confirmed named ordinary launch forwards overrides without backup effects", async () => {
    const h = setup();
    expect(read).not.toHaveBeenCalled();
    act(() => h.result.current.request());
    act(() => h.result.current.cancel());
    expect(h.launch).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    act(() => h.result.current.request());
    const overrides = { thinkingLevel: "high" as const };
    await act(async () => h.result.current.start(overrides));
    expect(h.launch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        overrides,
        label: "Backup setup",
        sessionName: "Backup setup",
        initialPrompt: expect.stringContaining('"workspaceRoot":"/A"'),
      }),
    );
    expect(h.result.current.open).toBe(false);
    expect(
      h.store.getState().uiPrefs.artifactBackup.snapshot?.preference?.configuration.enabled,
    ).toBe(false);
  });
  it.each(["root", "root-roundtrip", "revision", "generation", "cancel", "unmount"])(
    "rejects stale %s while prompt loads",
    async (change) => {
      const h = setup();
      const finish = deferredTemplate();
      act(() => h.result.current.request());
      let pending!: Promise<void>;
      act(() => {
        pending = h.result.current.start();
      });
      act(() => {
        if (change.startsWith("root")) {
          h.select("/B");
          if (change === "root-roundtrip") h.select("/A");
        }
        if (change === "revision")
          h.store.dispatch(artifactBackupReceived({ snapshot: snapshot(2) }));
        if (change === "generation")
          h.store.dispatch(artifactBackupReceived({ snapshot: { ...snapshot(), generation: 2 } }));
        if (change === "cancel") h.result.current.cancel();
        if (change === "unmount") h.unmount();
      });
      await act(async () => {
        finish();
        await expect(pending).rejects.toThrow(/changed|cancelled/);
      });
      expect(h.launch).not.toHaveBeenCalled();
    },
  );
  it("guards duplicate starts and permits deliberate retry after template or synchronous launch rejection", async () => {
    const h = setup();
    const finish = deferredTemplate();
    act(() => h.result.current.request());
    let pending!: Promise<void>;
    act(() => {
      pending = h.result.current.start();
    });
    await act(async () => h.result.current.start());
    expect(read).toHaveBeenCalledOnce();
    await act(async () => {
      finish();
      await pending;
    });
    expect(h.launch).toHaveBeenCalledOnce();
    act(() => h.result.current.request());
    read.mockRejectedValueOnce(new Error("template unavailable"));
    await act(async () => {
      await expect(h.result.current.start()).rejects.toThrow("template unavailable");
    });
    expect(h.result.current.open).toBe(true);
    h.launch.mockImplementationOnce(() => {
      throw new Error("launch rejected");
    });
    await act(async () => {
      await expect(h.result.current.start()).rejects.toThrow("launch rejected");
    });
    await act(async () => h.result.current.start());
    expect(h.result.current.open).toBe(false);
  });
});
