import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPickerModal } from "../components/PiModelPickerModal";
import { SessionTreeModal } from "../components/PiSessionTreeModal";

const { mockSendRaw } = vi.hoisted(() => ({ mockSendRaw: vi.fn() }));

vi.mock("../services/piRpc", () => ({
  piRpcSendRaw: (sessionId: string, json: string) => mockSendRaw(sessionId, json),
}));

describe("Pi model/session modals", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  it("ModelPickerModal renders provider/id and sends set_model", () => {
    render(
      <ModelPickerModal
        models={[
          { provider: "openai", id: "gpt-5" },
          { provider: "anthropic", id: "sonnet" },
        ]}
        sessionId="sid-1"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Select Model" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Filter Select Model" })).toBeTruthy();

    vi.runAllTimers();
    fireEvent.change(screen.getByPlaceholderText("Filter models..."), {
      target: { value: "gpt" },
    });
    fireEvent.click(screen.getByText("openai/gpt-5"));

    expect(mockSendRaw).toHaveBeenCalledWith(
      "sid-1",
      JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
  });

  it("SessionTreeModal renders tree rows and only branches non-current entries", () => {
    const onBranch = vi.fn();
    render(
      <SessionTreeModal
        entries={[
          {
            id: "root",
            parentId: null,
            type: "message",
            role: "user",
            text: "Start",
            isCurrent: false,
          },
          {
            id: "current",
            parentId: "root",
            type: "message",
            role: "assistant",
            text: "Current reply",
            isCurrent: true,
          },
          {
            id: "branch",
            parentId: "root",
            type: "message",
            role: "assistant",
            text: "Older branch",
            isCurrent: false,
          },
        ]}
        onBranch={onBranch}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Session Tree" })).toBeTruthy();

    vi.runAllTimers();
    expect(screen.getByText("‹ current")).toBeTruthy();
    fireEvent.click(screen.getByText("Current reply"));
    expect(onBranch).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Older branch"));
    expect(onBranch).toHaveBeenCalledWith("branch");
  });
});
