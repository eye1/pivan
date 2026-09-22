import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelPickerModal } from "../features/session-interaction/ui/PiModelPickerModal";
import { SessionTreeModal } from "../features/session-interaction/ui/PiSessionTreeModal";

const { mockSendRaw } = vi.hoisted(() => ({ mockSendRaw: vi.fn() }));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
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

  it("ModelPickerModal filters by provider, id, and provider/id", () => {
    const models = [
      { provider: "openai", id: "gpt-5" },
      { provider: "anthropic", id: "claude-sonnet" },
      { provider: "google", id: "gemini-pro" },
    ];

    const { rerender } = render(
      <ModelPickerModal models={models} sessionId="sid-1" onClose={vi.fn()} />,
    );
    vi.runAllTimers();
    fireEvent.change(screen.getByPlaceholderText("Filter models..."), {
      target: { value: "ANTHROPIC" },
    });
    expect(screen.getByText("anthropic/claude-sonnet")).toBeTruthy();
    expect(screen.queryByText("openai/gpt-5")).toBeNull();

    rerender(<ModelPickerModal models={models} sessionId="sid-1" onClose={vi.fn()} />);
    vi.runAllTimers();
    fireEvent.change(screen.getByPlaceholderText("Filter models..."), {
      target: { value: "gemini" },
    });
    expect(screen.getByText("google/gemini-pro")).toBeTruthy();
    expect(screen.queryByText("anthropic/claude-sonnet")).toBeNull();

    rerender(<ModelPickerModal models={models} sessionId="sid-1" onClose={vi.fn()} />);
    vi.runAllTimers();
    fireEvent.change(screen.getByPlaceholderText("Filter models..."), {
      target: { value: "openai/gpt" },
    });
    expect(screen.getByText("openai/gpt-5")).toBeTruthy();
    expect(screen.queryByText("google/gemini-pro")).toBeNull();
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
