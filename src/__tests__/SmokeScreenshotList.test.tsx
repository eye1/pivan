import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSmokeScreenshotList } from "../features/cockpit/hooks/useSmokeScreenshotList";
import { SmokeScreenshots } from "../features/cockpit/ui/SmokeScreenshots";
import { TaskCockpitTabs } from "../features/cockpit/ui/TaskCockpitShell";
import type { CockpitTabId } from "../features/cockpit/domain/taskCockpitShell";
import {
  listTaskScreenshots,
  readTaskScreenshot,
  type TaskScreenshot,
} from "../services/workspace";

vi.mock("../services/workspace", () => ({
  listTaskScreenshots: vi.fn<typeof listTaskScreenshots>(),
  readTaskScreenshot: vi.fn<typeof readTaskScreenshot>(),
}));
const props = { workspaceRoot: "/ws", taskPath: "/ws/epics/E0005-test/T1195-test" };
const file = (name = "a.png", version = "1"): TaskScreenshot => ({
  name,
  version,
  size: 10,
  modifiedMs: 1,
});
function Surface({
  workspaceRoot,
  taskPath,
  tab = "session",
}: {
  workspaceRoot: string | null;
  taskPath: string | null;
  tab?: CockpitTabId;
}) {
  const metadata = useSmokeScreenshotList(workspaceRoot, taskPath);
  const [selectedName, onSelected] = useState<string | null>(null);
  return (
    <>
      <TaskCockpitTabs
        activeTab={tab}
        hasAssignedTask={Boolean(taskPath)}
        tabAvailability={{ techSpec: false, friction: true, smoke: true, git: true }}
        gitBadgeCount={3}
        frictionBadge={{ label: "4", description: "4 of 4 friction entries processed" }}
        checklistProgress={{ checked: 1, total: 5 }}
        smokeBadgeCount={metadata.files.length}
        onSelectTab={() => {}}
      />
      {tab === "smoke-screenshots" && (
        <SmokeScreenshots
          workspaceRoot={workspaceRoot}
          taskPath={taskPath}
          metadata={metadata}
          sessionKey="test-session"
          selectedName={selectedName}
          presentation={selectedName ? "detail" : "gallery"}
          onSelected={onSelected}
        />
      )}
    </>
  );
}
const badge = () =>
  screen.getByRole("button", { name: /^Smoke/ }).querySelector(".task-cockpit-tab-badge")
    ?.textContent ?? null;
async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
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

describe("Cockpit shared Smoke metadata", () => {
  it.each(["session", "general", "plan", "checklist", "friction"] as const)(
    "updates totals in %s without reading bytes or selecting Smoke",
    async (tab) => {
      render(<Surface {...props} tab={tab} />);
      await tick();
      expect(badge()).toBeNull();
      vi.mocked(listTaskScreenshots).mockResolvedValue([file(), file("b.png")]);
      await tick(2000);
      expect(badge()).toBe("2");
      expect(screen.getByRole("button", { name: /^Smoke/ })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      vi.mocked(listTaskScreenshots).mockResolvedValue([file("b.png")]);
      await tick(2000);
      expect(badge()).toBe("1");
      vi.mocked(listTaskScreenshots).mockResolvedValue([]);
      await tick(2000);
      expect(badge()).toBeNull();
      expect(readTaskScreenshot).not.toHaveBeenCalled();
      expect(screen.queryByRole("img")).toBeNull();
      for (const name of ["Git 3", "Friction, 4 of 4 friction entries processed", "Checklist1/5"])
        expect(screen.getByRole("button", { name })).toBeTruthy();
    },
  );

  it("uses one list lifecycle on opening/navigating/closing Smoke and rejects late hidden reads", async () => {
    vi.mocked(listTaskScreenshots).mockResolvedValue([file(), file("b.png")]);
    const view = render(<Surface {...props} />);
    await tick();
    view.rerender(<Surface {...props} tab="smoke-screenshots" />);
    await tick();
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
    await tick();
    expect(screen.getByText("1 / 2")).toBeTruthy();
    expect(listTaskScreenshots).toHaveBeenCalledTimes(1);
    const pending = deferred<string>();
    vi.mocked(readTaskScreenshot).mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await tick();
    view.rerender(<Surface {...props} />);
    await act(async () => {
      pending.resolve("data:image/png;base64,late");
    });
    expect(screen.queryByRole("img")).toBeNull();
    expect(badge()).toBe("2");
    await tick(2000);
    expect(listTaskScreenshots).toHaveBeenCalledTimes(2);
    expect(readTaskScreenshot).toHaveBeenCalledTimes(2);
    view.rerender(<Surface {...props} tab="smoke-screenshots" />);
    await tick();
    expect(listTaskScreenshots).toHaveBeenCalledTimes(2);
    expect(readTaskScreenshot).toHaveBeenCalledTimes(3);
  });

  it.each(["task", "workspace"] as const)(
    "clears %s context immediately and rejects stale list results",
    async (changed) => {
      vi.mocked(listTaskScreenshots).mockResolvedValue([file()]);
      const view = render(<Surface {...props} />);
      await tick();
      expect(badge()).toBe("1");
      const old = deferred<TaskScreenshot[]>();
      vi.mocked(listTaskScreenshots).mockReturnValueOnce(old.promise).mockResolvedValue([]);
      await tick(2000);
      const next =
        changed === "task"
          ? { ...props, taskPath: `${props.taskPath}-other` }
          : { ...props, workspaceRoot: "/other" };
      view.rerender(<Surface {...next} />);
      expect(badge()).toBeNull();
      await tick();
      await act(async () => {
        old.resolve([file(), file("foreign.png")]);
      });
      expect(badge()).toBeNull();
      view.rerender(<Surface {...props} taskPath={null} />);
      await tick();
      const calls = vi.mocked(listTaskScreenshots).mock.calls.length;
      await tick(6000);
      expect(listTaskScreenshots).toHaveBeenCalledTimes(calls);
      const returning = deferred<TaskScreenshot[]>();
      vi.mocked(listTaskScreenshots).mockReturnValue(returning.promise);
      view.rerender(<Surface {...props} />);
      expect(badge()).toBeNull();
      await act(async () => {
        returning.resolve([file("returned.png")]);
      });
      expect(badge()).toBe("1");
    },
  );

  it.each(["workspaceRoot", "taskPath"] as const)(
    "disables discovery without %s",
    async (missing) => {
      render(<Surface {...props} {...{ [missing]: null }} />);
      await tick(6000);
      if (missing === "taskPath") {
        expect(screen.queryByRole("button", { name: /^Smoke/ })).toBeNull();
      } else {
        expect(badge()).toBeNull();
      }
      expect(listTaskScreenshots).not.toHaveBeenCalled();
    },
  );

  it("clears listing failures and restores fresh totals, independent of image errors", async () => {
    vi.mocked(listTaskScreenshots).mockResolvedValue([file()]);
    vi.mocked(readTaskScreenshot).mockRejectedValue(new Error("corrupt image"));
    render(<Surface {...props} tab="smoke-screenshots" />);
    await tick();
    expect(badge()).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
    await tick();
    expect(screen.getByRole("alert")).toHaveTextContent("corrupt image");
    vi.mocked(listTaskScreenshots).mockRejectedValue(new Error("permission denied"));
    await tick(2000);
    expect(badge()).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("permission denied");
    vi.mocked(listTaskScreenshots).mockResolvedValue([file("fresh.png")]);
    vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,fresh");
    await tick(2000);
    expect(badge()).toBe("1");
    expect(screen.getByRole("img")).toHaveAttribute("alt", "fresh.png");
  });

  it("serializes slow discovery, invalidates a hide/return request and stops on disposal", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const old = deferred<TaskScreenshot[]>();
    vi.mocked(listTaskScreenshots)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue([file("fresh.png")]);
    const view = render(<Surface {...props} />);
    await tick(6000);
    expect(listTaskScreenshots).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(badge()).toBeNull();
    await tick(6000);
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    expect(listTaskScreenshots).toHaveBeenCalledTimes(1);
    await act(async () => {
      old.resolve([file(), file("stale.png")]);
    });
    expect(listTaskScreenshots).toHaveBeenCalledTimes(2);
    expect(badge()).toBe("1");
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(badge()).toBeNull();
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await tick();
    expect(badge()).toBe("1");
    const last = deferred<TaskScreenshot[]>();
    vi.mocked(listTaskScreenshots).mockReturnValue(last.promise);
    await tick(2000);
    view.unmount();
    const calls = vi.mocked(listTaskScreenshots).mock.calls.length;
    await act(async () => {
      last.resolve([file()]);
    });
    await tick(6000);
    expect(listTaskScreenshots).toHaveBeenCalledTimes(calls);
    expect(readTaskScreenshot).not.toHaveBeenCalled();
  });
});

describe("Smoke listing known-state signal", () => {
  function Known({ taskPath }: { taskPath: string | null }) {
    const { files, known } = useSmokeScreenshotList("/ws", taskPath);
    return <output>{`${known ? "known" : "unknown"}:${files.length}`}</output>;
  }
  const state = () => screen.getByRole("status").textContent;

  it("separates an empty successful listing from not-yet-listed, error and hidden states", async () => {
    const view = render(<Known taskPath={props.taskPath} />);
    expect(state()).toBe("unknown:0");
    await tick();
    expect(state()).toBe("known:0");
    vi.mocked(listTaskScreenshots).mockResolvedValue([file()]);
    await tick(2000);
    expect(state()).toBe("known:1");
    vi.mocked(listTaskScreenshots).mockRejectedValue(new Error("boom"));
    await tick(2000);
    expect(state()).toBe("unknown:0");
    vi.mocked(listTaskScreenshots).mockResolvedValue([]);
    await tick(2000);
    expect(state()).toBe("known:0");
    const visibility = vi.spyOn(document, "visibilityState", "get");
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    expect(state()).toBe("unknown:0");
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await tick();
    expect(state()).toBe("known:0");
    view.rerender(<Known taskPath="/ws/epics/E0005-test/T9999-other" />);
    expect(state()).toBe("unknown:0");
  });
});
