import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useActivityAutoScroll } from "../features/session-interaction/hooks/useActivityAutoScroll";
import { flushAnimationFrames, installResizeObserverMock } from "./test-utils";

function Transcript({
  name = "Session",
  enabled = true,
  retained = false,
  version = 0,
  showLatest,
}: {
  name?: string;
  enabled?: boolean;
  retained?: boolean;
  version?: number;
  showLatest?: number;
}) {
  const {
    activityFeedRef,
    activityFeedContentRef,
    handleScroll,
    handleActivityWheel,
    handleActivityKeyDown,
    handleActivityPointerDown,
  } = useActivityAutoScroll({ activityVersion: version, enabled, showLatest });
  return enabled || retained ? (
    <div
      role="region"
      aria-label={name}
      ref={activityFeedRef}
      onScroll={handleScroll}
      onWheel={handleActivityWheel}
      onKeyDown={handleActivityKeyDown}
      onPointerDown={handleActivityPointerDown}
    >
      <div ref={activityFeedContentRef}>
        <button>Transcript control</button>
      </div>
    </div>
  ) : null;
}

const viewport = () => screen.getByRole<HTMLDivElement>("region");
const frames = (count?: number) => act(() => flushAnimationFrames(count));
function geometry(feed: HTMLDivElement, scrollHeight: number, clientHeight = 500) {
  Object.defineProperties(feed, {
    scrollHeight: { value: scrollHeight, configurable: true },
    clientHeight: { value: clientHeight, configurable: true },
  });
}
function watchTop(feed: HTMLDivElement, value: number) {
  const set = vi.fn((next: number) => {
    value = next;
  });
  Object.defineProperty(feed, "scrollTop", { get: () => value, set });
  return set;
}
function scrollTo(feed: HTMLDivElement, top: number, deltaY?: number) {
  if (deltaY !== undefined) fireEvent.wheel(feed, { deltaY });
  feed.scrollTop = top;
  fireEvent.scroll(feed);
}
async function pinned() {
  const resize = installResizeObserverMock().triggerResize;
  const view = render(<Transcript />);
  const feed = viewport();
  geometry(feed, 1000);
  await frames();
  return { ...view, feed, resize };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("skips a no-op write and coalesces burst activity into one bottom write", async () => {
  const { rerender, feed } = await pinned();
  const set = watchTop(feed, 500);
  rerender(<Transcript version={1} />);
  await frames();
  expect(set).not.toHaveBeenCalled();
  expect(feed.scrollTop).toBe(500);
  geometry(feed, 1600);
  for (let version = 2; version < 10; version++) rerender(<Transcript version={version} />);
  await frames();
  expect(set).toHaveBeenCalledExactlyOnceWith(1100);
});

it("settles layout that grows a frame after the activity update", async () => {
  const { rerender, feed } = await pinned();
  const set = watchTop(feed, 500);
  rerender(<Transcript version={1} />);
  await frames(1);
  expect(set).not.toHaveBeenCalled();
  geometry(feed, 1600);
  await frames(1);
  expect(set).toHaveBeenCalledExactlyOnceWith(1100);
});

it("does not write while the document is hidden", async () => {
  const { rerender, feed } = await pinned();
  const set = watchTop(feed, 500);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  geometry(feed, 1600);
  rerender(<Transcript version={1} />);
  await frames();
  expect(set).not.toHaveBeenCalled();
  expect(feed.scrollTop).toBe(500);
});

it.each([0, 1])(
  "follows already-present content on activation (activity version %s)",
  async (version) => {
    installResizeObserverMock();
    const { rerender } = render(<Transcript enabled={false} />);
    rerender(<Transcript version={version} />);
    const feed = viewport();
    geometry(feed, 1600);
    const set = watchTop(feed, 300);
    await frames();
    expect(set).toHaveBeenCalledExactlyOnceWith(1100);
  },
);

it.each([false, true])(
  "restores manual scrollback on a fresh feed after detach (clamped=%s)",
  async (clamped) => {
    const { rerender, feed } = await pinned();
    scrollTo(feed, 300, -20);
    if (clamped) feed.scrollTop = 0;
    rerender(<Transcript enabled={false} />);
    rerender(<Transcript />);
    const restored = viewport();
    expect(restored).not.toBe(feed);
    geometry(restored, 1600);
    const set = watchTop(restored, 0);
    await frames();
    expect(set).toHaveBeenCalledExactlyOnceWith(300);
  },
);

it("keeps independent A/B reading offsets and clamping does not resume following", async () => {
  const resize = installResizeObserverMock().triggerResize;
  const panels = (active: string) => (
    <>
      <Transcript name="A" enabled={active === "A"} />
      <Transcript name="B" enabled={active === "B"} />
    </>
  );
  const { rerender } = render(panels("A"));
  for (const [active, top] of [
    ["A", 300],
    ["B", 600],
  ] as const) {
    rerender(panels(active));
    const feed = viewport();
    geometry(feed, 1600);
    await frames();
    fireEvent.keyDown(feed, { key: "PageUp" });
    scrollTo(feed, top);
  }
  for (const [active, top] of [
    ["A", 300],
    ["B", 600],
    ["A", 300],
  ] as const) {
    rerender(panels(active));
    const feed = viewport();
    expect(feed.scrollTop).toBe(0);
    geometry(feed, 1800);
    await resize();
    expect(feed.scrollTop).toBe(top);
  }
  rerender(panels("B"));
  rerender(panels("A"));
  const feed = viewport();
  geometry(feed, 600);
  await resize();
  expect(feed.scrollTop).toBe(100);
  fireEvent.scroll(feed);
  geometry(feed, 1800);
  await resize();
  expect(feed.scrollTop).toBe(100);
});

it.each([false, true])(
  "reconciles a retained feed after its dock moves (following=%s)",
  async (following) => {
    const { rerender, feed } = await pinned();
    if (!following) scrollTo(feed, 300, -20);
    const set = watchTop(feed, feed.scrollTop);

    rerender(<Transcript retained enabled={false} />);
    expect(viewport()).toBe(feed);
    geometry(feed, 4300, 4200);
    scrollTo(feed, 0);
    set.mockClear();
    await frames();
    expect(set).not.toHaveBeenCalled();

    geometry(feed, 1600);
    rerender(<Transcript retained version={1} />);
    fireEvent.scroll(feed);
    await frames();
    expect(set).toHaveBeenCalledExactlyOnceWith(following ? 1100 : 300);
  },
);

it("pauses even close to bottom and resumes only on a user return to bottom", async () => {
  const { feed, resize } = await pinned();
  scrollTo(feed, 480, -20);
  geometry(feed, 1400);
  await resize();
  expect(feed.scrollTop).toBe(480);
  scrollTo(feed, 900, 20);
  geometry(feed, 1600);
  await resize();
  expect(feed.scrollTop).toBe(1100);
});

it.each([
  ["pinned", 900],
  ["manual wheel", 300],
  ["non-user scroll", 900],
  ["interactive child click", 900],
  ["scrollbar drag", 300],
])("responds to tool-output resize after %s", async (gesture, top) => {
  const { feed, resize } = await pinned();
  if (gesture === "manual wheel") scrollTo(feed, 300, -20);
  if (gesture === "non-user scroll") scrollTo(feed, 300);
  if (gesture === "interactive child click") {
    fireEvent.pointerDown(screen.getByRole("button"));
    scrollTo(feed, 300);
  }
  if (gesture === "scrollbar drag") {
    fireEvent.pointerDown(feed);
    scrollTo(feed, 300);
    fireEvent.pointerUp(window);
  }
  geometry(feed, 1400);
  await resize();
  expect(feed.scrollTop).toBe(top);
});

it.each([true, false])(
  "observes idle questionnaire DOM growth without overriding manual scrollback (pinned=%s)",
  async (isPinned) => {
    const { feed } = await pinned();
    if (!isPinned) scrollTo(feed, 300, -20);
    const set = watchTop(feed, feed.scrollTop);
    const section = document.createElement("section");
    section.textContent = "Questionnaire";
    feed.firstElementChild!.append(section);
    geometry(feed, 1400);
    await frames();
    if (isPinned) expect(set).toHaveBeenCalledExactlyOnceWith(900);
    else expect(set).not.toHaveBeenCalled();
    expect(feed.scrollTop).toBe(isPinned ? 900 : 300);
  },
);

it("observes the replacement content and viewport, including recovery from zero-size layout", async () => {
  const { MockResizeObserver } = installResizeObserverMock();
  const observers: InstanceType<typeof MockResizeObserver>[] = [];
  vi.stubGlobal(
    "ResizeObserver",
    class extends MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        super(callback);
        observers.push(this);
      }
    },
  );
  const { rerender } = render(<Transcript />);
  const oldContent = viewport().firstElementChild;
  rerender(<Transcript enabled={false} />);
  expect(oldContent).not.toBeInTheDocument();
  rerender(<Transcript />);
  const feed = viewport();
  geometry(feed, 1600, 0);
  await frames();
  expect(feed.scrollTop).toBe(0);
  const [old, current] = observers;
  expect(old.disconnect).toHaveBeenCalled();
  expect(current.observe).toHaveBeenCalledWith(feed);
  expect(current.observe).toHaveBeenCalledWith(feed.firstElementChild);
  const resize = () =>
    act(async () => {
      current.callback([], current);
      await flushAnimationFrames();
    });
  geometry(feed, 1600);
  await resize();
  expect(feed.scrollTop).toBe(1100);
  geometry(feed, 1800);
  await resize();
  expect(feed.scrollTop).toBe(1300);
  geometry(feed, 1800, 0);
  await resize();
  feed.scrollTop = 0;
  geometry(feed, 1800);
  await resize();
  expect(feed.scrollTop).toBe(1300);
  geometry(feed, 2000);
  feed.firstElementChild!.append(document.createElement("div"));
  await frames();
  expect(feed.scrollTop).toBe(1500);
});

it("jumps to the newest message on request, wherever the operator had left it", async () => {
  const { rerender, feed } = await pinned();
  watchTop(feed, 500);
  scrollTo(feed, 100, -1);
  rerender(<Transcript enabled={false} retained />);
  rerender(<Transcript showLatest={1} />);
  geometry(viewport(), 1000);
  await frames();
  expect(viewport().scrollTop).toBe(500);
});
