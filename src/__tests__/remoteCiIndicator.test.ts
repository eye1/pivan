import { describe, expect, it } from "vitest";
import { describeIndicator as describeRemoteCiIndicator } from "./factories/branchHealth";
import { branchHealth, branchCiLink } from "../features/monitoring/domain/branchHealth";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import type { BranchHealthSnapshot } from "../shared/monitoring";

const view = (snapshot = branchSnapshot()) =>
  describeRemoteCiIndicator({
    snapshot,
    inFlight: false,
    lastError: null,
    now: Date.parse("2026-11-05T20:02:00Z"),
  });

describe("protected-branch current report", () => {
  it("counts report branches, never historical task/request totals", () => {
    const snapshot = branchSnapshot();
    snapshot.failed = 999;
    expect(view(snapshot)).toMatchObject({ visible: true, label: "☁ CI ! 1", tone: "danger" });
    expect(view(snapshot).tooltip).toContain("example/source · main · Failed");
    expect(view(snapshot).tooltip).not.toContain("999");
  });
  it("sorts severities then explicit repository and branch names independently of insertion", () => {
    const rows = [
      protectedBranch({ repository: "z/source", branch: "release/z" }),
      protectedBranch({ repository: "a/source", branch: "release/z" }),
      protectedBranch({ repository: "a/source", branch: "release/a" }),
      protectedBranch({ branch: "unknown", state: "unavailable", failures: {} }),
      protectedBranch({ branch: "pending", state: "pending", failures: {} }),
      protectedBranch({ branch: "healthy", state: "passed", failures: {} }),
    ];
    const report = view(branchSnapshot(rows));
    expect(report.rows.map((row) => `${row.repository}/${row.branch}`)).toEqual([
      "a/source/release/a",
      "a/source/release/z",
      "z/source/release/z",
      "example/source/unknown",
      "example/source/pending",
      "example/source/healthy",
    ]);
    expect(view(branchSnapshot(rows.reverse())).tooltip).toBe(report.tooltip);
  });
  it("folds more than three scoped observations without losing mixed results, times or links", () => {
    const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
    const raw = snapshot.raw as BranchHealthSnapshot;
    for (let index = 1; index <= 5; index++) {
      const context = { workflowId: index, event: "schedule", ref: "main", pr: null };
      const row = protectedBranch({
        context,
        branch: "schedule · main",
        state: index === 1 ? "unavailable" : index === 2 ? "pending" : "passed",
        failures: {},
        checkedAt: "2026-11-05T19:00:00Z",
      });
      if (index === 2) row.failures = protectedBranch().failures;
      row.outcomes = {
        [`workflow:${index}`]: {
          scope: `workflow:${index}`,
          state: index === 1 ? "unavailable" : index === 2 ? "pending" : "passed",
          revision: "a".repeat(40),
          url: `https://github.com/example/source/actions/runs/${index + 30}`,
        },
      };
      raw.repositories[0].contexts[JSON.stringify([index, "schedule", "main", null])] = row;
    }
    raw.summary = { ...raw.summary, branches: 6, attention: 1, pending: 1, unavailable: 1 };
    const report = view(snapshot);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      result: "Failed · Unavailable · Pending",
      checkedAt: "2026-11-05T19:00:00Z",
    });
    expect(report.rows[0].runLinks).toHaveLength(7);
    expect(report.label).toBe("☁ CI ! 1");
    for (const link of report.rows[0].runLinks)
      expect(report.tooltip).toContain(`${link.label}: ${link.url}`);
    expect(raw.summary.branches).toBe(6); // No reinterpretation of the strict wire count.
  });
  it("retains adverse and pending links with unavailable precedence, without diagnostics", () => {
    const report = view(
      branchSnapshot([
        protectedBranch({ state: "unavailable", recoveryPending: true, error: "HTTP403 PRIVATE" }),
      ]),
    );
    expect(report.rows[0].result).toBe("Failed · Unavailable");
    expect(report.tooltip).not.toMatch(/HTTP403|PRIVATE|recovery|history|coverage|attempt|poll/i);
    expect(report.rows[0].runLinks).toContainEqual({
      label: "Optional tests — Failed",
      verdict: "failed",
      url: "https://github.com/example/source/actions/runs/10",
    });
  });
  it("hides healthy, pending, empty and unavailable without claiming success", () => {
    const passed = protectedBranch({ state: "passed", failures: {} });
    expect(view(branchSnapshot([passed]))).toMatchObject({
      visible: false,
      label: "☁ CI ✓",
      tone: "success",
    });
    expect(view(branchSnapshot([{ ...passed, state: "pending" }]))).toMatchObject({
      visible: false,
      label: "☁ CI …",
    });
    expect(view(branchSnapshot([]))).toMatchObject({ visible: false, summary: "No current CI" });
    expect(view(branchSnapshot([{ ...passed, state: "unavailable" }]))).toMatchObject({
      visible: false,
      tone: "unknown",
    });
  });
  it("shows admitted explicit errors, but not inactive or excluded errors", () => {
    const snapshot = branchSnapshot([
      protectedBranch({ state: "unavailable", failures: {}, error: "private" }),
    ]);
    expect(view(snapshot).visible).toBe(true);
    const raw = snapshot.raw as BranchHealthSnapshot;
    raw.repositories[0].branches.main.error = null;
    raw.repositories[0].eventError = "private";
    expect(view(snapshot).visible).toBe(true);
    raw.repositories[0].eligibility.state = "inactive";
    raw.summary = { ...raw.summary, activeRepositories: 0, branches: 0, unavailable: 0 };
    expect(view(snapshot).visible).toBe(false);
    expect(
      describeRemoteCiIndicator({ snapshot: null, inFlight: true, lastError: null }).visible,
    ).toBe(false);
    expect(
      describeRemoteCiIndicator({ snapshot: null, inFlight: false, lastError: "private" }).visible,
    ).toBe(true);
  });
  it("ignores selection uncertainty and excluded feature errors without hiding actual errors", () => {
    const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
    const raw = snapshot.raw as BranchHealthSnapshot;
    raw.selectionIncomplete = true;
    raw.summary.unavailable = 1;
    const context = { workflowId: 42, event: "pull_request", ref: "feature", pr: 12 };
    raw.repositories[0].contexts[JSON.stringify([42, "pull_request", "feature", 12])] =
      protectedBranch({
        branch: "feature",
        context,
        state: "unavailable",
        failures: {},
        error: "excluded private error",
      });
    expect(view(snapshot)).toMatchObject({ visible: false, summary: "Protected CI unavailable" });
    raw.repositories[0].error = "relevant error";
    raw.summary.unavailable = 2;
    expect(view(snapshot).visible).toBe(true);
  });
  it("rejects malformed or incompatible facts rather than inferring green", () => {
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
      expect(view(snapshot)).toMatchObject({
        tone: "danger",
        tooltip: "Protected CI unavailable",
        rows: [],
      });
    }
  });
  it("keeps transport errors internal and only safe actual run links", () => {
    const result = describeRemoteCiIndicator({
      snapshot: branchSnapshot(),
      inFlight: false,
      lastError: "listen failed",
    });
    expect(result.error).toBe("listen failed");
    expect(result.tooltip).not.toContain("listen failed");
    expect(result.rows[0].result).toBe("Failed · Unavailable");
    expect(branchCiLink("javascript:alert(1)")).toBeUndefined();
    expect(branchCiLink("https://github.com/example/source/actions/runs/10")).toBeDefined();
  });
  it.each([
    undefined,
    "bad",
    "2026-11-06T20:00:00Z",
    "2026-11-05",
    "2026-02-30T20:00:00Z",
    "2026-11-04T24:00:00Z",
  ])("never invents a check time from %s or attemptedAt", (checkedAt) => {
    const report = view(
      branchSnapshot([protectedBranch({ checkedAt, attemptedAt: "2026-11-05T20:01:00Z" })]),
    );
    expect(report.rows[0].checkedAt).toBeNull();
    expect(report.tooltip).toContain("Last checked: —");
    expect(report.tooltip).not.toContain("20:01:00");
  });
});
