import { StrictMode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WebInspectorSettingsSection } from "../features/preferences/ui/WebInspectorSettingsSection";
import {
  getWebInspectorStatus,
  setWebInspectorEnabled,
  type WebInspectorStatus,
} from "../services/about";

vi.mock("../services/about", () => ({
  getWebInspectorStatus: vi.fn(),
  setWebInspectorEnabled: vi.fn(),
}));

const off: WebInspectorStatus = { available: true, enabled: false, reason: null };
const on: WebInspectorStatus = { ...off, enabled: true };
const toggle = () => screen.findByRole("switch", { name: "Web Inspector for heap snapshots" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getWebInspectorStatus).mockResolvedValue(off);
  vi.mocked(setWebInspectorEnabled).mockImplementation(async (enabled) => ({
    ...off,
    enabled,
  }));
});

function deferred() {
  let resolve!: (value: WebInspectorStatus) => void;
  const promise = new Promise<WebInspectorStatus>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("WebInspectorSettingsSection", () => {
  it("reads the native state first and applies acknowledged enable and disable", async () => {
    render(<WebInspectorSettingsSection />);
    const control = await toggle();
    await waitFor(() => expect(control).toBeEnabled());
    expect(control).not.toBeChecked();
    expect(setWebInspectorEnabled).not.toHaveBeenCalled();

    fireEvent.click(control);
    await waitFor(() => expect(control).toBeChecked());
    expect(screen.getByRole("status")).toHaveTextContent(
      "Inspection enabled. In Safari, choose Develop → this Mac → Pivan → the main WebView.",
    );

    fireEvent.click(control);
    await waitFor(() => expect(control).not.toBeChecked());
    expect(screen.queryByRole("status")).toBeNull();
    expect(setWebInspectorEnabled).toHaveBeenNthCalledWith(1, true);
    expect(setWebInspectorEnabled).toHaveBeenNthCalledWith(2, false);
  });

  it("shows an already enabled native state when Settings is reopened", async () => {
    vi.mocked(getWebInspectorStatus).mockResolvedValue(on);
    render(<WebInspectorSettingsSection />);
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
    expect(setWebInspectorEnabled).not.toHaveBeenCalled();
  });

  it("states the process lifetime and risk without a disclosure", async () => {
    render(<WebInspectorSettingsSection />);
    const description = (await toggle()).closest("label")!;
    for (const fact of [
      /until you turn it off or quit Pivan/,
      /off at every launch/,
      /session content/,
      /run code/,
    ]) {
      expect(description).toHaveTextContent(fact);
    }
    expect(description.closest("details")).toBeNull();
  });

  it("blocks duplicate requests and does not claim success before acknowledgement", async () => {
    const pending = deferred();
    vi.mocked(setWebInspectorEnabled).mockReturnValue(pending.promise);
    render(<WebInspectorSettingsSection />);
    const control = await toggle();
    await waitFor(() => expect(control).toBeEnabled());
    fireEvent.click(control);
    expect(control).toBeDisabled();
    fireEvent.click(control);
    expect(setWebInspectorEnabled).toHaveBeenCalledTimes(1);
    expect(control).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("Reading native inspection state…");
    await act(async () => pending.resolve(on));
    await waitFor(() => expect(control).toBeChecked());
    expect(control).toBeEnabled();
  });

  it("keeps the switch disabled while the initial native read is pending", async () => {
    const pending = deferred();
    vi.mocked(getWebInspectorStatus).mockReturnValue(pending.promise);
    render(<WebInspectorSettingsSection />);
    const control = await toggle();
    expect(control).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Reading native inspection state…");
    await act(async () => pending.resolve(off));
    await waitFor(() => expect(control).toBeEnabled());
  });

  it.each([
    "Web Inspector requires macOS 13.3 or newer and Safari.",
    "Web Inspector unavailable: " + "long-native-capability-detail/".repeat(20),
  ])("shows an unavailable reason and offers no toggle (%s)", async (reason) => {
    vi.mocked(getWebInspectorStatus).mockResolvedValue({
      available: false,
      enabled: false,
      reason,
    });
    render(<WebInspectorSettingsSection />);
    expect(await screen.findByText(reason)).toHaveAttribute("role", "status");
    expect(screen.getByRole("switch")).toBeDisabled();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("treats failure as unknown and re-reads instead of assuming a rollback", async () => {
    vi.mocked(setWebInspectorEnabled).mockRejectedValue(new Error("acknowledgement lost"));
    render(<WebInspectorSettingsSection />);
    const control = await toggle();
    await waitFor(() => expect(control).toBeEnabled());
    fireEvent.click(control);
    await screen.findByText(/Inspection state unknown: acknowledgement lost/);
    expect(control).toBeDisabled();
    vi.mocked(getWebInspectorStatus).mockResolvedValue(on);
    fireEvent.click(screen.getByRole("button", { name: "Refresh inspection state" }));
    await waitFor(() => expect(control).toBeChecked());
    expect(screen.queryByRole("button", { name: "Refresh inspection state" })).toBeNull();
  });

  it("offers a refresh when the first native read fails", async () => {
    vi.mocked(getWebInspectorStatus).mockRejectedValueOnce(new Error("no window"));
    render(<WebInspectorSettingsSection />);
    await screen.findByText(/Inspection state unknown: no window/);
    fireEvent.click(screen.getByRole("button", { name: "Refresh inspection state" }));
    await waitFor(() => expect(screen.getByRole("switch")).toBeEnabled());
  });

  it("ignores a late reply after unmount and reads native truth on reopen", async () => {
    const pending = deferred();
    vi.mocked(setWebInspectorEnabled).mockReturnValue(pending.promise);
    const first = render(<WebInspectorSettingsSection />);
    const control = await toggle();
    await waitFor(() => expect(control).toBeEnabled());
    fireEvent.click(control);
    first.unmount();
    await act(async () => pending.resolve(on));
    vi.mocked(getWebInspectorStatus).mockResolvedValue(on);
    render(<WebInspectorSettingsSection />);
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
    expect(setWebInspectorEnabled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("rejects stale initial reads across StrictMode cleanup", async () => {
    const stale = deferred();
    vi.mocked(getWebInspectorStatus).mockReturnValueOnce(stale.promise).mockResolvedValue(on);
    render(
      <StrictMode>
        <WebInspectorSettingsSection />
      </StrictMode>,
    );
    await waitFor(() => expect(screen.getByRole("switch")).toBeChecked());
    await act(async () => stale.resolve(off));
    expect(screen.getByRole("switch")).toBeChecked();
    expect(setWebInspectorEnabled).not.toHaveBeenCalled();
  });
});
