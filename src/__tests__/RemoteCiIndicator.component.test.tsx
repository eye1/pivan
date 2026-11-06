import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { openIndicatorDetails } from "./test-utils";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";

describe("RemoteCiIndicator protected-branch details", () => {
  it("shows actual branch state, revision, freshness and workflow links on keyboard focus", () => {
    render(<RemoteCiIndicator snapshot={branchSnapshot()} inFlight={false} lastError={null} />);
    const indicator = screen.getByRole("status");
    expect(indicator).toHaveTextContent("☁ CI ! 1");
    expect(indicator).not.toHaveAttribute("title");
    openIndicatorDetails(indicator);
    expect(indicator).toHaveFocus();
    const details = screen.getByRole("dialog");
    expect(details).toHaveTextContent("example/source");
    expect(details).toHaveTextContent("main · Failed");
    expect(screen.getByLabelText("Last checked: 2026-11-05T20:00:00Z")).toHaveAttribute(
      "dateTime",
      "2026-11-05T20:00:00Z",
    );
    expect(screen.getByRole("link", { name: "Optional tests" })).toHaveAttribute(
      "href",
      "https://github.com/example/source/actions/runs/10",
    );
    fireEvent.keyDown(indicator, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("keeps failure and pending recovery visible without an automatic repair action", () => {
    render(
      <RemoteCiIndicator
        snapshot={branchSnapshot([protectedBranch({ state: "pending", recoveryPending: true })])}
        inFlight={false}
        lastError={null}
      />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Recovery pending");
    expect(screen.queryByRole("button", { name: /repair|start|merge/i })).toBeNull();
  });
  it("does not hide healthy, unavailable or empty monitoring details", () => {
    const { rerender } = render(
      <RemoteCiIndicator snapshot={branchSnapshot([])} inFlight={false} lastError={null} />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Not monitoring any repositories");
    rerender(
      <RemoteCiIndicator
        snapshot={branchSnapshot([protectedBranch({ state: "passed", failures: {} })])}
        inFlight={false}
        lastError={null}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("☁ CI ✓");
    expect(screen.getByRole("dialog")).toHaveTextContent("main · Passed");
    rerender(
      <RemoteCiIndicator
        snapshot={branchSnapshot([protectedBranch({ state: "unavailable", error: "HTTP 403" })])}
        inFlight={false}
        lastError={null}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Unavailable · failure retained");
    expect(screen.getByRole("dialog")).toHaveTextContent("HTTP 403");
  });
  it("keeps the current pending run and the previous failure separately reachable", () => {
    const previous = protectedBranch().failures["workflow:1"];
    const current = {
      ...previous,
      revision: "b".repeat(40),
      state: "pending" as const,
      runId: 20,
      url: "https://github.com/example/source/actions/runs/20",
    };
    render(
      <RemoteCiIndicator
        snapshot={branchSnapshot([
          protectedBranch({
            state: "pending",
            recoveryPending: true,
            revision: current.revision,
            outcomes: { "workflow:1": current },
          }),
        ])}
        inFlight={false}
        lastError={null}
      />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    const links = screen.getAllByRole("link", { name: "Optional tests" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual([current.url, previous.url]);
    expect(screen.getByRole("dialog")).toHaveTextContent("Previous failure");
    expect(screen.getByRole("dialog")).toHaveTextContent("pending");
  });
  it("unavailable observation takes precedence over a stale recovery-pending flag", () => {
    render(
      <RemoteCiIndicator
        snapshot={branchSnapshot([
          protectedBranch({
            state: "unavailable",
            recoveryPending: true,
            error: "provider unavailable",
          }),
        ])}
        inFlight={false}
        lastError={null}
      />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Unavailable · failure retained");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Recovery pending");
  });
  it("keeps recovered branch history reachable without making it an active alarm", () => {
    const original = protectedBranch().failures["workflow:1"];
    render(
      <RemoteCiIndicator
        snapshot={branchSnapshot([
          protectedBranch({
            state: "passed",
            failures: {},
            history: [{ ...original, disposition: "recovered" }],
          }),
        ])}
        inFlight={false}
        lastError={null}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("☁ CI ✓");
    openIndicatorDetails(screen.getByRole("status"));
    fireEvent.click(screen.getByText("Branch history (1)"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Earlier result");
    expect(
      screen
        .getAllByRole("link", { name: "Optional tests" })
        .some((link) => link.getAttribute("href") === original.url),
    ).toBe(true);
  });
  it("shows archival enrollment diagnostics without recreating task alarms", () => {
    const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
    snapshot.raw = {
      ...(snapshot.raw as object),
      diagnostics: [{ path: "epics/E0007/T0002/kanban.json", reason: "Legacy input is malformed" }],
    };
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("☁ CI ✓");
    openIndicatorDetails(screen.getByRole("status"));
    fireEvent.click(screen.getByText("Enrollment diagnostics"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Legacy input is malformed");
  });
  it("copies the same branch/error facts announced accessibly", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(
      <RemoteCiIndicator
        snapshot={branchSnapshot()}
        inFlight={false}
        lastError="provider unavailable"
      />,
    );
    const indicator = screen.getByRole("status");
    openIndicatorDetails(indicator);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(writeText.mock.calls[0][0]).toContain("provider unavailable");
    expect(indicator.getAttribute("aria-label")).toContain(writeText.mock.calls[0][0]);
    vi.unstubAllGlobals();
  });
});
