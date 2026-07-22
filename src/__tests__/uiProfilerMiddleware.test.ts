import { afterEach, describe, expect, it, vi } from "vitest";
import { uiProfilerMiddleware } from "../store/middleware/uiProfiler";
import { recordUiProfilerContext, recordUiProfilerTiming } from "../lib/uiResponsivenessProfiler";

vi.mock("../lib/uiResponsivenessProfiler", () => ({
  recordUiProfilerContext: vi.fn(),
  recordUiProfilerTiming: vi.fn(),
}));

const contextMock = vi.mocked(recordUiProfilerContext);
const timingMock = vi.mocked(recordUiProfilerTiming);

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function runThroughMiddleware(action: unknown, next = vi.fn(() => "next-result")) {
  const invoke = uiProfilerMiddleware({} as never)(next);
  return { result: invoke(action), next };
}

describe("uiProfilerMiddleware", () => {
  it("records action context and elapsed timing around next", () => {
    const nowSpy = vi.spyOn(performance, "now");
    nowSpy.mockReturnValueOnce(100).mockReturnValueOnce(142.5);

    const { result, next } = runThroughMiddleware({ type: "tabs/contentSaved" });

    expect(result).toBe("next-result");
    expect(next).toHaveBeenCalledWith({ type: "tabs/contentSaved" });
    expect(contextMock).toHaveBeenCalledWith("redux-action", "tabs/contentSaved");
    expect(timingMock).toHaveBeenCalledWith({
      sourceKind: "redux-action",
      sourceLabel: "tabs/contentSaved",
      durationMs: 42.5,
    });
  });

  it("uses unknown for action-like values without a type", () => {
    vi.spyOn(performance, "now").mockReturnValueOnce(10).mockReturnValueOnce(15);

    runThroughMiddleware({ payload: true });

    expect(contextMock).toHaveBeenCalledWith("redux-action", "unknown");
    expect(timingMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceKind: "redux-action",
        sourceLabel: "unknown",
        durationMs: 5,
      }),
    );
  });

  it("records timing even when the next handler throws", () => {
    vi.spyOn(performance, "now").mockReturnValueOnce(1).mockReturnValueOnce(4);
    const error = new Error("reducer exploded");
    const next = vi.fn(() => {
      throw error;
    });

    expect(() => runThroughMiddleware({ type: "bad/action" }, next)).toThrow(error);

    expect(timingMock).toHaveBeenCalledWith(
      expect.objectContaining({ sourceLabel: "bad/action", durationMs: 3 }),
    );
  });
});
