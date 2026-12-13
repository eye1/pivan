import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useResumePicker } from "../features/session-launch/hooks/useResumePicker";
import type { PiResumePickerPage, PiResumePickerRequest } from "../services/piRpc";
import type { PiResumeEpicFilter } from "../types/piRpc";

const list = vi.hoisted(() =>
  vi.fn<(query?: string, picker?: PiResumePickerRequest) => Promise<PiResumePickerPage>>(),
);
vi.mock("../services/piRpc", () => ({ piRpcListSessionsSnapshot: list }));
afterEach(() => {
  cleanup();
  list.mockReset();
  vi.useRealTimers();
});
const row = (label: string) => ({ id: label, path: `/${label}.jsonl`, label, timestamp: "" });

it("does not send picker cancellation for inactive non-Resume mode changes", () => {
  const { result, unmount } = renderHook(() => useResumePicker(false));
  act(() => result.current.refresh());
  expect(list).not.toHaveBeenCalled();
  unmount();
  expect(list).not.toHaveBeenCalled();
});

it("retains exactly one active scan and only the latest pending query, including mode exit", async () => {
  let settle: (page: PiResumePickerPage) => void = () => {};
  const admitted: (string | undefined)[] = [];
  list.mockImplementation(async (query, request) => {
    if (request?.cancel) return { sessions: [] };
    admitted.push(query);
    if (!query)
      return new Promise((resolve) => {
        settle = resolve;
      });
    return { sessions: [row(query)] };
  });
  const { result, rerender, unmount } = renderHook(({ active }) => useResumePicker(active), {
    initialProps: { active: true },
  });
  await waitFor(() => expect(admitted).toEqual([undefined]));
  act(() => result.current.changeFilter("first"));
  await new Promise((resolve) => setTimeout(resolve, 220));
  act(() => result.current.changeFilter("second"));
  await new Promise((resolve) => setTimeout(resolve, 220));
  act(() => result.current.changeFilter("  THIRD  "));
  await new Promise((resolve) => setTimeout(resolve, 220));
  expect(admitted).toEqual([undefined]);
  expect(list.mock.calls.filter(([, request]) => request?.cancel).length).toBeGreaterThan(0);
  await act(async () => settle({ sessions: [row("stale")] }));
  await waitFor(() => expect(result.current.sessions).toEqual([row("THIRD")]));
  expect(admitted).toEqual([undefined, "THIRD"]);
  const count = admitted.length;
  act(() => result.current.changeFilter("third"));
  await new Promise((resolve) => setTimeout(resolve, 220));
  expect(admitted).toHaveLength(count);
  rerender({ active: false });
  unmount();
  expect(list.mock.calls.at(-1)?.[1]?.cancel).toBe(true);
});

it.each(["success", "failure"])(
  "immediately hides another scope/workspace and refuses late %s",
  async (outcome) => {
    let settle!: () => void;
    list.mockImplementation(async (_query, request) => {
      if (request?.cancel) return { sessions: [] };
      if (request?.cursor)
        return new Promise<PiResumePickerPage>((resolve, reject) => {
          settle = () =>
            outcome === "success"
              ? resolve({ sessions: [row("stale")] })
              : reject(new Error("stale failure"));
        });
      const label = `${request?.workspaceRoot}-${request?.epicFilter?.kind}`;
      return { sessions: [row(label)], nextCursor: "view:100" };
    });
    const { result, rerender } = renderHook(
      ({ workspace, filter }: { workspace: string; filter: PiResumeEpicFilter }) =>
        useResumePicker(true, workspace, filter),
      {
        initialProps: { workspace: "/a", filter: { kind: "epic", epicId: "E0001" } },
      },
    );
    await waitFor(() => expect(result.current.sessions).toEqual([row("/a-epic")]));
    act(() => result.current.loadMore());
    await waitFor(() => expect(settle).toBeDefined());
    rerender({ workspace: "/a", filter: { kind: "all" } });
    expect(result.current.sessions).toEqual([]);
    expect(result.current.offset).toBe(0);
    expect(result.current.hasPrevious).toBe(false);
    rerender({ workspace: "/b", filter: { kind: "all" } });
    await act(async () => settle());
    await waitFor(() => expect(result.current.sessions).toEqual([row("/b-all")]));
    expect(result.current.error).toBeNull();
    expect(
      list.mock.calls
        .filter(([, request]) => request?.workspaceRoot === "/b" && !request.cancel)
        .every(([, request]) => !request?.cursor),
    ).toBe(true);
  },
);

it.each(["replace", "clear", "exit", "unmount"] as const)(
  "does not publish an in-flight search after %s",
  async (change) => {
    vi.useFakeTimers();
    let finish!: () => void;
    list.mockImplementation(async (query, request) => {
      if (request?.cancel) return { sessions: [] };
      if (query === "first")
        return new Promise((resolve, reject) => {
          finish = () =>
            change === "clear"
              ? reject(new Error("obsolete failure"))
              : resolve({ sessions: [row("stale")] });
        });
      return { sessions: query ? [row(query)] : [] };
    });
    const { result, rerender, unmount } = renderHook(({ active }) => useResumePicker(active), {
      initialProps: { active: true },
    });
    await act(async () => {});
    act(() => result.current.changeFilter("first"));
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(finish).toBeTypeOf("function");
    if (change === "replace") act(() => result.current.changeFilter("second"));
    if (change === "clear") act(() => result.current.changeFilter("  "));
    if (change === "exit") rerender({ active: false });
    if (change === "unmount") unmount();
    expect(list.mock.calls.at(-1)?.[1]?.cancel).toBe(true);
    expect(list.mock.calls.some(([query]) => query === "second")).toBe(false);
    await act(async () => finish());
    if (change === "unmount") return;
    if (change === "exit") rerender({ active: true });
    await act(async () => vi.advanceTimersByTimeAsync(250));
    expect(result.current.sessions).toEqual(change === "replace" ? [row("second")] : []);
    expect(result.current.error).toBeNull();
  },
);

it("reports a new scope failure without restoring old rows and recovers with Retry", async () => {
  let fail = true;
  list.mockImplementation(async (_query, request) => {
    if (request?.cancel) return { sessions: [] };
    if (request?.epicFilter?.kind === "epic" && fail) throw new Error("Epic unavailable");
    return { sessions: [row("valid")] };
  });
  const { result, rerender } = renderHook(
    ({ filter }: { filter: PiResumeEpicFilter }) => useResumePicker(true, "/workspace", filter),
    { initialProps: { filter: { kind: "all" } } },
  );
  await waitFor(() => expect(result.current.sessions).toHaveLength(1));
  rerender({ filter: { kind: "epic", epicId: "E0001" } });
  await waitFor(() => expect(result.current.error).toBe("Epic unavailable"));
  expect(result.current.sessions).toEqual([]);
  expect(result.current.loading).toBe(false);
  fail = false;
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.sessions).toHaveLength(1));
});

it("keeps valid page rows on a failed Load more and retries the same cursor without growing the window", async () => {
  let fail = true;
  list.mockImplementation(async (_query, request) => {
    if (request?.cancel) return { sessions: [] };
    if (request?.cursor === "view:100") {
      if (fail) throw new Error("page unavailable");
      return { sessions: [row("older")], nextCursor: null, offset: 100 };
    }
    return {
      sessions: Array.from({ length: 100 }, (_, index) => row(`recent-${index}`)),
      nextCursor: "view:100",
      offset: 0,
    };
  });
  const { result } = renderHook(() => useResumePicker(true));
  await waitFor(() => expect(result.current.sessions).toHaveLength(100));
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.error).toBe("page unavailable"));
  expect(result.current.sessions).toHaveLength(100);
  fail = false;
  act(() => result.current.loadMore());
  await waitFor(() => expect(result.current.sessions).toEqual([row("older")]));
  expect(result.current.offset).toBe(100);
  expect(result.current.nextCursor).toBeUndefined();
  act(() => result.current.previousPage());
  await waitFor(() => expect(result.current.sessions).toHaveLength(100));
  expect(result.current.hasPrevious).toBe(false);
  act(() => result.current.changeFilter("new-query"));
  expect(result.current.sessions).toEqual([]);
  expect(result.current.nextCursor).toBeUndefined();
});
