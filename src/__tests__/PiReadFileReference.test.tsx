import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PiReadFileReference } from "../features/session-interaction/ui/PiReadFileReference";
import { openFile } from "../features/editor/commands";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/index";

vi.mock("../features/editor/commands", () => ({
  openFile: vi.fn((payload) => ({ type: "tabs/openFile", payload })),
}));

const openFileMock = vi.mocked(openFile);

describe("PiReadFileReference", () => {
  it("renders path/meta and dispatches read-only cockpit-source openFile", () => {
    const store = createTestStore();
    const dispatchSpy = vi.spyOn(store, "dispatch");
    renderWithProviders(<PiReadFileReference filePath="/workspace/src/App.tsx" meta="12 lines" />, {
      store,
    });

    expect(screen.getByText("/workspace/src/App.tsx")).toBeInTheDocument();
    expect(screen.getByText("12 lines")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open read file" }));

    expect(openFileMock).toHaveBeenCalledWith({
      path: "/workspace/src/App.tsx",
      source: "task-cockpit",
    });
    expect(dispatchSpy).toHaveBeenCalledWith({
      type: "tabs/openFile",
      payload: { path: "/workspace/src/App.tsx", source: "task-cockpit" },
    });
  });

  it("omits optional meta when absent", () => {
    renderWithProviders(<PiReadFileReference filePath="/workspace/README.md" />);

    expect(screen.getByText("/workspace/README.md")).toBeInTheDocument();
    expect(document.querySelector(".pi-tool-meta")).not.toBeInTheDocument();
  });
});
