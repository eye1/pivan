import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SmokeScreenshots } from "../features/cockpit/ui/SmokeScreenshots";
import { listTaskScreenshots, readTaskScreenshot } from "../services/workspace";

vi.mock("../services/workspace", () => ({
  listTaskScreenshots: vi.fn(),
  readTaskScreenshot: vi.fn(),
}));
const image = (name: string, version = "1") => ({ name, version, modifiedMs: 1, size: 10 });
const props = { workspaceRoot: "/ws", taskPath: "/ws/epics/E0005-test/T1180-test" };
async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(listTaskScreenshots).mockResolvedValue([]);
  vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,proof");
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("local Smoke Screenshots", () => {
  it("discovers arrivals from empty, preserves selection and navigates boundaries", async () => {
    render(<SmokeScreenshots {...props} />);
    await tick();
    expect(screen.getByText(/No smoke screenshots yet/)).toBeTruthy();
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    await tick(2000);
    expect(screen.getByRole("img").getAttribute("alt")).toBe("a.png");
    expect(screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(true);
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png"), image("b.png")]);
    await tick(2000);
    expect(screen.getByRole("img").getAttribute("alt")).toBe("a.png");
    expect(screen.getByText("1 / 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await tick();
    expect(screen.getByRole("img").getAttribute("alt")).toBe("b.png");
    expect(screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true);
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    await tick(2000);
    expect(screen.getByRole("img").getAttribute("alt")).toBe("a.png");
    vi.mocked(listTaskScreenshots).mockResolvedValue([]);
    await tick(2000);
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("clears bytes and rejects late old-task reads; unmount stops refresh", async () => {
    let resolveOld!: (data: string) => void;
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("old.png")]);
    vi.mocked(readTaskScreenshot).mockReturnValue(
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
    );
    const view = render(<SmokeScreenshots {...props} />);
    await tick();
    vi.mocked(listTaskScreenshots).mockResolvedValue([]);
    view.rerender(<SmokeScreenshots {...props} taskPath="/ws/epics/E0005-test/T1181-test" />);
    await tick();
    await act(async () => {
      resolveOld("data:image/png;base64,old");
    });
    expect(screen.queryByRole("img")).toBeNull();
    view.unmount();
    const calls = vi.mocked(listTaskScreenshots).mock.calls.length;
    await tick(6000);
    expect(listTaskScreenshots).toHaveBeenCalledTimes(calls);
  });

  it("pauses hidden work, clears decoded resources and discovers updates on return", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    render(<SmokeScreenshots {...props} />);
    await tick();
    const calls = vi.mocked(listTaskScreenshots).mock.calls.length;
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await tick(6000);
    expect(screen.queryByRole("img")).toBeNull();
    expect(listTaskScreenshots).toHaveBeenCalledTimes(calls);
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png", "2")]);
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await tick();
    expect(readTaskScreenshot).toHaveBeenLastCalledWith(
      props.workspaceRoot,
      props.taskPath,
      "a.png",
      "2",
    );
    expect(screen.getByRole("img")).toBeTruthy();
  });

  it("does not duplicate slow discovery or unchanged selected image reads", async () => {
    let resolveList!: (files: ReturnType<typeof image>[]) => void;
    vi.mocked(listTaskScreenshots).mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      }),
    );
    const view = render(<SmokeScreenshots {...props} />);
    await tick(6000);
    expect(listTaskScreenshots).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveList([image("a.png")]);
    });
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    await tick(2000);
    expect(readTaskScreenshot).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<SmokeScreenshots {...props} />);
    await tick();
    expect(listTaskScreenshots).toHaveBeenCalledTimes(3);
  });

  it("exposes listing/read/decode errors without stale evidence and recovers", async () => {
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("bad.png")]);
    vi.mocked(readTaskScreenshot).mockRejectedValue(new Error("corrupt image"));
    render(<SmokeScreenshots {...props} />);
    await tick();
    expect(screen.getByRole("alert").textContent).toContain("corrupt image");
    vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,proof");
    await tick(2000);
    fireEvent.error(screen.getByRole("img"));
    expect(screen.queryByRole("img")).toBeNull();
    vi.mocked(listTaskScreenshots).mockRejectedValue(new Error("permission denied"));
    await tick(2000);
    expect(screen.getByRole("alert").textContent).toContain("permission denied");
  });
});
