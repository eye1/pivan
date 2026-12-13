import { expect, it, vi } from "vitest";
import { createSessionNameInitialization } from "../features/session-interaction/application/sessionNameInitialization";

it.each([
  { allowed: false, fallback: "Pi 3", expected: false },
  { allowed: true, fallback: " ", expected: false },
  { allowed: true, fallback: " Pi 3 ", expected: true },
])(
  "initializes an unnamed session only when allowed with a nonblank fallback ($allowed, '$fallback')",
  ({ allowed, fallback, expected }) => {
    const name = createSessionNameInitialization(allowed, fallback);
    const onCommandRename = vi.fn(async () => {});
    const onRename = vi.fn();
    name.setCallbacks({ onRename, onCommandRename });
    name.confirm(null, vi.fn());
    name.confirm(null, vi.fn());
    expect(onCommandRename.mock.calls).toEqual(expected ? [["Pi 3"]] : []);
    expect(onRename).not.toHaveBeenCalled();
    name.confirm("Existing Pi name", vi.fn());
    expect(onRename).toHaveBeenCalledExactlyOnceWith("Existing Pi name");
  },
);

it("uses the latest callbacks and prepares a fresh trimmed fallback on a session change", () => {
  const name = createSessionNameInitialization(false, "Original");
  const onCommandRename = vi.fn(async () => {});
  name.updateDefault("Updated");
  name.setCallbacks({ onCommandRename, generateDefaultSessionName: () => "  Fresh  " });
  name.prepareChange();
  name.confirm(null, vi.fn());
  name.updateDefault("Ignored while pending");
  name.setCallbacks({ generateDefaultSessionName: () => " ", onCommandRename });
  name.prepareChange();
  name.confirm(null, vi.fn());
  expect(onCommandRename.mock.calls).toEqual([["Fresh"], ["Fresh"]]);
});

it("reports failed name initialization and allows a later confirmation to retry", async () => {
  const name = createSessionNameInitialization(true, "Pi 3");
  const denial = new Error("fixture denial");
  const onCommandRename = vi.fn(async () => {}).mockRejectedValueOnce(denial);
  const report = vi.fn();
  name.setCallbacks({ onCommandRename });
  name.confirm(null, report);
  await Promise.resolve();
  expect(report).toHaveBeenCalledExactlyOnceWith(denial);
  name.confirm(null, report);
  expect(onCommandRename).toHaveBeenCalledTimes(2);
});
