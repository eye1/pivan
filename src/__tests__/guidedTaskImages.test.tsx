import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { createTestStore } from "./factories/store";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";
import { newSessionEpicChosen } from "../store/slices/uiPrefsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { WorkspaceSummary } from "../types";
import type { PiRpcTempImageAttachment } from "../services/piRpc";

const native = vi.hoisted(() => ({ create: vi.fn(), remove: vi.fn() }));
vi.mock("../services/piRpc", () => ({
  piRpcCreateTempImageAttachment: native.create,
  piRpcDeleteTempImageAttachment: native.remove,
}));
vi.mock("../features/session-launch/hooks/useEpicTaskTemplates", () => ({
  useEpicTaskTemplates: () => ({
    catalog: { templates: [template], diagnostics: [] },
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
const template = makeReleaseTemplate();
const attachment = (name = "screen.png"): PiRpcTempImageAttachment => ({
  id: name,
  name,
  tempPath: `/temp/${name}`,
  mimeType: "image/png",
  byteSize: 3,
});
function paste(name = "screen.png") {
  const file = new File(["png"], name, { type: "image/png" });
  return fireEvent.paste(screen.getByLabelText(/^Rough idea/), {
    clipboardData: {
      items: [{ kind: "file", type: "image/png", getAsFile: () => file }],
      files: [file],
      getData: () => "mixed clipboard text",
    },
  });
}
function setup(onStart = vi.fn(), onCancel = vi.fn()) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  store.dispatch(newSessionEpicChosen({ workspaceRoot: workspace.root, epicId: "E0005" }));
  return {
    ...render(
      <Provider store={store}>
        <NewPiSessionModeDialog workspace={workspace} onStart={onStart} onCancel={onCancel} />
      </Provider>,
    ),
    onStart,
    onCancel,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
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
  it("keeps pending and failed images blocking even for a blank valid template", async () => {
    let reject!: (error: Error) => void;
    native.create.mockReturnValueOnce(
      new Promise((_resolve, fail) => {
        reject = fail;
      }),
    );
    const { onStart } = setup();
    fireEvent.click(screen.getByLabelText("Task type"));
    fireEvent.click(screen.getByRole("option", { name: /Full release of Pivan/ }));
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
    paste();
    await waitFor(() => expect(native.create).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    await act(async () => reject(new Error("preparation failed")));
    await screen.findByText(/Could not prepare screenshot/);
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove screen.png" }));
    expect(screen.getByRole("button", { name: "Proceed" })).toBeEnabled();
  });

  it("keeps text paste native, previews multiple images, removes one and submits image-only metadata", async () => {
    const { onStart, unmount } = setup();
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    expect(paste("first.png")).toBe(true); // default text insertion was not cancelled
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

  it("blocks start during preparation and disposes late completion after removal/unmount", async () => {
    let complete!: (image: PiRpcTempImageAttachment) => void;
    native.create.mockReturnValue(
      new Promise<PiRpcTempImageAttachment>((resolve) => {
        complete = resolve;
      }),
    );
    const { onStart, unmount } = setup();
    paste();
    await waitFor(() => expect(native.create).toHaveBeenCalledOnce());
    expect(screen.getByRole("status")).toHaveTextContent("Preparing screenshot");
    expect(screen.getByRole("button", { name: "Proceed" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Remove screen.png" }));
    unmount();
    await act(async () => complete(attachment()));
    expect(native.remove).toHaveBeenCalledWith("/temp/screen.png");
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

  it("shows sanitized preparation failure without silently starting partial input", async () => {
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

  it("preserves a retryable draft but blocks duplicate launch after uncertain send", async () => {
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
