import { expect, it, vi } from "vitest";
import { createWorkspaceReset } from "../features/preferences/application/resetWorkspaceSelection";

it("runs only once while pending and stays closed to duplicate confirms while restarting", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const reset = vi.fn(() => pending);
  const confirm = createWorkspaceReset(reset);
  const result = confirm();
  expect(confirm()).toBeNull();
  finish();
  await expect(result).resolves.toEqual({
    kind: "restarting",
    message: "Workspace selection cleared. Restarting Pivan…",
  });
  expect(confirm()).toBeNull();
  expect(reset).toHaveBeenCalledTimes(1);
});

it("reports preparation failure and admits a new deliberate confirm", async () => {
  const reset = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("disk denied"))
    .mockResolvedValueOnce(undefined);
  const confirm = createWorkspaceReset(reset);
  await expect(confirm()).resolves.toEqual({
    kind: "failed",
    message: "Failed to reset workspace selection: disk denied",
  });
  await expect(confirm()).resolves.toMatchObject({ kind: "restarting" });
  expect(reset).toHaveBeenCalledTimes(2);
});
