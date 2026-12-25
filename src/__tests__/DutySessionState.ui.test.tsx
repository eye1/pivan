import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DutySessionState } from "../features/session-interaction/ui/DutySessionState";
import { listenDutyChanged } from "../services/duty";
import { listenPiDutySession, piRpcDutySession } from "../services/piRpc";

vi.mock("../services/duty", () => ({ listenDutyChanged: vi.fn() }));

vi.mock("../services/piRpc", () => ({
  listenPiDutySession: vi.fn(),
  piRpcDutySession: vi.fn(),
}));

it("says why a duty session can no longer act, and nothing while it can", async () => {
  let changed: () => void = () => undefined;
  let duty = { on: true, stopped: false };
  const dispose = vi.fn();
  vi.mocked(listenDutyChanged).mockImplementation(async (refresh) => {
    changed = refresh;
    return () => undefined;
  });
  vi.mocked(listenPiDutySession).mockResolvedValue(dispose);
  vi.mocked(piRpcDutySession).mockImplementation(async () => duty);
  const { unmount } = render(<DutySessionState sessionId="duty" />);
  await waitFor(() => expect(listenDutyChanged).toHaveBeenCalled());
  expect(screen.queryByRole("status")).toBeNull();
  duty = { on: false, stopped: false };
  act(changed);
  expect(await screen.findByText("Duty off")).toBeInTheDocument();
  duty = { on: false, stopped: true };
  act(changed);
  expect(await screen.findByText("Duty stopped")).toBeInTheDocument();
  unmount();
  expect(dispose).toHaveBeenCalled();
});

it("shows nothing for a session that is not on duty", async () => {
  vi.mocked(listenPiDutySession).mockResolvedValue(() => undefined);
  vi.mocked(piRpcDutySession).mockResolvedValue(null);
  const { container } = render(<DutySessionState sessionId="assistant" />);
  await waitFor(() => expect(piRpcDutySession).toHaveBeenCalledWith("assistant"));
  expect(container).toBeEmptyDOMElement();
});
