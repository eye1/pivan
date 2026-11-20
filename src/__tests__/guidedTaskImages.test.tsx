import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { createTestStore } from "./factories/store";
import { newSessionEpicChosen } from "../store/slices/uiPrefsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { WorkspaceSummary } from "../types";
import type { PiRpcTempImageAttachment } from "../services/piRpc";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";

const native = vi.hoisted(() => ({ create: vi.fn(), remove: vi.fn() }));
const templates = vi.hoisted(() => ({
  catalog: { templates: [] as ReturnType<typeof makeReleaseTemplate>[], diagnostics: [] },
}));
vi.mock("../services/piRpc", () => ({
  piRpcCreateTempImageAttachment: native.create,
  piRpcDeleteTempImageAttachment: native.remove,
  piRpcListSessionsSnapshot: vi.fn().mockResolvedValue({ sessions: [] }),
}));
vi.mock("../features/session-launch/hooks/useEpicTaskTemplates", () => ({
  useEpicTaskTemplates: () => ({
    catalog: templates.catalog,
    loading: false,
    error: null,
  }),
}));
vi.mock("../features/session-interaction/ui/PiSessionOverridesFieldset", () => ({
  PiSessionOverridesFieldset: () => null,
}));
const workspace: WorkspaceSummary = {
  root: "/workspace",
  repos: [],
  epics: [
    {
      id: "E0005",
      slug: "test",
      path: "/workspace/epics/E0005-test",
      statusText: "🟡 In progress",
      tasks: [],
    },
  ],
};
const attachment = (name = "screen.png"): PiRpcTempImageAttachment => ({
  id: name,
  name,
  tempPath: `/temp/${name}`,
  mimeType: "image/png",
  byteSize: 3,
});
function paste(name = "screen.png", type = "image/png", content = "png") {
  const file = new File([content], name, { type });
  return fireEvent.paste(screen.getByLabelText(/^Rough idea/), {
    clipboardData: {
      items: [{ kind: "file", type, getAsFile: () => file }],
      files: [file],
      getData: () => "mixed clipboard text",
    },
  });
}
function setup(onStart = vi.fn(), onCancel = vi.fn()) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  store.dispatch(newSessionEpicChosen({ workspaceRoot: workspace.root, epicId: "E0005" }));
  const view = (value: WorkspaceSummary) => (
    <Provider stabilityCheck="always" store={store}>
      <NewPiSessionModeDialog workspace={value} onStart={onStart} onCancel={onCancel} />
    </Provider>
  );
  return { ...render(view(workspace)), view, onStart, onCancel };
}
beforeEach(() => {
  vi.clearAllMocks();
  templates.catalog = { templates: [], diagnostics: [] };
  native.create.mockImplementation(async ({ name }: { name: string }) => attachment(name));
  native.remove.mockResolvedValue(true);
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Create task screenshot draft", () => {
  it("does not let template-only eligibility bypass pending or invalid screenshots", async () => {
    templates.catalog = { templates: [makeReleaseTemplate()], diagnostics: [] };
    let complete!: (image: PiRpcTempImageAttachment) => void;
    native.create.mockReturnValueOnce(
      new Promise<PiRpcTempImageAttachment>((resolve) => {
        complete = resolve;
      }),
    );
    const { onStart } = setup();
    fireEvent.click(screen.getByLabelText("Task type"));
    fireEvent.click(screen.getByRole("option", { name: /Full release of Pivan/ }));
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    paste();
    await waitFor(() => expect(native.create).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onStart).not.toHaveBeenCalled();
    await act(async () => complete(attachment()));
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    paste("bad.svg", "image/svg+xml", "svg");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove Unsupported screenshot" }));
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    expect(onStart.mock.calls[0][0].guidedCreateTaskIntake).toMatchObject({
      idea: "",
      epicTemplate: makeReleaseTemplate(),
      images: [attachment()],
    });
  });
  it.each(["/private/clipboard/shot.png", "clipboard prose"])(
    "suppresses mixed image paste %s and preserves the selected draft",
    async (text) => {
      setup();
      const input = screen.getByLabelText<HTMLTextAreaElement>(/^Rough idea/);
      fireEvent.change(input, { target: { value: "existing draft" } });
      input.setSelectionRange(2, 8);
      const file = new File(["png"], "clip.png", { type: "image/png" });
      const accepted = fireEvent.paste(input, {
        clipboardData: {
          files: [file],
          items: [],
          getData: () => text,
        },
      });
      // JSDOM has no browser paste default: emulate it only if the event is accepted.
      if (accepted) fireEvent.change(input, { target: { value: text } });
      expect(accepted).toBe(false);
      expect(input.value).toBe("existing draft");
      expect(input.selectionStart).toBe(2);
      await screen.findByAltText("Screenshot: clip.png");
      expect(
        fireEvent.paste(input, {
          clipboardData: { files: [], items: [], getData: () => "plain text" },
        }),
      ).toBe(true);
      fireEvent.change(input, { target: { value: "existing draftplain text" } });
      expect(input.value).toBe("existing draftplain text");
    },
  );
  it("suppresses clipboard text, removes one image and submits image-only metadata", async () => {
    const { onStart, unmount } = setup();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(paste("first.png")).toBe(false);
    paste("second.png");
    await screen.findByAltText("Screenshot: second.png");
    expect(screen.getAllByRole("img")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Remove first.png" }));
    expect(native.remove).toHaveBeenCalledWith("/temp/first.png");
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await waitFor(() => expect(onStart).toHaveBeenCalledOnce());
    const request = onStart.mock.calls[0][0];
    expect(request.guidedCreateTaskIntake.idea).toBe("");
    expect(request.guidedCreateTaskIntake.images).toEqual([attachment("second.png")]);
    expect(JSON.stringify(request)).not.toContain("blob:");
    unmount();
    expect(native.remove).toHaveBeenCalledWith("/temp/second.png");
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });
  it("blocks preparation and disposes late completion after workspace replacement", async () => {
    let complete!: (image: PiRpcTempImageAttachment) => void;
    native.create.mockReturnValue(
      new Promise<PiRpcTempImageAttachment>((resolve) => {
        complete = resolve;
      }),
    );
    const { onStart, rerender, view } = setup();
    paste();
    await waitFor(() => expect(native.create).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    rerender(view({ ...workspace, root: "/other-workspace" }));
    await act(async () => complete(attachment()));
    expect(native.remove).toHaveBeenCalledWith("/temp/screen.png");
    expect(screen.queryByRole("img")).toBeNull();
    expect(onStart).not.toHaveBeenCalled();
  });
  it("cleans mode changes and cancels without a launch", async () => {
    const { onStart, onCancel } = setup();
    paste();
    await screen.findByRole("img");
    fireEvent.click(screen.getByRole("radio", { name: /Plain session/ }));
    expect(native.remove).toHaveBeenCalledWith("/temp/screen.png");
    fireEvent.click(screen.getByRole("radio", { name: /^Create task/ }));
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onStart).not.toHaveBeenCalled();
  });
  it.each([
    ["image/svg+xml", "svg"],
    ["image/png", ""],
  ])("refuses unsupported or empty images: %s", async (type, content) => {
    setup();
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "text" } });
    paste("bad", type, content);
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(native.create).not.toHaveBeenCalled();
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });
  it("shows sanitized preparation failure without partial submission", async () => {
    native.create.mockRejectedValueOnce(new Error("private-base64-payload"));
    setup();
    fireEvent.change(screen.getByLabelText("Rough idea"), { target: { value: "text" } });
    paste();
    await screen.findByText(/Could not prepare screenshot/);
    expect(screen.queryByText(/private-base64-payload/)).toBeNull();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove screen.png" }));
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
  });
  it("preserves retryable draft but blocks duplicate launch after uncertain send", async () => {
    const onStart = vi
      .fn()
      .mockRejectedValueOnce(new Error("preparation unavailable"))
      .mockRejectedValueOnce({
        startedSessionId: "existing-session",
        message: "Inspect existing-session",
      });
    setup(onStart);
    paste();
    await screen.findByRole("img");
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await screen.findByText("preparation unavailable");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    await screen.findByText("Inspect existing-session");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(native.remove).not.toHaveBeenCalled();
  });
});
