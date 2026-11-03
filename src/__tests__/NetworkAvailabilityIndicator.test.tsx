import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { NetworkAvailabilityIndicator } from "../features/monitoring/ui/NetworkAvailabilityIndicator";
import { networkUnavailableDetected } from "../features/monitoring/state/networkAvailabilitySlice";
import { openIndicatorDetails, renderWithProviders } from "./test-utils";

describe("NetworkAvailabilityIndicator", () => {
  it("is hidden when no covered outage has been detected", () => {
    renderWithProviders(<NetworkAvailabilityIndicator />);
    expect(screen.queryByText("Net offline")).toBeNull();
  });

  it("renders an accessible toolbar status when a network outage is active", () => {
    const { store } = renderWithProviders(<NetworkAvailabilityIndicator />);

    act(() => {
      store.dispatch(
        networkUnavailableDetected({
          classification: {
            kind: "ssh",
            dependency: "git",
            summary: "ssh: connect to host github.com port 22",
          },
          sourceAction: "scheduled-refresh",
          failedAt: Date.UTC(2026, 5, 29, 9, 15),
        }),
      );
    });

    const indicator = screen.getByRole("status", {
      name: /git network unavailable from scheduled-refresh/i,
    });
    expect(indicator.textContent).toBe("Net offline");
    expect(indicator).toHaveAttribute("title", "Network availability and recovery status.");
    fireEvent.focus(indicator);
    expect(screen.queryByRole("dialog")).toBeNull();
    openIndicatorDetails(indicator);
    const details = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(details).toBeTruthy();
    expect(details?.textContent).toContain("scheduled-refresh");
    expect(details?.textContent).toContain("ssh: connect");
  });
});
