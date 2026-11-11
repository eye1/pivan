import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useResumePicker } from "../features/session-launch/hooks/useResumePicker";
import type { PiResumePickerPage, PiResumePickerRequest } from "../services/piRpc";

const list = vi.hoisted(() =>
  vi.fn<(query?: string, picker?: PiResumePickerRequest) => Promise<PiResumePickerPage>>(),
);
vi.mock("../services/piRpc", () => ({ piRpcListSessionsSnapshot: list }));
afterEach(() => {
  cleanup();
  list.mockReset();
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
  act(() => result.current.changeFilter("third")); // normalized duplicate, literal value updates
  await new Promise((resolve) => setTimeout(resolve, 220));
  expect(admitted).toHaveLength(count);
  rerender({ active: false });
  unmount();
  expect(list.mock.calls.at(-1)?.[1]?.cancel).toBe(true);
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
