import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SmokeScreenshots as ScreenshotViewer } from "../features/cockpit/ui/SmokeScreenshots";
import { useSmokeScreenshotList } from "../features/cockpit/hooks/useSmokeScreenshotList";

function SmokeScreenshots(props: { workspaceRoot: string | null; taskPath: string | null }) {
  const metadata = useSmokeScreenshotList(props.workspaceRoot, props.taskPath);
  const [selection, setSelection] = useState<{
    taskPath: string | null;
    name: string;
    presentation: "gallery" | "detail";
  } | null>(null);
  return (
    <ScreenshotViewer
      {...props}
      metadata={metadata}
      sessionKey="test-session"
      selectedName={selection?.taskPath === props.taskPath ? selection.name : null}
      presentation={selection?.taskPath === props.taskPath ? selection.presentation : "gallery"}
      onSelected={(name, presentation) =>
        setSelection({ taskPath: props.taskPath, name, presentation })
      }
    />
  );
}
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
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  vi.mocked(listTaskScreenshots).mockResolvedValue([]);
  vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,proof");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("local Smoke Screenshots", () => {
  it("retains controlled intent across hidden/error/empty metadata, reorder and replacement versions", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png"), image("b.png")]);
    render(<SmokeScreenshots {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await tick();
    expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await tick(4000);
    expect(screen.queryByRole("img")).toBeNull();
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await tick();
    expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");
    vi.mocked(listTaskScreenshots).mockRejectedValue(new Error("list unavailable"));
    await tick(2000);
    expect(screen.getByRole("alert")).toHaveTextContent("list unavailable");
    expect(screen.queryByRole("img")).toBeNull();
    vi.mocked(listTaskScreenshots).mockResolvedValue([
      image("new.png"),
      image("b.png", "2"),
      image("a.png"),
    ]);
    await tick(2000);
    expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");
    expect(screen.getByText("2 / 3")).toBeTruthy();
    expect(readTaskScreenshot).toHaveBeenLastCalledWith(
      props.workspaceRoot,
      props.taskPath,
      "b.png",
      "2",
    );
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    await tick(2000);
    expect(screen.getByRole("img")).toHaveAttribute("alt", "a.png");
    vi.mocked(listTaskScreenshots).mockResolvedValue([]);
    await tick(2000);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText(/No smoke screenshots yet/)).toBeTruthy();
  });
  it("does not read screenshots without a Cockpit task", async () => {
    render(<SmokeScreenshots {...props} taskPath={null} />);
    await tick();
    expect(screen.getByText("Select a Cockpit task to view smoke screenshots.")).toBeTruthy();
    expect(listTaskScreenshots).not.toHaveBeenCalled();
  });

  it("groups compact navigation, count and discoverable filename in one header", async () => {
    const longName = `${"long-unbroken-filename-".repeat(12)}.png`;
    vi.mocked(listTaskScreenshots).mockResolvedValue([
      image("first.png"),
      image(longName),
      image("last.png"),
    ]);
    render(<SmokeScreenshots {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Open first.png" }));
    await tick();
    const previous = screen.getByRole("button", { name: "Previous" });
    const next = screen.getByRole("button", { name: "Next" });
    const header = previous.closest(".smoke-screenshots-controls");
    for (const button of [previous, next]) {
      expect(button.classList.contains("secondary-button")).toBe(true);
      expect(button.classList.contains("compact-button")).toBe(true);
      expect(button.getAttribute("type")).toBe("button");
      expect(header?.contains(button)).toBe(true);
    }
    expect(header?.contains(screen.getByText("1 / 3"))).toBe(true);
    expect(header?.contains(screen.getByText("first.png"))).toBe(true);
    expect(previous.hasAttribute("disabled")).toBe(true);
    expect(next.hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText(/Local smoke evidence is temporary/)).toBeNull();

    fireEvent.click(next);
    await tick();
    expect(header?.contains(screen.getByText("2 / 3"))).toBe(true);
    expect(header?.contains(screen.getByTitle(longName))).toBe(true);
    expect(screen.getByTitle(longName).textContent).toBe(longName);
    expect(screen.getByRole("img").getAttribute("alt")).toBe(longName);
    expect(previous.hasAttribute("disabled")).toBe(false);
    expect(next.hasAttribute("disabled")).toBe(false);

    fireEvent.click(next);
    await tick();
    expect(header?.contains(screen.getByText("3 / 3"))).toBe(true);
    expect(header?.contains(screen.getByTitle("last.png"))).toBe(true);
    expect(next.hasAttribute("disabled")).toBe(true);
    fireEvent.click(previous);
    await tick();
    expect(screen.getByText("2 / 3")).toBeTruthy();
  });

  it("keeps a single-image header and loading state truthful", async () => {
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("single.png")]);
    vi.mocked(readTaskScreenshot).mockReturnValue(new Promise(() => {}));
    render(<SmokeScreenshots {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Open single.png" }));
    await tick();
    expect(screen.getByText("1 / 1")).toBeTruthy();
    expect(screen.getByTitle("single.png")).toBeTruthy();
    expect(screen.getByText("Loading screenshot…")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("button", { name: "Previous" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "Next" }).hasAttribute("disabled")).toBe(true);
  });

  it("discovers arrivals from empty, preserves selection and navigates boundaries", async () => {
    render(<SmokeScreenshots {...props} />);
    await tick();
    expect(screen.getByText(/No smoke screenshots yet/)).toBeTruthy();
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    await tick(2000);
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
    await tick();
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
    fireEvent.click(screen.getByRole("button", { name: "Open old.png" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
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
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
    await tick();
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    await tick(2000);
    expect(readTaskScreenshot).toHaveBeenCalledTimes(1);
    view.unmount();
    render(<SmokeScreenshots {...props} />);
    await tick();
    expect(listTaskScreenshots).toHaveBeenCalledTimes(3);
  });

  it("invalidates changed versions and discards pending bytes across hide/return", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    let resolveOld!: (data: string) => void;
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png")]);
    vi.mocked(readTaskScreenshot).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveOld = resolve;
      }),
    );
    render(<SmokeScreenshots {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
    await tick();
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await tick();
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await tick();
    expect(readTaskScreenshot).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveOld("data:image/png;base64,old");
    });
    expect(screen.getByRole("img")).toHaveAttribute("src", "data:image/png;base64,proof");
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("a.png", "2")]);
    vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,new");
    await tick(2000);
    expect(readTaskScreenshot).toHaveBeenLastCalledWith(
      props.workspaceRoot,
      props.taskPath,
      "a.png",
      "2",
    );
    expect(screen.getByRole("img")).toHaveAttribute("src", "data:image/png;base64,new");
  });

  it("exposes listing/read/decode errors without stale evidence and recovers", async () => {
    vi.mocked(listTaskScreenshots).mockResolvedValue([image("bad.png")]);
    vi.mocked(readTaskScreenshot).mockRejectedValue(new Error("corrupt image"));
    render(<SmokeScreenshots {...props} />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Open bad.png" }));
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
