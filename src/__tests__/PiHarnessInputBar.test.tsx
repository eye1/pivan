import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { PiHarnessInputBar } from "../features/session-interaction/ui/PiHarnessInputBar";

const queued = (
  status: "pending" | "queued" | "cancelling",
  mode: "steer" | "followUp" = "followUp",
) => ({
  requestId: "q1",
  mode,
  text: "please also update the docs",
  status,
});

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
  onSteer: vi.fn(),
};

const clipImage = {
  id: "img-1",
  name: "clip.png",
  mimeType: "image/png",
  byteSize: 2048,
  tempPath: "/tmp/pivan/clip.png",
  previewUrl: "blob:clip",
};

function renderInputBar(overrides: Partial<typeof baseProps> = {}) {
  const props = {
    ...baseProps,
    inputRef: { current: null },
    acRef: { current: null },
    onInputChange: vi.fn(),
    onKeyDown: vi.fn(),
    onSend: vi.fn(),
    onSteer: vi.fn(),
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

  it("shows Queue and Steer instead of Send while a turn runs, with the shortcuts as placeholder", () => {
    const { props } = renderInputBar({ isRunning: true, inputText: "next" });

    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter to queue · Option+Enter to steer")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Queue" })).toHaveAttribute(
      "title",
      "Queue as follow-up (Enter)",
    );
    expect(screen.getByRole("button", { name: "Steer" })).toHaveAttribute(
      "title",
      "Steer the current turn (Option+Enter)",
    );
    fireEvent.click(screen.getByRole("button", { name: "Queue" }));
    fireEvent.click(screen.getByRole("button", { name: "Steer" }));
    expect(props.onSend).toHaveBeenCalledOnce();
    expect(props.onSteer).toHaveBeenCalledOnce();
  });

  it("enables Queue and Steer for text, for images alone, and never for an empty composer", () => {
    const { rerender } = renderInputBar({ isRunning: true });
    expect(screen.getByRole("button", { name: "Queue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Steer" })).toBeDisabled();

    rerender(
      <PiHarnessInputBar
        {...baseProps}
        isRunning
        inputText="  "
        pendingImageAttachments={[clipImage]}
      />,
    );
    expect(screen.getByRole("button", { name: "Queue" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Steer" })).toBeEnabled();

    rerender(
      <PiHarnessInputBar
        {...baseProps}
        isRunning
        inputText="text and image"
        pendingImageAttachments={[clipImage]}
      />,
    );
    expect(screen.getByRole("button", { name: "Queue" })).toBeEnabled();
  });

  it("disables both actions while a message is queued and while disconnected", () => {
    const { rerender } = renderInputBar({
      isRunning: true,
      inputText: "hello",
      queue: { entry: queued("queued"), notice: null, cancelQueued: vi.fn() },
    });
    expect(screen.getByRole("button", { name: "Queue" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Steer" })).toBeDisabled();

    rerender(<PiHarnessInputBar {...baseProps} isRunning isConnected={false} inputText="hello" />);
    expect(screen.getByRole("button", { name: "Queue" })).toBeDisabled();
    expect(screen.getByPlaceholderText("Connecting...")).toBeDisabled();
  });

  it("keeps the idle and compacting bars to Send only with the usual placeholder", () => {
    const { rerender } = renderInputBar({ inputText: "hello" });
    expect(screen.queryByRole("button", { name: "Steer" })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Type a message for pi...")).toBeInTheDocument();

    rerender(<PiHarnessInputBar {...baseProps} isRunning isCompacting inputText="hello" />);
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Steer" })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Type a message for pi...")).toBeInTheDocument();
  });

  it("shows the image count on the queued row, and the image label when there is no text", () => {
    const { rerender } = renderInputBar({
      isRunning: true,
      queue: {
        entry: { ...queued("queued"), imageCount: 2 },
        notice: null,
        cancelQueued: vi.fn(),
      },
    });
    const row = screen.getByRole("status");
    expect(within(row).getByText("· 2 images")).toBeInTheDocument();

    rerender(
      <PiHarnessInputBar
        {...baseProps}
        isRunning
        queue={{
          entry: { ...queued("queued"), text: "", imageCount: 1 },
          notice: null,
          cancelQueued: vi.fn(),
        }}
      />,
    );
    const imageOnly = screen.getByRole("status");
    expect(within(imageOnly).getByText("1 image attached")).toBeInTheDocument();
    expect(within(imageOnly).queryByText(/·/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Edit queued follow-up message: 1 image attached/ }),
    ).toBeInTheDocument();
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

  it("shows the queued message with its mode, an Edit action and the Esc hint", () => {
    const cancelQueued = vi.fn();
    renderInputBar({
      isRunning: true,
      queue: { entry: queued("queued", "steer"), notice: null, cancelQueued },
    });

    expect(within(screen.getByRole("status")).getByText("Steer")).toBeInTheDocument();
    expect(screen.getByText("please also update the docs")).toHaveAttribute(
      "title",
      "please also update the docs",
    );
    expect(screen.getByText("Esc to cancel")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Edit queued steering message/ }));
    expect(cancelQueued).toHaveBeenCalledOnce();
  });

  it("labels follow-ups and disables Edit until Pi confirms or while cancelling", () => {
    const { rerender } = renderInputBar({
      isRunning: true,
      queue: { entry: queued("pending"), notice: null, cancelQueued: vi.fn() },
    });
    expect(screen.getByText("Follow-up")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Edit queued follow-up/ })).toBeDisabled();

    rerender(
      <PiHarnessInputBar
        {...baseProps}
        isRunning
        queue={{ entry: queued("cancelling"), notice: null, cancelQueued: vi.fn() }}
      />,
    );
    expect(screen.getByRole("button", { name: /Edit queued follow-up/ })).toBeDisabled();
  });

  it("shows no queued row when nothing is queued", () => {
    renderInputBar({ queue: { entry: undefined, notice: null, cancelQueued: vi.fn() } });
    expect(screen.queryByText("Esc to cancel")).not.toBeInTheDocument();
  });

  it("shows a quiet notice when a second message is refused", () => {
    renderInputBar({
      isRunning: true,
      queue: {
        entry: queued("queued"),
        notice: "One message is already queued — edit or press Esc to cancel it.",
        cancelQueued: vi.fn(),
      },
    });
    expect(screen.getByText(/One message is already queued/)).toBeInTheDocument();
  });
});
