import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { describeRemoteCiIndicator } from "../features/monitoring/domain/remoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../shared/monitoring";
import type { KanbanRemoteCi } from "../shared/kanban";
import { remoteCiRequestGroups } from "../features/kanban/model/remoteCiPresentation";

it("projects actual superseded-main recovery without obsolete repair or current-branch green", () => {
  const result: { snapshot: RemoteCiMonitorSnapshot; remote: KanbanRemoteCi } = JSON.parse(
    execFileSync(
      "python3",
      [resolve("tools/pivan-harness/tests/fixtures/superseded_main_ci.py"), "--projection"],
      { encoding: "utf8", timeout: 60000 },
    ),
  );
  const { snapshot, remote } = result;
  expect([snapshot.active, snapshot.failed, snapshot.unavailable, snapshot.resolved]).toEqual([
    3, 1, 2, 1,
  ]);
  // The existing task detail renders repair only from failed active request groups.
  expect(remoteCiRequestGroups(remote)).toEqual([]);
  expect(remote.runHistory.some((receipt) => receipt.conclusion === "cancelled")).toBe(true);
  expect(
    remote.runHistory.some((receipt) =>
      receipt.checks.some((check) => check.conclusion === "failure"),
    ),
  ).toBe(true);
  const view = describeRemoteCiIndicator({ snapshot, inFlight: false, lastError: null });
  expect(view.visible).toBe(true);
  expect(view.label).toBe("☁ CI ! 1");
  expect(view.tone).toBe("danger");
  expect(view.tooltip).toContain("T0996");
  expect(view.tooltip).not.toContain("T1608");
  expect(view.tooltip).toContain("Unavailable requests: 2");
  const error = describeRemoteCiIndicator({
    snapshot,
    inFlight: false,
    lastError: "Independent provider error",
  });
  expect(error.tooltip).toContain("Independent provider error");
  expect(error.ariaLabel).toBe(`Remote CI hygiene. ${error.tooltip}`);
}, 60000);

it("projects actual partial-receipt recovery while retaining unrelated alarms and monitor errors", () => {
  const snapshot: RemoteCiMonitorSnapshot = JSON.parse(
    execFileSync(
      "python3",
      [resolve("tools/pivan-harness/tests/fixtures/transient_adverse.py"), "--projection"],
      { encoding: "utf8", timeout: 60000 },
    ),
  );
  expect([snapshot.active, snapshot.failed, snapshot.resolved]).toEqual([2, 1, 4]);
  const view = describeRemoteCiIndicator({ snapshot, inFlight: false, lastError: null });
  expect(view.visible).toBe(true);
  expect(view.label).toBe("☁ CI ! 1");
  expect(view.tooltip).toContain("T0998");
  expect(view.tooltip).not.toContain("T1569");
  expect(view.tooltip).not.toContain("T1372");
  const error = describeRemoteCiIndicator({
    snapshot,
    inFlight: false,
    lastError: "Independent monitor error sentinel",
  });
  expect(error.visible).toBe(true);
  expect(error.tooltip).toContain("Independent monitor error sentinel");
  expect(snapshot.failed).toBe(1);
}, 60000);
