import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { PiSessionHarnessDock, PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import { createTestStore } from "./factories/index";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock("../features/session-interaction/ui/PiHarnessPanel", () => ({
  PiHarnessPanel: () => (
    <div role="region" aria-label="Output" data-session-retain-scroll="">
      Numbered tool output
    </div>
  ),
}));

it("restores the same nested scroller after dock relocation, ignoring the parked reset", () => {
  installResizeObserverMock();
  const store = createTestStore();
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "fixture" }));
  store.dispatch(userLiveSessionChanged(1));
  const shell = (cockpit: boolean) => (
    <PiSessionShellProvider>{cockpit && <PiSessionHarnessDock />}</PiSessionShellProvider>
  );
  const { rerender } = renderWithProviders(shell(true), { store });
  const output = screen.getByRole("region", { name: "Output" });
  const appendChild = Node.prototype.appendChild;
  const insert = vi.spyOn(Node.prototype, "appendChild").mockImplementation(function <
    T extends Node,
  >(this: Node, node: T): T {
    const inserted = appendChild.call(this, node) as T;
    if (node.contains(output)) {
      output.scrollTop = 0;
      output.scrollLeft = 0;
      fireEvent.scroll(output);
    }
    return inserted;
  });

  try {
    output.scrollTop = 180;
    output.scrollLeft = 25;
    fireEvent.scroll(output);

    rerender(shell(false));
    expect(output.scrollTop).toBe(0);
    expect(output.scrollLeft).toBe(0);
    rerender(shell(true));

    expect(screen.getByRole("region", { name: "Output" })).toBe(output);
    expect(output.scrollTop).toBe(180);
    expect(output.scrollLeft).toBe(25);
  } finally {
    insert.mockRestore();
  }
});
