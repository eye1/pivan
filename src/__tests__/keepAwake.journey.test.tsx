import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KeepAwakeButton } from "../features/preferences/ui/KeepAwakeButton";
import type { KeepAwakeStatus } from "../services/keepAwake";

const native = vi.hoisted(() => ({
  readKeepAwakeStatus: vi.fn<() => Promise<KeepAwakeStatus>>(),
  setKeepAwakeEnabled: vi.fn<(enabled: boolean) => Promise<void>>(),
  listenKeepAwakeStatus: vi.fn<(changed: () => void) => Promise<() => void>>(),
}));
vi.mock("../services/keepAwake", () => native);

let status: KeepAwakeStatus;
let changed: () => void;
const unsubscribe = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  status = { enabled: false, holding: false };
  native.readKeepAwakeStatus.mockImplementation(async () => status);
  native.listenKeepAwakeStatus.mockImplementation(async (handler) => {
    changed = handler;
    return unsubscribe;
  });
  native.setKeepAwakeEnabled.mockImplementation(async (enabled) => {
    status = { enabled, holding: false };
    changed();
  });
});

afterEach(cleanup);

it("uses a focusable native toggle and follows the three confirmed states", async () => {
  const view = render(<KeepAwakeButton />);
  expect(screen.getByRole("button", { name: /Loading/ })).toBeDisabled();
  const off = await screen.findByRole("button", { name: /Off/, pressed: false });
  expect(off).toBeInstanceOf(HTMLButtonElement);
  off.focus();
  expect(off).toHaveFocus();
  fireEvent.click(off, { detail: 0 });
  const on = await screen.findByRole("button", { name: /On.*needs AC power/, pressed: true });
  expect(native.setKeepAwakeEnabled).toHaveBeenCalledWith(true);
  expect(on.querySelector("circle")).toHaveAttribute("fill", "none");
  await act(async () => {
    status = { enabled: true, holding: true };
    changed();
  });
  const holding = screen.getByRole("button", { name: /Keeping your Mac awake/, pressed: true });
  expect(holding.querySelector("circle")).toHaveAttribute("fill", "currentColor");
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

it("loads the saved setting and keeps the last confirmation if saving fails", async () => {
  status = { enabled: true, holding: false };
  let rejectSave: (reason: Error) => void = () => undefined;
  native.setKeepAwakeEnabled.mockReturnValue(
    new Promise((_, reject) => {
      rejectSave = reject;
    }),
  );
  render(<KeepAwakeButton />);
  const on = await screen.findByRole("button", { name: /On.*needs AC power/, pressed: true });
  fireEvent.click(on);
  expect(on).toBeDisabled();
  await act(async () => rejectSave(new Error("Could not save setting")));
  expect(screen.getByRole("status")).toHaveTextContent("Could not save setting");
  await waitFor(() => expect(on).toBeEnabled());
  expect(on).toHaveAttribute("aria-pressed", "true");
});

it.each([
  [{ enabled: false, holding: false }, "Keep Mac awake while sessions run: Off"],
  [
    { enabled: true, holding: false },
    "Keep Mac awake while sessions run: On. With the lid closed, this needs AC power.",
  ],
  [
    { enabled: true, holding: true, lid: "covered" },
    "Keeping your Mac awake while sessions run, even with the lid closed.",
  ],
  [
    { enabled: true, holding: true, lid: "onBattery" },
    "Keeping your Mac awake while sessions run. On battery, closing the lid lets it sleep.",
  ],
  [
    { enabled: true, holding: true },
    "Keeping your Mac awake while sessions run. Closing the lid lets it sleep.",
  ],
] satisfies [KeepAwakeStatus, string][])("describes %o", async (confirmed, name) => {
  status = confirmed;
  render(<KeepAwakeButton />);
  expect(await screen.findByRole("button", { name })).toHaveAttribute("title", name);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("shows a failed lid part with the badge and keeps the idle hold", async () => {
  status = {
    enabled: true,
    holding: true,
    lid: "failed",
    error: "Could not keep the Mac awake with the lid closed.",
  };
  render(<KeepAwakeButton />);
  const button = await screen.findByRole("button", {
    name: "Keeping your Mac awake while sessions run. Closing the lid lets it sleep.",
  });
  expect(screen.getByRole("status")).toHaveTextContent(status.error ?? "");
  expect(button).toHaveAccessibleDescription(/with the lid closed/);
  expect(button.querySelector("circle")).toHaveAttribute("fill", "currentColor");
});
