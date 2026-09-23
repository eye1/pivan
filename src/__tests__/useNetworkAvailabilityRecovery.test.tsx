import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNetworkAvailabilityRecovery } from "../features/monitoring/hooks/useNetworkAvailabilityRecovery";

const mocks = vi.hoisted(() => ({
  dispatch: vi.fn(),
  outage: null as null | { sourceAction: string },
  recoveryAction: { type: "networkAvailability/recoveryCheckRequested" },
  runNetworkAvailabilityRecoveryCheck: vi.fn(),
}));

vi.mock("../store/hooks", () => ({
  useAppDispatch: () => mocks.dispatch,
  useAppSelector: () => mocks.outage,
}));

vi.mock("../features/monitoring/state/networkAvailabilityThunks", () => ({
  runNetworkAvailabilityRecoveryCheck: mocks.runNetworkAvailabilityRecoveryCheck,
}));

beforeEach(() => {
  vi.useFakeTimers();
  mocks.outage = null;
  mocks.dispatch.mockClear();
  mocks.runNetworkAvailabilityRecoveryCheck.mockReset();
  mocks.runNetworkAvailabilityRecoveryCheck.mockReturnValue(mocks.recoveryAction);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useNetworkAvailabilityRecovery", () => {
  it("does not schedule a recovery interval while there is no outage", () => {
    renderHook(() => useNetworkAvailabilityRecovery());

    vi.advanceTimersByTime(60_000);

    expect(mocks.runNetworkAvailabilityRecoveryCheck).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it("dispatches recovery checks on the outage interval and clears it when outage ends", () => {
    mocks.outage = { sourceAction: "CI monitor" };
    const { rerender } = renderHook(() => useNetworkAvailabilityRecovery());

    vi.advanceTimersByTime(60_000);

    expect(mocks.runNetworkAvailabilityRecoveryCheck).toHaveBeenCalledOnce();
    expect(mocks.dispatch).toHaveBeenCalledWith(mocks.recoveryAction);

    mocks.outage = null;
    rerender();
    vi.advanceTimersByTime(60_000);

    expect(mocks.runNetworkAvailabilityRecoveryCheck).toHaveBeenCalledOnce();
  });

  it("cleans up the recovery interval on unmount", () => {
    mocks.outage = { sourceAction: "native git sync" };
    const { unmount } = renderHook(() => useNetworkAvailabilityRecovery());

    unmount();
    vi.advanceTimersByTime(60_000);

    expect(mocks.runNetworkAvailabilityRecoveryCheck).not.toHaveBeenCalled();
  });
});
