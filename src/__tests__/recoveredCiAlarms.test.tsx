import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { describeIndicator as describeRemoteCiIndicator } from "./factories/branchHealth";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { openIndicatorDetails } from "./test-utils";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";

const legacy = {
  activeRequests: [{ requestId: "receipt-less-feature", state: "failed", lastObservation: null }],
  runHistory: [{ conclusion: "success", branch: "main" }],
};

describe("historical task CI is not active branch health", () => {
  it("does not import receipt-less feature alarms or rewrite their evidence", () => {
    const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
    snapshot.raw = { ...(snapshot.raw as object), legacyHistory: legacy };
    snapshot.failed = 40; // Deprecated transport field, not a branch alarm count.
    const before = structuredClone(snapshot);
    const result = describeRemoteCiIndicator({ snapshot, inFlight: false, lastError: null });
    expect(result.label).toBe("☁ CI ✓");
    expect(result.tooltip).not.toContain("receipt-less-feature");
    expect(snapshot).toEqual(before);
  });
  it("cannot use unrelated task/base success to clear a genuine protected failure", () => {
    const snapshot = branchSnapshot();
    snapshot.raw = { ...(snapshot.raw as object), legacyHistory: legacy };
    render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("☁ CI ! 1");
    openIndicatorDetails(status);
    expect(screen.getByRole("dialog")).toHaveTextContent("main · Failed");
    expect(screen.queryByText("receipt-less-feature")).toBeNull();
    expect(screen.queryByRole("button", { name: /repair|start|merge/i })).toBeNull();
  });
  it("keeps pending and failure results unavailable without diagnostic prose or false success", () => {
    const snapshot = branchSnapshot([protectedBranch({ state: "pending", recoveryPending: true })]);
    const result = describeRemoteCiIndicator({
      snapshot,
      inFlight: false,
      lastError: "provider unavailable",
    });
    expect(result.label).toBe("☁ CI ! 1");
    expect(result.tooltip).toContain("Failed · Unavailable · Pending");
    expect(result.tooltip).not.toContain("Recovery pending");
    expect(result.error).toBe("provider unavailable"); // Original diagnostic remains a fact.
    expect(result.tooltip).toContain("Protected CI failed · Unavailable");
    expect(result.tooltip).not.toContain("provider unavailable");
  });
});
