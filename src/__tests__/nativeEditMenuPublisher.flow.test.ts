import { expect, it, vi } from "vitest";
import {
  createNativeEditMenuPublisher,
  EDIT_MENU_UNAVAILABLE,
} from "../app/nativeEditMenuPublisher";

it("serializes availability, skips intermediate states and publishes the final unavailable state", async () => {
  const available = { selectAll: true };
  const setState = vi.fn<(state: typeof available) => Promise<void>>().mockResolvedValue(undefined);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  setState.mockReturnValueOnce(pending);
  const onError = vi.fn();
  const publish = createNativeEditMenuPublisher(setState, onError);
  publish(available);
  publish(EDIT_MENU_UNAVAILABLE);
  publish(available);
  publish(EDIT_MENU_UNAVAILABLE);
  expect(setState.mock.calls).toEqual([[available]]);
  finish();
  await pending;
  expect(setState.mock.calls).toEqual([[available], [EDIT_MENU_UNAVAILABLE]]);
  await Promise.resolve();
  publish({ selectAll: false });
  expect(setState).toHaveBeenCalledTimes(2);
  expect(onError).not.toHaveBeenCalled();
});
