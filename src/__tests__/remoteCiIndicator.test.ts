import { describe, expect, it } from "vitest";
import { describeRemoteCiIndicator } from "../features/monitoring/domain/remoteCiIndicator";
import { branchHealth, branchCiLink } from "../features/monitoring/domain/branchHealth";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";

const view = (snapshot = branchSnapshot()) =>
  describeRemoteCiIndicator({ snapshot, inFlight: false, lastError: null });

describe("protected-branch indicator", () => {
  it("counts branches, never old failed task/request totals", () => {
    const snapshot = branchSnapshot();
    snapshot.failed = 999;
    expect(view(snapshot)).toMatchObject({ visible: true, label: "☁ CI ! 1", tone: "danger" });
    expect(view(snapshot).tooltip).toContain("example/source · main · Failed");
    expect(view(snapshot).tooltip).not.toContain("999");
  });
  it("keeps distinct repositories and release branches isolated", () => {
    const snapshot = branchSnapshot([
      protectedBranch(),
      protectedBranch({ branch: "release/foo" }),
      protectedBranch({ repository: "other/source" }),
    ]);
    expect(view(snapshot).label).toBe("☁ CI ! 3");
    expect(view(snapshot).tooltip).toContain("release/foo");
    expect(view(snapshot).tooltip).toContain("other/source");
  });
  it("retains actual failure during pending recovery and unavailable observation", () => {
    expect(
      view(branchSnapshot([protectedBranch({ state: "pending", recoveryPending: true })])).tooltip,
    ).toContain("Recovery pending");
    const unavailable = view(
      branchSnapshot([protectedBranch({ state: "unavailable", error: "HTTP 403" })]),
    );
    expect(unavailable.label).toBe("☁ CI ! 1");
    expect(unavailable.tooltip).toContain("Unavailable · failure retained");
    expect(unavailable.tooltip).toContain("Protected CI access unavailable");
    expect(unavailable.tooltip).not.toContain("HTTP 403");
  });
  it("makes healthy, pending, empty and unavailable details reachable without claiming empty passed", () => {
    const passed = protectedBranch({ state: "passed", failures: {} });
    expect(view(branchSnapshot([passed]))).toMatchObject({
      visible: true,
      label: "☁ CI ✓",
      tone: "success",
    });
    expect(view(branchSnapshot([{ ...passed, state: "pending" }])).label).toBe("☁ CI …");
    expect(view(branchSnapshot([])).summary).toBe("Not monitoring any repositories");
    expect(view(branchSnapshot([{ ...passed, state: "unavailable" }])).tone).toBe("unknown");
  });
  it("rejects legacy/unknown versions and malformed rows instead of inferring green", () => {
    for (const raw of [
      { items: [], failed: 0 },
      { schemaVersion: 99 },
      {
        ...(branchSnapshot().raw as object),
        repositories: [{ repository: "x", branches: { main: {} } }],
      },
    ]) {
      const snapshot = { ...branchSnapshot(), raw };
      expect(branchHealth(snapshot)).toBeNull();
      expect(view(snapshot).tone).toBe("danger");
      expect(view(snapshot).tooltip).toContain("Protected CI verification incomplete");
    }
  });
  it("shows monitoring errors with retained branch facts and only safe actual links", () => {
    const result = describeRemoteCiIndicator({
      snapshot: branchSnapshot(),
      inFlight: false,
      lastError: "listen failed",
    });
    expect(result.tooltip).toContain("Protected CI verification incomplete");
    expect(result.error).toBe("listen failed");
    expect(result.tooltip).not.toContain("listen failed");
    expect(result.tooltip).toContain("example/source");
    expect(branchCiLink("javascript:alert(1)")).toBeUndefined();
    expect(branchCiLink("https://github.com/example/source/actions/runs/10")).toBeDefined();
  });
});
