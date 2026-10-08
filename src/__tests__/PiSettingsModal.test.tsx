import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PiConfigSettingsSection } from "../features/preferences/ui/PiConfigSettingsSection";
import { validatedPiConfigSnapshot, type PiConfigControls } from "../shared/piConfigControls";

const { read, write } = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock("../services/piRpc", () => ({
  piRpcGetConfigControls: read,
  piRpcSetConfigControl: write,
}));
const settings: PiConfigControls = {
  compactionEnabled: true,
  retryEnabled: true,
  hideThinking: false,
  enableSkillCommands: true,
  autoResizeImages: true,
  blockImages: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  read.mockResolvedValue({ settings });
});

describe("Pi global controls in App Settings", () => {
  it("loads all six scoped controls with no session and excludes thinking defaults", async () => {
    render(<PiConfigSettingsSection focusOnOpen={false} />);
    await screen.findByRole("checkbox", { name: "Automatic compaction" });
    expect(read).toHaveBeenCalledExactlyOnceWith();
    expect(screen.getAllByRole("checkbox")).toHaveLength(6);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText(/Existing sessions are not updated/)).toBeTruthy();
  });
  it("serializes writes and shows only confirmed updated values", async () => {
    let resolve!: (value: { settings: PiConfigControls }) => void;
    write.mockImplementation(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    render(<PiConfigSettingsSection focusOnOpen={false} />);
    const toggle = await screen.findByRole("checkbox", { name: "Automatic retry" });
    fireEvent.click(toggle);
    expect(write).toHaveBeenCalledExactlyOnceWith("retryEnabled", false);
    expect(toggle).toBeChecked();
    for (const checkbox of screen.getAllByRole("checkbox")) expect(checkbox).toBeDisabled();
    await act(async () => resolve({ settings: { ...settings, retryEnabled: false } }));
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/Pi configuration saved/)).toBeTruthy();
  });
  it("retains confirmed values on failed write, requires reload and never reports success", async () => {
    write.mockRejectedValue(new Error("configuration is busy"));
    render(<PiConfigSettingsSection focusOnOpen={false} />);
    const toggle = await screen.findByRole("checkbox", { name: "Block images" });
    fireEvent.click(toggle);
    await screen.findByRole("alert");
    expect(toggle).not.toBeChecked();
    expect(screen.queryByText(/Pi configuration saved/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload Pi configuration" }));
    await waitFor(() => expect(toggle).not.toBeDisabled());
  });
  it("shows loading/read failure and recovers through explicit reload", async () => {
    read.mockRejectedValueOnce(new Error("malformed configuration"));
    render(<PiConfigSettingsSection focusOnOpen={true} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading Pi configuration");
    expect(await screen.findByRole("alert")).toHaveTextContent("malformed configuration");
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload Pi configuration" }));
    await screen.findByRole("checkbox", { name: "Automatic compaction" });
  });
  it("rejects incomplete and incorrectly typed native snapshots", () => {
    expect(() => validatedPiConfigSnapshot(null)).toThrow();
    expect(() =>
      validatedPiConfigSnapshot({ settings: { ...settings, retryEnabled: "true" } }),
    ).toThrow("retryEnabled");
    expect(() => validatedPiConfigSnapshot({ settings: { thinkingLevel: "high" } })).toThrow();
    expect(validatedPiConfigSnapshot({ settings })).toEqual({ settings });
  });
});
