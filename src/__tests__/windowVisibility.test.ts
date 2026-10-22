import { beforeEach, describe, expect, it, vi } from "vitest";
import { isWindowDisplayed } from "../services/window";

const native = vi.hoisted(() => ({ isVisible: vi.fn(), isMinimized: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => native }));
beforeEach(() => vi.resetAllMocks());
describe("native window display fact", () => {
  it.each([
    [true, false, true],
    [false, false, false],
    [true, true, false],
    [false, true, false],
  ])(
    "visible %s / minimized %s -> displayed %s (no focus dependency)",
    async (visible, minimized, displayed) => {
      native.isVisible.mockResolvedValue(visible);
      native.isMinimized.mockResolvedValue(minimized);
      await expect(isWindowDisplayed()).resolves.toBe(displayed);
      expect(native.isVisible).toHaveBeenCalledTimes(1);
      expect(native.isMinimized).toHaveBeenCalledTimes(1);
    },
  );
  it("does not guess visibility when native readback fails", async () => {
    native.isVisible.mockRejectedValue(new Error("native failure"));
    native.isMinimized.mockResolvedValue(false);
    await expect(isWindowDisplayed()).rejects.toThrow("native failure");
  });
});
