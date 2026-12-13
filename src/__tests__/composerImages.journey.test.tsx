import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { sessionConnecting, turnIdle } from "../features/session-interaction/state/piRpcSlice";
import { derivePromptHistoryEntriesFromActivityLog } from "../features/session-interaction/domain/piPromptHistory";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { useAppSelector } from "../store/hooks";
import { Composer, composer, deleteImage, pasteImage, sendInput } from "./factories/composerDom";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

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
