import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebInspectorControl } from "../features/preferences/ui/WebInspectorControl";
import {
  getWebInspectorStatus,
  setWebInspectorEnabled,
  type WebInspectorStatus,
} from "../services/about";

vi.mock("../services/about", () => ({
  getWebInspectorStatus: vi.fn(),
  setWebInspectorEnabled: vi.fn(),
}));
const disabled: WebInspectorStatus = { available: true, enabled: false, reason: null };
const enabled: WebInspectorStatus = { ...disabled, enabled: true };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getWebInspectorStatus).mockResolvedValue(disabled);
  vi.mocked(setWebInspectorEnabled).mockImplementation(async (value) => ({
    ...disabled,
    enabled: value,
  }));
});

function deferred() {
  let resolve!: (value: WebInspectorStatus) => void;
  const promise = new Promise<WebInspectorStatus>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("WebInspectorControl", () => {
  it("starts from native truth without opting in and supports acknowledged enable/disable", async () => {
    render(<WebInspectorControl />);
    fireEvent.click(await screen.findByRole("button", { name: "Enable Web Inspector" }));
    fireEvent.click(await screen.findByRole("button", { name: "Disable Web Inspector" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Enable Web Inspector" })).toBeEnabled(),
    );
    expect(screen.queryByText("Inspection disabled.")).toBeNull();
    expect(document.querySelector('[aria-live="polite"]')).toBeEmptyDOMElement();
    expect(setWebInspectorEnabled).toHaveBeenNthCalledWith(1, true);
    expect(setWebInspectorEnabled).toHaveBeenNthCalledWith(2, false);
  });

  it("keeps all caution facts visible without a disclosure", async () => {
    render(<WebInspectorControl />);
    await screen.findByRole("button", { name: "Enable Web Inspector" });
    const group = screen.getByRole("group", { name: "Web Inspector" });
    expect(group).toHaveClass("about-inspector");
    expect(group).toContainElement(
      screen.getByRole("heading", { level: 4, name: "Web Inspector memory capture" }),
    );
    const caution = screen.getByText(/Off by default/);
    expect(group).toContainElement(caution);
    expect(group).toContainElement(screen.getByRole("button", { name: "Enable Web Inspector" }));
    for (const fact of [
      /trusted local diagnostics only/i,
      /session text\/secrets/,
      /run code/,
      /increase memory use/,
      /until disabled or Pivan exits/,
      /not when About closes/,
    ]) {
      expect(caution).toHaveTextContent(fact);
    }
    expect(caution.closest("details")).toBeNull();
    expect(screen.queryByRole("button", { name: /details|expand/i })).toBeNull();
  });

  it("blocks duplicate requests and does not claim success before native acknowledgement", async () => {
    const pending = deferred();
    vi.mocked(setWebInspectorEnabled).mockReturnValue(pending.promise);
    render(<WebInspectorControl />);
    const button = await screen.findByRole("button", { name: "Enable Web Inspector" });
    expect(setWebInspectorEnabled).not.toHaveBeenCalled();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(screen.getByText("Reading native inspection state…")).toBeInTheDocument();
    expect(setWebInspectorEnabled).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Inspection enabled/)).toBeNull();
    await act(async () => pending.resolve(enabled));
    expect(await screen.findByRole("button", { name: "Disable Web Inspector" })).toBeEnabled();
  });

  it("keeps the named group and caution visible while the initial native read is pending", async () => {
    const pending = deferred();
    vi.mocked(getWebInspectorStatus).mockReturnValue(pending.promise);
    render(<WebInspectorControl />);
    const group = screen.getByRole("group", { name: "Web Inspector" });
    expect(group).toHaveTextContent("Reading native inspection state…");
    expect(group).toHaveTextContent("Off by default.");
    expect(screen.queryByRole("button")).toBeNull();
    await act(async () => pending.resolve(disabled));
    expect(await screen.findByRole("button", { name: "Enable Web Inspector" })).toBeEnabled();
    expect(setWebInspectorEnabled).not.toHaveBeenCalled();
  });

  it.each([
    "Requires macOS 13.3",
    "Web Inspector unavailable: " + "long-native-capability-detail/".repeat(20),
  ])("retains an unavailable reason without an enable control (%s)", async (reason) => {
    vi.mocked(getWebInspectorStatus).mockResolvedValue({
      available: false,
      enabled: false,
      reason,
    });
    render(<WebInspectorControl />);
    expect(await screen.findByText(reason)).toHaveAttribute("aria-live", "polite");
    expect(screen.getByRole("group", { name: "Web Inspector" })).toHaveTextContent(reason);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("treats failure as unknown and re-reads instead of assuming rollback", async () => {
    vi.mocked(setWebInspectorEnabled).mockRejectedValue(new Error("acknowledgement lost"));
    render(<WebInspectorControl />);
    fireEvent.click(await screen.findByRole("button", { name: "Enable Web Inspector" }));
    await screen.findByText(/Inspection state unknown: acknowledgement lost/);
    vi.mocked(getWebInspectorStatus).mockResolvedValue(enabled);
    fireEvent.click(screen.getByRole("button", { name: "Refresh inspection state" }));
    await screen.findByRole("button", { name: "Disable Web Inspector" });
  });

  it("disposes late UI results without undoing explicit process-lived inspection", async () => {
    const pending = deferred();
    vi.mocked(setWebInspectorEnabled).mockReturnValue(pending.promise);
    const first = render(<WebInspectorControl />);
    fireEvent.click(await screen.findByRole("button", { name: "Enable Web Inspector" }));
    first.unmount();
    await act(async () => pending.resolve(enabled));
    vi.mocked(getWebInspectorStatus).mockResolvedValue(enabled);
    render(<WebInspectorControl />);
    await screen.findByRole("button", { name: "Disable Web Inspector" });
    expect(setWebInspectorEnabled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("rejects stale initial reads across StrictMode cleanup", async () => {
    const stale = deferred();
    vi.mocked(getWebInspectorStatus).mockReturnValueOnce(stale.promise).mockResolvedValue(enabled);
    render(
      <StrictMode>
        <WebInspectorControl />
      </StrictMode>,
    );
    await screen.findByRole("button", { name: "Disable Web Inspector" });
    await act(async () => stale.resolve(disabled));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Disable Web Inspector" })).toBeEnabled(),
    );
    expect(setWebInspectorEnabled).not.toHaveBeenCalled();
  });
});
