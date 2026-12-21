import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { OperatorDelegationControl } from "../features/session-interaction/ui/OperatorDelegationControl";
import { listenPiOperatorDelegation, piRpcOperatorDelegation } from "../services/piRpc";

vi.mock("../services/piRpc", () => ({
  listenPiOperatorDelegation: vi.fn(),
  piRpcOperatorDelegation: vi.fn(),
}));

it("shows the native grant and its revocation without assuming a click succeeded", async () => {
  let notify: () => void = () => undefined;
  const dispose = vi.fn();
  let view = { revision: "initial", enabled: false };
  vi.mocked(listenPiOperatorDelegation).mockImplementation(async (session, callback) => {
    expect(session).toBe("coordinator");
    notify = callback;
    return dispose;
  });
  vi.mocked(piRpcOperatorDelegation).mockImplementation(async (session, change) => {
    expect(session).toBe("coordinator");
    if (change) {
      expect(change).toEqual({ revision: "initial", enabled: true });
      view = { revision: "granted", enabled: true };
      notify();
    }
    return view;
  });
  const { unmount } = render(<OperatorDelegationControl sessionId="coordinator" />);
  const toggle = await screen.findByRole("button", { name: "Act as operator", pressed: false });
  expect(toggle).toHaveTextContent("Off");
  fireEvent.click(toggle);
  expect(
    await screen.findByRole("button", { name: "Act as operator", pressed: true }),
  ).toHaveTextContent("On");
  view = { revision: "stopped", enabled: false };
  act(notify);
  await waitFor(() => expect(toggle).toHaveAttribute("aria-pressed", "false"));
  unmount();
  expect(dispose).toHaveBeenCalledOnce();
});
