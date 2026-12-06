import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QuitConfirmation } from "../components/QuitConfirmation";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/index";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";

const mocks = vi.hoisted(() => ({
  handler: null as null | ((id: number) => void),
  resolve: vi.fn<(...args: [number, string]) => Promise<void>>(),
  unlisten: vi.fn(),
}));
vi.mock("../services/quitConfirmation", () => ({
  onQuitConfirmationRequested: vi.fn(async (handler: (id: number) => void) => {
    mocks.handler = handler;
    return mocks.unlisten;
  }),
  resolveQuitConfirmation: mocks.resolve,
}));

function UnderlyingModal({ onClose }: { onClose: () => void }) {
  useModalEscapeClose(onClose);
  return <button>Underlying action</button>;
}

function setup(sessions: number[] = [], onClose = vi.fn()) {
  const store = createTestStore();
  for (const id of sessions)
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: id, rpcSessionId: `rpc${id}` }));
  const view = renderWithProviders(
    <>
      <UnderlyingModal onClose={onClose} />
      <QuitConfirmation />
    </>,
    { store },
  );
  return { ...view, onClose };
}

async function request(id = 1) {
  await act(async () => {
    mocks.handler?.(id);
  });
}

beforeEach(() => {
  mocks.handler = null;
  mocks.resolve.mockReset().mockResolvedValue();
  mocks.unlisten.mockClear();
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});

describe("quit confirmation", () => {
  it("renders once, acknowledges after display, and focuses Quit", async () => {
    setup();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await request();
    await request();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Quit" })).toHaveFocus();
    expect(mocks.resolve).toHaveBeenCalledExactlyOnceWith(1, "acknowledge");
    fireEvent.click(screen.getByRole("button", { name: "Quit" }));
    expect(mocks.resolve).toHaveBeenLastCalledWith(1, "confirm");
  });

  it.each([0, 1, 3])("shows the same title and buttons with %i sessions", async (count) => {
    setup(Array.from({ length: count }, (_, index) => index + 1));
    await request();
    const dialog = screen.getByRole("alertdialog", { name: "Are you sure?" });
    expect(within(dialog).getByRole("heading", { name: "Are you sure?" })).toBeVisible();
    expect(dialog).toHaveTextContent(/^Are you sure\?CancelQuit$/);
    expect(dialog).not.toHaveAttribute("aria-describedby");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Quit" })).toBeVisible();
  });

  it("Cancel dismisses, restores focus and permits the next request", async () => {
    setup();
    const underlying = screen.getByRole("button", { name: "Underlying action" });
    underlying.focus();
    await request();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(mocks.resolve).toHaveBeenLastCalledWith(1, "cancel");
    await waitFor(() => expect(underlying).toHaveFocus());
    await request(2);
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(mocks.resolve).toHaveBeenLastCalledWith(2, "acknowledge");
  });

  it("Escape cancels only the quit dialog, leaving the underlying modal intact", async () => {
    const { onClose } = setup();
    const underlying = screen.getByRole("button", { name: "Underlying action" });
    underlying.focus();
    await request();

    await act(async () => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(underlying).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.resolve).toHaveBeenLastCalledWith(1, "cancel");

    fireEvent.keyDown(underlying, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("Enter on the initially focused Quit confirms exactly once", async () => {
    setup();
    await request();
    fireEvent.keyDown(screen.getByRole("button", { name: "Quit" }), { key: "Enter" });
    expect(mocks.resolve.mock.calls.filter(([, action]) => action === "confirm")).toEqual([
      [1, "confirm"],
    ]);
  });

  it("keeps the dialog usable after a failed response", async () => {
    setup();
    await request();
    mocks.resolve.mockRejectedValueOnce(new Error("unavailable"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
  });

  it("disposes the native listener", async () => {
    const { unmount } = setup();
    await act(async () => {});
    unmount();
    expect(mocks.unlisten).toHaveBeenCalledOnce();
  });
});
