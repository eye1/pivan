import { fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { PiHarnessInputBar } from "../features/session-interaction/ui/PiHarnessInputBar";

const baseProps: ComponentProps<typeof PiHarnessInputBar> = {
  inputRef: { current: null },
  acRef: { current: null },
  inputText: "",
  isConnected: true,
  isRunning: false,
  isCompacting: false,
  showAutocomplete: false,
  autocompleteItems: [],
  autocompleteIdx: -1,
  onInputChange: vi.fn(),
  onKeyDown: vi.fn(),
  onSend: vi.fn(),
};

function renderInputBar(overrides: Partial<typeof baseProps> = {}) {
  const props = {
    ...baseProps,
    inputRef: { current: null },
    acRef: { current: null },
    onInputChange: vi.fn(),
    onKeyDown: vi.fn(),
    onSend: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<PiHarnessInputBar {...props} />) };
}

describe("PiHarnessInputBar", () => {
  it("reflects connection placeholder and disables input while disconnected", () => {
    renderInputBar({ isConnected: false });

    expect(screen.getByPlaceholderText("Connecting...")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("enables send only for connected idle non-compacting nonblank input", () => {
    const { rerender } = renderInputBar({ inputText: "  hello pi  " });
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();

    rerender(<PiHarnessInputBar {...baseProps} inputText="hello" isRunning />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    rerender(<PiHarnessInputBar {...baseProps} inputText="hello" isCompacting />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    rerender(<PiHarnessInputBar {...baseProps} inputText="   " />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    rerender(
      <PiHarnessInputBar
        {...baseProps}
        inputText="   "
        pendingImageAttachments={[
          {
            id: "img-1",
            name: "clip.png",
            mimeType: "image/png",
            byteSize: 2048,
            tempPath: "/tmp/pivan/clip.png",
            previewUrl: "blob:clip",
          },
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  });

  it("passes textarea changes, paste, keydown events, and send clicks to callbacks", () => {
    const onPaste = vi.fn();
    const { props } = renderInputBar({ inputText: "draft", onPaste });
    const textarea = screen.getByPlaceholderText("Type a message for pi...");

    fireEvent.change(textarea, { target: { value: "next draft" } });
    fireEvent.paste(textarea, { clipboardData: { files: [] } });
    fireEvent.keyDown(textarea, { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(props.onInputChange).toHaveBeenCalledWith("next draft");
    expect(onPaste).toHaveBeenCalled();
    expect(props.onKeyDown).toHaveBeenCalled();
    expect(props.onSend).toHaveBeenCalledOnce();
  });

  it("renders pending image attachments with metadata and remove controls", () => {
    const onRemoveImageAttachment = vi.fn();
    renderInputBar({
      pendingImageAttachments: [
        {
          id: "img-1",
          name: "clip.png",
          mimeType: "image/png",
          byteSize: 2048,
          tempPath: "/tmp/pivan/clip.png",
          previewUrl: "blob:clip",
        },
      ],
      onRemoveImageAttachment,
    });

    expect(screen.getByLabelText("1 pending image attachment")).toBeInTheDocument();
    expect(screen.getByText("clip.png")).toBeInTheDocument();
    expect(screen.getByText("image/png · 2.0 KiB")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove clip.png" }));

    expect(onRemoveImageAttachment).toHaveBeenCalledWith("img-1");
  });

  it("renders autocomplete source badges and selects entries on mousedown", () => {
    const { props } = renderInputBar({
      showAutocomplete: true,
      autocompleteIdx: 1,
      autocompleteItems: [
        { name: "extension-command", description: "From extension", source: "extension" },
        { name: "builtin-command", description: "Built in", source: "" },
      ],
    });

    expect(screen.getByText("/extension-command")).toBeInTheDocument();
    expect(screen.getByText("/builtin-command").closest("div")).toHaveClass(
      "pi-autocomplete-selected",
    );
    expect(screen.getByText("E")).toHaveClass("pi-ac-source-extension");
    expect(screen.getByText("B")).toHaveClass("pi-ac-source-builtin");

    fireEvent.mouseDown(screen.getByText("/builtin-command"));

    expect(props.onInputChange).toHaveBeenCalledWith("/builtin-command ");
  });
});
