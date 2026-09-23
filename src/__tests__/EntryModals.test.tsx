import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement } from "react";
import { fireEvent, screen } from "@testing-library/react";
import { CreateEntryModal } from "../features/workspace/ui/CreateEntryModal";
import { DeleteEntryModal } from "../features/workspace/ui/DeleteEntryModal";
import {
  createEntryRequestSet,
  deleteEntryRequestSet,
} from "../features/workspace/state/modalSlice";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/index";

const thunkMocks = vi.hoisted(() => ({
  createEntry: vi.fn(() => ({ type: "modal/createEntry/mock" })),
  deleteEntry: vi.fn(() => ({ type: "modal/deleteEntry/mock" })),
}));

vi.mock("../features/workspace/state/fileEntryThunks", () => ({
  createEntry: thunkMocks.createEntry,
  deleteEntry: thunkMocks.deleteEntry,
}));

function renderWithStore(ui: ReactElement) {
  const store = createTestStore();
  const view = renderWithProviders(ui, { store });
  return view;
}

describe("CreateEntryModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when there is no create request", () => {
    const { container } = renderWithStore(<CreateEntryModal />);
    expect(container.firstChild).toBeNull();
  });

  it("renders directory and file title text from the request kind", () => {
    const { store, rerender } = renderWithStore(<CreateEntryModal />);

    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "directory", value: "" }));
    rerender(<CreateEntryModal />);
    expect(screen.getByText("New folder")).toBeDefined();

    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "md", value: "notes" }));
    rerender(<CreateEntryModal />);
    expect(screen.getByText("New .md file")).toBeDefined();
  });

  it("updates the create request value as the input changes", () => {
    const { store, rerender } = renderWithStore(<CreateEntryModal />);
    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "txt", value: "draft" }));
    rerender(<CreateEntryModal />);

    fireEvent.change(screen.getByDisplayValue("draft"), { target: { value: "final" } });

    expect(store.getState().modal.createEntryRequest).toEqual({
      parentPath: "/ws",
      kind: "txt",
      value: "final",
    });
  });

  it("closes on backdrop and cancel clicks", () => {
    const { store, container, rerender } = renderWithStore(<CreateEntryModal />);
    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "directory", value: "docs" }));
    rerender(<CreateEntryModal />);

    fireEvent.click(container.querySelector(".modal-backdrop")!);
    expect(store.getState().modal.createEntryRequest).toBeNull();

    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "directory", value: "docs" }));
    rerender(<CreateEntryModal />);
    fireEvent.click(screen.getByText("Cancel"));
    expect(store.getState().modal.createEntryRequest).toBeNull();
  });

  it("dispatches create on button click and Enter key", () => {
    const { store, container, rerender } = renderWithStore(<CreateEntryModal />);
    store.dispatch(createEntryRequestSet({ parentPath: "/ws", kind: "md", value: "notes" }));
    rerender(<CreateEntryModal />);

    fireEvent.click(screen.getByText("Create"));
    fireEvent.keyDown(container.querySelector(".modal-card")!, { key: "Enter" });

    expect(thunkMocks.createEntry).toHaveBeenCalledTimes(2);
  });
});

describe("DeleteEntryModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders nothing when there is no delete request", () => {
    const { container } = renderWithStore(<DeleteEntryModal />);
    expect(container.firstChild).toBeNull();
  });

  it("renders file and folder title text with the target basename", () => {
    const { store, rerender } = renderWithStore(<DeleteEntryModal />);

    store.dispatch(
      deleteEntryRequestSet({ parentPath: "/ws", targetPath: "/ws/notes.md", kind: "file" }),
    );
    rerender(<DeleteEntryModal />);
    expect(screen.getByText("Delete file")).toBeDefined();
    expect(screen.getByText("notes.md")).toBeDefined();

    store.dispatch(
      deleteEntryRequestSet({ parentPath: "/ws", targetPath: "/ws/docs", kind: "directory" }),
    );
    rerender(<DeleteEntryModal />);
    expect(screen.getByText("Delete folder")).toBeDefined();
    expect(screen.getByText("docs")).toBeDefined();
    expect(screen.getByText("This removes the folder and everything inside it.")).toBeDefined();
  });

  it("closes on backdrop and cancel clicks", () => {
    const { store, container, rerender } = renderWithStore(<DeleteEntryModal />);
    store.dispatch(
      deleteEntryRequestSet({ parentPath: "/ws", targetPath: "/ws/notes.md", kind: "file" }),
    );
    rerender(<DeleteEntryModal />);

    fireEvent.click(container.querySelector(".modal-backdrop")!);
    expect(store.getState().modal.deleteEntryRequest).toBeNull();

    store.dispatch(
      deleteEntryRequestSet({ parentPath: "/ws", targetPath: "/ws/notes.md", kind: "file" }),
    );
    rerender(<DeleteEntryModal />);
    fireEvent.click(screen.getByText("Cancel"));
    expect(store.getState().modal.deleteEntryRequest).toBeNull();
  });

  it("dispatches delete on button click", () => {
    const { store, rerender } = renderWithStore(<DeleteEntryModal />);
    store.dispatch(
      deleteEntryRequestSet({ parentPath: "/ws", targetPath: "/ws/notes.md", kind: "file" }),
    );
    rerender(<DeleteEntryModal />);

    fireEvent.click(screen.getByText("Delete"));

    expect(thunkMocks.deleteEntry).toHaveBeenCalledTimes(1);
  });
});
