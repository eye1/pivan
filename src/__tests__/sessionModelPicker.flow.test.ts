import { expect, it, vi } from "vitest";
import { createSessionModelPicker } from "../features/session-interaction/application/sessionModelPicker";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import type { AvailableModel } from "../types/piRpc";
import { deferred } from "./factories/sessionEventAdapterHarness";

vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
const old = { provider: "fixture", id: "old" };
const added = { provider: "fixture", id: "new" };

it("refreshes the shared catalog and lazily reloads each live session once in both directions", async () => {
  const baseline = modelChoices.refreshRevision();
  const live = () => {
    const read = vi.fn(async (_reload: boolean) => [old]);
    const picker = createSessionModelPicker({
      read,
      revision: () => modelChoices.refreshRevision() - baseline,
      refreshAll: modelChoices.refresh,
    });
    picker.open();
    picker.close();
    return { picker, read };
  };
  const a = live();
  const b = live();
  const snapshots = vi.mocked(piRpcGetAvailableModelsSnapshot);
  snapshots.mockReset().mockResolvedValue({ models: [old] });
  const key = "fixture-catalog";
  let release = modelChoices.subscribe(key, false, () => undefined);
  await vi.waitFor(() => expect(modelChoices.read(key).models).toEqual([old]));
  release();
  snapshots.mockResolvedValue({ models: [old, added] });
  a.picker.refresh();
  expect(a.read).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
  expect(b.read).toHaveBeenCalledTimes(1);
  release = modelChoices.subscribe(key, false, () => undefined);
  await vi.waitFor(() => expect(modelChoices.read(key).models).toEqual([old, added]));
  expect(snapshots).toHaveBeenCalledTimes(2);
  b.picker.open();
  expect(b.read).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
  await vi.waitFor(() => expect(b.picker.read().loading).toBe(false));
  b.picker.close();
  b.picker.open();
  expect(b.read).toHaveBeenCalledTimes(2);

  modelChoices.refresh();
  expect(a.read).toHaveBeenCalledTimes(2);
  a.picker.open();
  expect(a.read).toHaveBeenCalledTimes(3);
  expect(a.read).toHaveBeenLastCalledWith(true, expect.any(AbortSignal));
  release();
});

it("keeps selectable previous rows through failure and never reopens a dismissed picker", async () => {
  const stalled = deferred<AvailableModel[]>();
  const read = vi.fn().mockResolvedValueOnce([old]).mockReturnValueOnce(stalled.promise);
  const refreshAll = vi.fn();
  const picker = createSessionModelPicker({ read, revision: () => 0, refreshAll });
  picker.open();
  await vi.waitFor(() => expect(picker.read().models).toEqual([old]));
  picker.refresh();
  picker.refresh();
  expect(refreshAll).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(2);
  expect(picker.read()).toMatchObject({ loading: true, cached: true, models: [old] });
  picker.close();
  stalled.reject(new Error("synthetic timeout"));
  await vi.waitFor(() => expect(picker.read().loading).toBe(false));
  expect(picker.read()).toMatchObject({ open: false, cached: true, models: [old] });
  picker.open();
  expect(picker.read().warning).not.toBeNull();
});

it("cancels the originating session's read on exit and discards a late reply", async () => {
  const result = deferred<AvailableModel[]>();
  const read = vi.fn((_reload: boolean, _signal: AbortSignal) => result.promise);
  const picker = createSessionModelPicker({ read, revision: () => 1, refreshAll: vi.fn() });
  picker.open();
  const [, signal] = read.mock.calls[0];
  picker.dispose();
  expect(signal.aborted).toBe(true);
  result.resolve([added]);
  await result.promise;
  expect(picker.read()).toMatchObject({ open: false, loading: false, models: [] });
});
