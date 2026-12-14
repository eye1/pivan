import { expect, it } from "vitest";
import { describeIndicator as describeRemoteCiIndicator } from "./factories/branchHealth";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { branchHealth } from "../features/monitoring/domain/branchHealth";
import type { BranchHealthSnapshot } from "../shared/monitoring";

it("keeps Copy complete and ARIA concise without internal errors or provenance", () => {
  const snapshot = branchSnapshot(
    Array.from({ length: 12 }, (_, i) => protectedBranch({ branch: `release/${i}` })),
  );
  const result = describeRemoteCiIndicator({ snapshot, inFlight: false, lastError: null });
  expect(result.tooltip.split("\n")).toHaveLength(13);
  for (let index = 0; index < 12; index++)
    expect(result.tooltip).toContain(`release/${index} · Failed`);
  expect(result.tooltip).not.toContain("more");
  expect(result.ariaLabel.length).toBeLessThan(160);
  expect(result.label).toBe("☁ CI ! 12");
});

it("keeps useful observed success partial until repository selection converges", () => {
  const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
  const raw = snapshot.raw as BranchHealthSnapshot;
  raw.selectionIncomplete = true;
  raw.summary.unavailable = 1;
  const view = describeRemoteCiIndicator({ snapshot, inFlight: false, lastError: null });
  expect(view.summary).toBe("Protected CI unavailable");
  expect(view.tooltip).toContain("example/source · main · Passed");
  expect(view.tooltip).not.toContain("Repository selection");
  expect(view.error).toBeNull();
  raw.summary.unavailable = 0;
  expect(branchHealth(snapshot)).toBeNull();
  raw.selectionIncomplete = false;
  expect(branchHealth(snapshot)).not.toBeNull();
  snapshot.raw = { ...raw, selectionIncomplete: "unknown" };
  expect(branchHealth(snapshot)).toBeNull();
  snapshot.raw = { ...raw };
  delete (snapshot.raw as Record<string, unknown>).selectionIncomplete;
  expect(branchHealth(snapshot)).toBeNull();
});
