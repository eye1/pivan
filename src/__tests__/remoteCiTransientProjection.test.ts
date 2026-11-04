import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { expect, it } from "vitest";
import { describeRemoteCiIndicator } from "../features/monitoring/domain/remoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../shared/monitoring";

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
