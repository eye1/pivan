import { waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { startFileWatcherListener } from "../app/events/fileWatcher";
import { useAppListeners } from "../hooks/useAppListeners";
import { renderHookWithProviders } from "./test-utils";

vi.mock("../app/events/fileWatcher", () => ({
  startFileWatcherListener: vi.fn(),
  startFileWatcherScope: vi.fn(),
  requestStartupStaleDevProcessCleanup: vi.fn(),
}));
vi.mock(import("../features/git/commands"), async (importOriginal) => ({
  ...(await importOriginal()),
  startGitBackgroundProjection: vi.fn(async () => () => {}),
}));

it("reports the original watcher subscription failure", async () => {
  const cause = new Error("native event registration failed");
  vi.mocked(startFileWatcherListener).mockRejectedValueOnce(cause);
  const report = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    renderHookWithProviders(useAppListeners);
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith("File watcher subscription failed", cause),
    );
  } finally {
    report.mockRestore();
  }
});
