import { describe, expect, it } from "vitest";
import { decodeCleanupPreference, validCleanupPolicy } from "../shared/taskCleanup";

const legacy = {
  worktreeSeconds: 7200,
  disposableScratchSeconds: 21600,
  evidenceScratchSeconds: 604800,
  originBranchSeconds: 604800,
};

describe("cleanup policy codec", () => {
  it("fills the legacy omission on read but requires all fields when writing", () => {
    expect(validCleanupPolicy(legacy)).toBe(false);
    expect(decodeCleanupPreference({ revision: 1, policy: legacy })).toEqual({
      revision: 1,
      policy: { ...legacy, systemTempSeconds: 86400 },
    });
    const saved = { revision: 2, policy: { ...legacy, systemTempSeconds: 172800 } };
    expect(validCleanupPolicy(saved.policy)).toBe(true);
    expect(decodeCleanupPreference(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it.each([undefined, null, 3601, 0, 87601 * 3600, "86400"])(
    "rejects a present invalid temp period: %s",
    (systemTempSeconds) => {
      expect(() =>
        decodeCleanupPreference({ revision: 1, policy: { ...legacy, systemTempSeconds } }),
      ).toThrow();
    },
  );
});
