import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { afterEach, expect, it, vi } from "vitest";
import * as chatDrop from "../services/piChatDrop";
import * as workspace from "../services/workspace";
import {
  sessionActivityIdentityChanged,
  sessionConnected,
  sessionConnecting,
  sessionDisconnected,
  turnIdle,
} from "../features/session-interaction/state/piRpcSlice";
import { derivePromptHistoryEntriesFromActivityLog } from "../features/session-interaction/domain/piPromptHistory";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { useAppSelector } from "../store/hooks";
import { Composer, composer, deleteImage, pasteImage, sendInput } from "./factories/composerDom";
import { PiHarnessPanel } from "../features/session-interaction/ui/PiHarnessPanel";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

vi.mock("../hooks/usePiRpcEvents", () => ({ usePiRpcEvents: vi.fn() }));
vi.mock("../services/piChatDrop", () => ({
  setChatDropTarget: vi.fn(async () => {}),
  listenChatDrop: vi.fn(),
  claimChatDrop: vi.fn(),
  releaseChatDrop: vi.fn(async () => {}),
}));
vi.mock("../services/workspace", async (original) => ({
  ...(await original<typeof workspace>()),
  listenWorkspaceFileDrops: vi.fn(),
}));

function ConnectedFeed() {
  const log = useAppSelector((state) => state.piRpc.sessions.s1.activityLog);
  return <ActivityFeed activityLog={log} isRunning={false} />;
}

it("sends the remaining images from the actual composer and displays their count on the originating activity only", async () => {
  installResizeObserverMock();
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(sessionConnecting("s2"));
  const contents = (sessionId: string) => (
    <>
      <Composer sessionId={sessionId} />
      <ConnectedFeed />
    </>
  );
  const view = renderWithProviders(contents("s1"), { store });
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const type = (text: string) => fireEvent.change(composer(), { target: { value: text } });
  type("Describe these images");
  for (const id of ["removed", "one", "two"]) {
    pasteImage(composer(), id);
    await screen.findByRole("button", { name: `Remove ${id}.png` });
  }
  fireEvent.click(screen.getByRole("button", { name: "Remove removed.png" }));
  submit();
  expect(screen.queryByLabelText(/pending image attachment/)).not.toBeInTheDocument();
  expect(screen.getByText("Describe these images")).toBeInTheDocument();
  expect(screen.getByText("2 images attached")).toBeInTheDocument();
  expect(sendInput).toHaveBeenCalledExactlyOnceWith(
    "s1",
    "Describe these images",
    [
      { tempPath: "/tmp/one.png", mimeType: "image/png" },
      { tempPath: "/tmp/two.png", mimeType: "image/png" },
    ],
    true,
    expect.any(String),
  );
  await waitFor(() =>
    expect(deleteImage.mock.calls).toEqual([
      ["/tmp/removed.png"],
      ["/tmp/one.png"],
      ["/tmp/two.png"],
    ]),
  );
  const firstEntry = store.getState().piRpc.sessions.s1.activityLog[0];
  expect(derivePromptHistoryEntriesFromActivityLog([firstEntry])).toEqual([
    "Describe these images",
  ]);

  view.rerender(contents("s2"));
  type("Text in another session");
  submit();
  expect(store.getState().piRpc.sessions.s2.activityLog[0]).not.toHaveProperty("imageCount");
  expect(store.getState().piRpc.sessions.s1.activityLog[0]).toEqual(firstEntry);
  act(() => store.dispatch(turnIdle("s1")));
  view.rerender(contents("s1"));
  fireEvent.keyDown(composer(), { key: "ArrowUp" });
  expect(composer()).toHaveValue("Describe these images");
  type("Later text-only message");
  submit();
  expect(screen.getByText("Later text-only message")).toBeInTheDocument();
  expect(screen.getAllByText(/images? attached$/)).toHaveLength(1);
  expect(store.getState().piRpc.sessions.s1.activityLog[1]).not.toHaveProperty("imageCount");
  const ids = sendInput.mock.calls.map((call) => call[4]);
  expect(ids.every(Boolean)).toBe(true);
  expect(new Set(ids).size).toBe(3);
});

const originalHitTest = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
afterEach(() => {
  if (originalHitTest) Object.defineProperty(document, "elementFromPoint", originalHitTest);
  else Reflect.deleteProperty(document, "elementFromPoint");
});

function nativeDropHarness() {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => composer(),
  });
  const listen = vi.mocked(chatDrop.listenChatDrop).mockResolvedValue(() => {});
  const hoverListen = vi.mocked(workspace.listenWorkspaceFileDrops).mockResolvedValue(() => {});
  const arm = vi.mocked(chatDrop.setChatDropTarget).mockResolvedValue(undefined);
  const claim = vi.mocked(chatDrop.claimChatDrop);
  const position = new PhysicalPosition(10, 10);
  return {
    claim,
    arm,
    hover: (type: "enter" | "leave") =>
      hoverListen.mock.lastCall?.[0](
        type === "enter" ? { type, position, paths: ["/from/finder"] } : { type },
      ),
    drop: (sessionId: string) => {
      const target = [...arm.mock.calls].reverse().find((call) => call[1] === sessionId)?.[0];
      if (!target) throw new Error("Drop target not armed");
      listen.mock.lastCall?.[0]({ target, ticket: "bounded-native-ticket", position });
    },
  };
}

async function stageDraftInFirstTab() {
  installResizeObserverMock();
  const native = nativeDropHarness();
  const store = createTestStore();
  for (const id of ["s1", "s2"]) {
    store.dispatch(sessionConnecting(id));
    store.dispatch(sessionConnected(id));
  }
  const tabs = (active: "s1" | "s2", firstOpen = true) => (
    <>
      {firstOpen && <PiHarnessPanel key="s1" sessionId="s1" isActive={active === "s1"} />}
      <PiHarnessPanel key="s2" sessionId="s2" isActive={active === "s2"} />
    </>
  );
  const view = renderWithProviders(tabs("s1"), { store });
  fireEvent.change(composer(), { target: { value: "Keep this draft" } });
  pasteImage(composer(), "pasted");
  await screen.findByRole("button", { name: "Remove pasted.png" });
  const file = { id: "file-id", name: "notes.txt", byteSize: 12 };
  native.claim.mockResolvedValueOnce({ attachments: [file], refused: [] });
  await waitFor(() => expect(native.arm).toHaveBeenCalledWith(expect.any(String), "s1"));
  act(() => native.drop("s1"));
  await screen.findByRole("button", { name: "Remove notes.txt" });
  return {
    store,
    show: (active: "s1" | "s2", firstOpen = true) => view.rerender(tabs(active, firstOpen)),
    file,
  };
}

it("keeps pasted images and dropped files only in their original tab's unsent draft", async () => {
  const { show, file } = await stageDraftInFirstTab();
  show("s2");
  expect(composer()).toHaveValue("");
  expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
  await act(async () => show("s1"));
  expect(composer()).toHaveValue("Keep this draft");
  expect(screen.getByRole("button", { name: "Remove pasted.png" })).toBeVisible();
  expect(screen.getByRole("button", { name: `Remove ${file.name}` })).toBeVisible();
  expect(deleteImage).not.toHaveBeenCalled();
  expect(chatDrop.releaseChatDrop).not.toHaveBeenCalledWith("s1", [file]);
  expect(sendInput).not.toHaveBeenCalled();
});

it.each(["conversation change", "disconnect", "close"] as const)(
  "discards both kinds of draft attachments on %s while the tab is inactive",
  async (boundary) => {
    const { store, show, file } = await stageDraftInFirstTab();
    show("s2");
    expect(deleteImage).not.toHaveBeenCalled();
    if (boundary === "close") {
      show("s2", false);
    } else {
      act(() =>
        store.dispatch(
          boundary === "disconnect"
            ? sessionDisconnected("s1")
            : sessionActivityIdentityChanged("s1"),
        ),
      );
    }
    await waitFor(() => {
      expect(deleteImage).toHaveBeenCalledExactlyOnceWith("/tmp/pasted.png");
      expect(chatDrop.releaseChatDrop).toHaveBeenCalledWith("s1", [file]);
    });
    show("s1");
    expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
  },
);

it("stages a mixed drop without replacing the draft and sends a file alone after removal", async () => {
  const native = nativeDropHarness();
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  let finish: (result: Awaited<ReturnType<typeof chatDrop.claimChatDrop>>) => void = () => {};
  native.claim.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  renderWithProviders(<Composer dropEnabled initialDraft="Keep this draft" />, { store });
  await waitFor(() => expect(native.arm).toHaveBeenCalledWith(expect.any(String), "s1"));
  composer().focus();
  native.hover("enter");
  expect(composer().closest(".pi-input-bar")).toHaveAttribute("data-chat-drop-active");
  native.hover("leave");
  expect(composer().closest(".pi-input-bar")).not.toHaveAttribute("data-chat-drop-active");
  act(() => native.drop("s1"));
  expect(composer()).toHaveFocus();
  expect(composer()).toHaveValue("Keep this draft");
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  fireEvent.keyDown(composer(), { key: "Enter" });
  expect(sendInput).not.toHaveBeenCalled();
  finish({
    attachments: [
      { id: "file-id", name: "notes.txt", byteSize: 12 },
      {
        id: "img-id",
        name: "pixel.png",
        byteSize: 68,
        mimeType: "image/png",
        previewUrl: "data:image/png;base64,AA==",
      },
    ],
    refused: ["missing.txt: file unavailable."],
  });
  fireEvent.click(await screen.findByRole("button", { name: "Remove pixel.png" }));
  expect(screen.getByRole("status")).toHaveTextContent("missing.txt");
  expect(composer()).toHaveValue("Keep this draft");
  expect(sendInput).not.toHaveBeenCalled();
  fireEvent.change(composer(), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(sendInput).toHaveBeenCalledExactlyOnceWith(
    "s1",
    "",
    undefined,
    true,
    expect.any(String),
    undefined,
    ["file-id"],
  );
  await waitFor(() => expect(chatDrop.releaseChatDrop).toHaveBeenCalledTimes(2));
});

it("releases a late drop to the session that owned it instead of the new draft", async () => {
  const native = nativeDropHarness();
  let finish: (result: Awaited<ReturnType<typeof chatDrop.claimChatDrop>>) => void = () => {};
  native.claim.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(sessionConnecting("s2"));
  const view = renderWithProviders(<Composer dropEnabled />, { store });
  await waitFor(() => expect(native.arm).toHaveBeenCalledWith(expect.any(String), "s1"));
  act(() => native.drop("s1"));
  view.rerender(<Composer dropEnabled sessionId="s2" />);
  const file = { id: "file-id", name: "old.txt", byteSize: 1 };
  finish({ attachments: [file], refused: [] });
  await waitFor(() => expect(chatDrop.releaseChatDrop).toHaveBeenCalledWith("s1", [file]));
  expect(screen.queryByRole("button", { name: "Remove old.txt" })).not.toBeInTheDocument();
  expect(sendInput).not.toHaveBeenCalled();
});
