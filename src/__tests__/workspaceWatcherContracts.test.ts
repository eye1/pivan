import { afterEach, expect, it, vi } from "vitest";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { createWatcherQueue } from "../features/workspace/application/watcherQueue";
import {
  checkoutForPath,
  visibleSourceCheckout,
} from "../features/workspace/domain/sourceCapabilities";
import { subscribeFileWatcher } from "../services/fileWatcher";
import { readSourceCatalog, readSourceDirectory } from "../services/sourceBrowser";
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});
function queue() {
  vi.useFakeTimers();
  return createWatcherQueue(
    {
      now: () => Date.now(),
      schedule: (callback, delay) => {
        const id = setTimeout(callback, delay);
        return () => clearTimeout(id);
      },
    },
    { scheduled: vi.fn(), dispatched: vi.fn() },
  );
}
it("bounds sustained keyed refresh while keeping independent final quiet-window reads", async () => {
  const work = vi.fn();
  const settle = vi.fn();
  const q = queue();
  for (let i = 0; i < 7; i++) {
    q.schedule("refresh", work);
    q.schedule("settle", settle, 250, null);
    await vi.advanceTimersByTimeAsync(40);
  }
  expect(work).toHaveBeenCalledTimes(1);
  expect(settle).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(210);
  expect(settle).toHaveBeenCalledTimes(1);
  q.dispose();
});
it("disposes every queued key and rejects subsequent scheduling, without cancelling running work", async () => {
  const q = queue();
  const work = vi.fn();
  q.schedule("a", work);
  q.schedule("b", work, 1000, 5000);
  q.dispose();
  q.dispose();
  q.schedule("c", work);
  await vi.advanceTimersByTimeAsync(6000);
  expect(work).not.toHaveBeenCalled();
});
it("does not cancel an already-started asynchronous operation on disposal", async () => {
  const q = queue();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const completed = vi.fn();
  q.schedule("read", () => {
    void pending.then(completed);
  });
  await vi.advanceTimersByTimeAsync(50);
  q.dispose();
  finish();
  await pending;
  expect(completed).toHaveBeenCalledTimes(1);
});
it("preserves path segment capability matching and collapsed ancestor suspension", () => {
  const catalog = [{ path: "/repos/app", repository: "app" }];
  expect(checkoutForPath(catalog, "/repos/app-foreign/x")).toBeUndefined();
  expect(checkoutForPath(catalog, "/repos/app/a")).toBe(catalog[0]);
  expect(
    visibleSourceCheckout(catalog, ["pivan:repository:app", "/repos/app"], "/repos/app/a/b"),
  ).toBeUndefined();
  expect(
    visibleSourceCheckout(
      catalog,
      ["pivan:repository:app", "/repos/app", "/repos/app/a"],
      "/repos/app/a/b",
    ),
  ).toBe(catalog[0]);
});
it("adapts exact native event names/payloads and makes transport cleanup idempotent", async () => {
  const unlisten = vi.fn();
  vi.mocked(listen).mockResolvedValue(unlisten);
  const handlers = { fileChanged: vi.fn(), directoryChanged: vi.fn(), gitMetadataChanged: vi.fn() };
  const dispose = await subscribeFileWatcher(handlers);
  expect(vi.mocked(listen).mock.calls.map(([name]) => name)).toEqual([
    "file-changed",
    "directory-changed",
    "git-metadata-changed",
  ]);
  const payload = { path: "/ws/README.md", kind: "modified" };
  const callback = vi.mocked(listen).mock.calls[0][1];
  callback({ event: "file-changed", id: 1, payload });
  expect(handlers.fileChanged).toHaveBeenCalledWith(payload);
  dispose();
  dispose();
  callback({ event: "file-changed", id: 2, payload });
  expect(handlers.fileChanged).toHaveBeenCalledTimes(1);
  expect(unlisten).toHaveBeenCalledTimes(3);
});
it("releases partial native registration on subscription rejection", async () => {
  const unlisten = vi.fn();
  vi.mocked(listen)
    .mockResolvedValueOnce(unlisten)
    .mockRejectedValueOnce(new Error("registration failed"));
  await expect(
    subscribeFileWatcher({
      fileChanged: vi.fn(),
      directoryChanged: vi.fn(),
      gitMetadataChanged: vi.fn(),
    }),
  ).rejects.toThrow("registration failed");
  expect(unlisten).toHaveBeenCalledTimes(1);
});
it("keeps catalog/list native payloads and rejection compatible with story doubles", async () => {
  const catalog = [{ path: "/repos/app", repository: "app", name: "app", kind: "primary" }];
  vi.mocked(invoke).mockResolvedValueOnce(catalog);
  expect(await readSourceCatalog()).toEqual(catalog);
  expect(invoke).toHaveBeenLastCalledWith("source_browser", { request: { operation: "catalog" } });
  vi.mocked(invoke).mockRejectedValueOnce(new Error("foreign checkout/path"));
  await expect(readSourceDirectory("/foreign", "/foreign/x")).rejects.toThrow(
    "foreign checkout/path",
  );
  expect(invoke).toHaveBeenLastCalledWith("source_browser", {
    request: { operation: "list", checkout: "/foreign", path: "/foreign/x" },
  });
});
