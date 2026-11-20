import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SmokeScreenshots } from "../features/cockpit/ui/SmokeScreenshots";
import { readTaskScreenshot, type TaskScreenshot } from "../services/workspace";

vi.mock("../services/workspace", () => ({
  readTaskScreenshot: vi.fn<typeof readTaskScreenshot>(),
}));
const files: TaskScreenshot[] = Array.from({ length: 40 }, (_, i) => ({
  name: `image-${i}.png`,
  version: "1",
  modifiedMs: i,
  size: 100,
}));
const observers: Observer[] = [];
class Observer {
  target: Element | null = null;
  constructor(private notify: (entries: { isIntersecting: boolean }[]) => void) {
    observers.push(this);
  }
  observe(target: Element) {
    this.target = target;
  }
  disconnect() {
    this.target = null;
  }
  visible(value = true) {
    this.notify([{ isIntersecting: value }]);
  }
}
function Surface({
  metadata = files,
  taskPath = "/ws/epics/E0001-test/T0001-test",
}: {
  metadata?: TaskScreenshot[];
  taskPath?: string;
}) {
  const [selection, select] = useState<{ name: string; presentation: "gallery" | "detail" } | null>(
    null,
  );
  return (
    <SmokeScreenshots
      workspaceRoot="/ws"
      taskPath={taskPath}
      sessionKey="session"
      metadata={{ files: metadata, error: null, known: true }}
      selectedName={selection?.name ?? null}
      presentation={selection?.presentation ?? "gallery"}
      onSelected={(name, presentation) => select({ name, presentation })}
    />
  );
}
const settle = () =>
  act(async () => {
    await Promise.resolve();
  });
beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = 800;
      naturalHeight = 600;
      decode = () => Promise.resolve();
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((callback) =>
    callback(new Blob(["preview"])),
  );
  vi.stubGlobal(
    "URL",
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }),
  );
  vi.mocked(readTaskScreenshot).mockReset().mockResolvedValue("data:image/png;base64,proof");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Smoke gallery", () => {
  it("opens the exact thumbnail, scopes keys, does not wrap, and restores scroll/focus on both returns", async () => {
    render(<Surface />);
    expect(screen.getAllByRole("button")).toHaveLength(40);
    expect(readTaskScreenshot).not.toHaveBeenCalled();
    const gallery = document.querySelector<HTMLDivElement>(".smoke-screenshots-gallery")!;
    gallery.scrollTop = 720;
    fireEvent.click(screen.getByRole("button", { name: "Open image-25.png" }));
    await settle();
    expect(screen.getByRole("img")).toHaveAttribute("alt", "image-25.png");
    const back = screen.getByRole("button", { name: "Back" });
    expect(back).toHaveFocus();
    for (const modifier of ["ctrlKey", "metaKey", "shiftKey", "altKey", "isComposing"])
      fireEvent.keyDown(back, { key: "ArrowRight", [modifier]: true });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(screen.getByText("26 / 40")).toBeTruthy();
    fireEvent.keyDown(back, { key: "ArrowRight" });
    await settle();
    expect(screen.getByRole("img")).toHaveAttribute("alt", "image-26.png");
    fireEvent.keyDown(back, { key: "ArrowLeft" });
    fireEvent.click(back);
    expect(gallery.scrollTop).toBe(720);
    expect(screen.getByRole("button", { name: "Open image-25.png" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Open image-0.png" }));
    await settle();
    fireEvent.keyDown(screen.getByRole("button", { name: "Back" }), { key: "ArrowLeft" });
    expect(screen.getByText("1 / 40")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();
    expect(
      fireEvent.keyDown(screen.getByRole("button", { name: "Back" }), { key: "Backspace" }),
    ).toBe(false);
    expect(gallery.scrollTop).toBe(720);
    fireEvent.click(screen.getByRole("button", { name: "Open image-39.png" }));
    await settle();
    fireEvent.keyDown(screen.getByRole("button", { name: "Back" }), { key: "ArrowRight" });
    expect(screen.getByText("40 / 40")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    for (const tag of ["input", "textarea", "select", "div"]) {
      const input = document.createElement(tag);
      if (tag === "div") input.setAttribute("contenteditable", "true");
      document.querySelector(".smoke-screenshots-detail")!.append(input);
      fireEvent.keyDown(input, { key: "Backspace" });
      expect(screen.getByRole("button", { name: "Back" })).toBeTruthy();
      input.remove();
    }
  });

  it("retains a three-read ceiling during scrolling, drops queued/offscreen work and revokes previews", async () => {
    const pending: Array<(data: string) => void> = [];
    vi.mocked(readTaskScreenshot).mockImplementation(
      () => new Promise((resolve) => pending.push(resolve)),
    );
    const view = render(<Surface />);
    act(() => observers.slice(0, 10).forEach((observer) => observer.visible()));
    expect(readTaskScreenshot).toHaveBeenCalledTimes(3);
    act(() => {
      observers.slice(0, 10).forEach((observer) => observer.visible(false));
      observers.slice(25, 30).forEach((observer) => observer.visible());
    });
    expect(readTaskScreenshot).toHaveBeenCalledTimes(3);
    await act(async () =>
      pending.splice(0).forEach((resolve) => resolve("data:image/png;base64,old")),
    );
    expect(readTaskScreenshot).toHaveBeenCalledTimes(6);
    expect(
      vi
        .mocked(readTaskScreenshot)
        .mock.calls.slice(3)
        .map((call) => call[2]),
    ).toEqual(["image-25.png", "image-26.png", "image-27.png"]);
    await act(async () =>
      pending.splice(0).forEach((resolve) => resolve("data:image/png;base64,new")),
    );
    expect(URL.createObjectURL).toHaveBeenCalledTimes(3);
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(3);
    await act(async () => pending.splice(0).forEach((resolve) => resolve("late")));
    expect(URL.createObjectURL).toHaveBeenCalledTimes(3);
  });

  it("isolates failed previews, updates versions, and rejects old-context completions", async () => {
    let oldResolve!: (data: string) => void;
    vi.mocked(readTaskScreenshot).mockImplementation((_root, _task, name) =>
      name === "image-0.png" ? Promise.reject(new Error("corrupt")) : Promise.resolve("proof"),
    );
    const view = render(<Surface />);
    act(() => observers.slice(0, 2).forEach((observer) => observer.visible()));
    await settle();
    expect(screen.getByText("Preview unavailable")).toHaveAttribute("title", "Error: corrupt");
    expect(
      screen.getByRole("button", { name: "Open image-1.png" }).querySelector("img"),
    ).toBeTruthy();
    vi.mocked(readTaskScreenshot).mockReturnValue(
      new Promise((resolve) => {
        oldResolve = resolve;
      }),
    );
    view.rerender(<Surface metadata={files.map((file) => ({ ...file, version: "2" }))} />);
    await settle();
    expect(readTaskScreenshot).toHaveBeenLastCalledWith(
      "/ws",
      "/ws/epics/E0001-test/T0001-test",
      "image-1.png",
      "2",
    );
    view.rerender(<Surface taskPath="/ws/epics/E0001-test/T0002-other" metadata={[]} />);
    await act(async () => oldResolve("late"));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText(/No smoke screenshots yet/)).toBeTruthy();
  });

  it("reports preview decode failure and rejects hidden completions without starting new reads", async () => {
    vi.stubGlobal(
      "Image",
      class {
        src = "";
        decode = () => Promise.reject(new Error("decode failed"));
      },
    );
    const view = render(<Surface />);
    act(() => observers[0].visible());
    await settle();
    expect(screen.getByText("Preview unavailable")).toHaveAttribute(
      "title",
      "Error: decode failed",
    );
    const pending: Array<(data: string) => void> = [];
    vi.mocked(readTaskScreenshot).mockImplementation(
      () =>
        new Promise((done) => {
          pending.push(done);
        }),
    );
    act(() => observers.slice(1, 10).forEach((observer) => observer.visible()));
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => observers[10].visible());
    expect(readTaskScreenshot).toHaveBeenCalledTimes(4);
    await act(async () => pending.forEach((resolve) => resolve("hidden bytes")));
    expect(readTaskScreenshot).toHaveBeenCalledTimes(4);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    view.rerender(<Surface metadata={[]} />);
    visibility.mockReturnValue("visible");
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("returns to an available thumbnail if the selected file disappeared", async () => {
    const view = render(<Surface />);
    fireEvent.click(screen.getByRole("button", { name: "Open image-25.png" }));
    await settle();
    view.rerender(<Surface metadata={[files[0]]} />);
    await settle();
    expect(screen.getByRole("img")).toHaveAttribute("alt", "image-0.png");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("button", { name: "Open image-0.png" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Open image-0.png" }));
    view.rerender(<Surface metadata={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(document.querySelector(".smoke-screenshots-gallery")).toHaveFocus();
  });
});
