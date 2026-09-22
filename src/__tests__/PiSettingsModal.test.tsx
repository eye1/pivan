import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsModal } from "../features/session-interaction/ui/PiSettingsModal";

const { mockSendRaw } = vi.hoisted(() => ({ mockSendRaw: vi.fn() }));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcSendRaw: (sessionId: string, json: string) => mockSendRaw(sessionId, json),
}));

describe("SettingsModal", () => {
  it("toggles boolean settings and changes thinking level", () => {
    const onClose = vi.fn();
    render(
      <SettingsModal
        settings={{
          autoRetry: true,
          thinkingLevel: "medium",
          retries: 3,
        }}
        thinkingLevels={["minimal", "medium", "high"]}
        sessionId="sid-1"
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(screen.getByText("AI session")).toBeTruthy();
    expect(screen.getByText("Boolean setting")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: /Thinking Level/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("checkbox", { name: /Auto Retry/i }));
    expect(mockSendRaw).toHaveBeenCalledWith(
      "sid-1",
      JSON.stringify({ type: "set_setting", key: "autoRetry", value: false }),
    );

    fireEvent.change(screen.getByRole("combobox", { name: /Thinking Level/i }), {
      target: { value: "high" },
    });
    expect(mockSendRaw).toHaveBeenCalledWith(
      "sid-1",
      JSON.stringify({ type: "set_setting", key: "thinkingLevel", value: "high" }),
    );

    expect(screen.getByText("Retries")).toBeTruthy();
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("closes via button, backdrop click, and Escape while focused in controls", () => {
    const onClose = vi.fn();
    const { container } = render(
      <SettingsModal settings={{ autoRetry: true }} sessionId="sid-1" onClose={onClose} />,
    );

    fireEvent.click(screen.getByText("Close"));
    fireEvent.click(container.querySelector(".modal-backdrop")!);
    screen.getByRole("checkbox").focus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
