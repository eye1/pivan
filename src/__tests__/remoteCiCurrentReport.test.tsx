import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { describeIndicator as describeRemoteCiIndicator } from "./factories/branchHealth";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { openIndicatorDetails } from "./test-utils";

const rows = () =>
  ["zulu", "alpha", "echo", "bravo", "delta"].map((name) =>
    protectedBranch({
      repository: `example/${name}`,
      branch: "release/current",
      state: "passed",
      failures: {},
    }),
  );

describe("complete current protected report", () => {
  it("serializes healthy fourth-plus rows instead of a shortened summary", () => {
    const view = describeRemoteCiIndicator({
      snapshot: branchSnapshot(rows()),
      inFlight: false,
      lastError: null,
    });
    for (const row of rows())
      expect(view.tooltip).toContain(`${row.repository} · ${row.branch} · Passed`);
  });
  it("copies every passing identity, exact time and link from the displayed report", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    try {
      const failure = protectedBranch({ branch: "release/failure" });
      const snapshot = branchSnapshot([...rows(), failure]);
      render(<RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />);
      openIndicatorDetails(screen.getByRole("status"));
      const dialog = screen.getByRole("dialog");
      expect(dialog.querySelectorAll("details")).toHaveLength(0);
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
      const copied: string = writeText.mock.calls[0][0];
      for (const row of rows()) {
        expect(dialog).toHaveTextContent(row.repository);
        expect(copied).toContain(`${row.repository} · ${row.branch} · Passed`);
        expect(copied).toContain(row.checkedAt);
        expect(copied).toContain(Object.values(row.outcomes!)[0].url);
      }
      const reordered = describeRemoteCiIndicator({
        snapshot: branchSnapshot([failure, ...rows().reverse()]),
        inFlight: false,
        lastError: null,
      });
      expect(reordered.tooltip).toBe(copied);
      expect(copied.indexOf("example/alpha")).toBeLessThan(copied.indexOf("example/zulu"));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
