import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSize } from "../shared/changeSize";
import { ChangeSizeView } from "../shared/ui/ChangeSizeView";
import {
  chartInstances,
  echartsCoreMock,
  lastChartOption,
  resetMemoryChartMock,
} from "./factories/memoryChartMock";

vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);

const counts = { files: 1, linesAdded: 12, linesRemoved: 3, charsAdded: 7479, charsRemoved: 1133 };
const size: ChangeSize = {
  schemaVersion: 1,
  baseCommit: "a".repeat(40),
  mergeCommit: "b".repeat(40),
  rulesSource: "default",
  rulesVersion: "1",
  fallback: { used: true, reason: "rules script: timed out" },
  truncated: true,
  totals: { headline: counts, all: counts },
  categories: [
    {
      ...counts,
      id: "production",
      label: "Production code",
      headline: true,
      languages: [{ ...counts, language: "TypeScript" }],
    },
  ],
  renameCount: 1,
  binaryFiles: 2,
};

const chartData = () =>
  (lastChartOption() as unknown as { series: Array<{ data: Array<number | null> }> }).series.map(
    ({ data }) => data,
  );

afterEach(() => {
  resetMemoryChartMock();
  vi.unstubAllGlobals();
});

describe("change-size view", () => {
  it("starts on Characters and switches to Lines and Table by keyboard-operable buttons", () => {
    render(<ChangeSizeView size={size} caption="Change size for PR #7" />);
    const views = screen.getByRole("group", { name: "Change size for PR #7 view" });
    const button = (name: string) => within(views).getByRole("button", { name });
    expect(button("Characters")).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("img", { name: /^Change size for PR #7, chars added and removed/ }),
    ).toBeVisible();
    expect(chartData()).toEqual([[7479], [-1133]]);
    expect(screen.getByText("Total · 1 file · +7.5k / −1.1k chars")).toBeVisible();

    button("Lines").focus();
    expect(button("Lines")).toHaveFocus();
    fireEvent.click(button("Lines"));
    expect(button("Lines")).toHaveAttribute("aria-pressed", "true");
    expect(chartData()).toEqual([[12], [-3]]);
    expect(screen.getByText("Total · 1 file · +12 / −3 lines")).toBeVisible();
    expect(echartsCoreMock.init).toHaveBeenCalledTimes(1);

    fireEvent.click(button("Table"));
    expect(screen.queryByRole("img")).toBeNull();
    const table = screen.getByRole("table", { name: "Change size for PR #7" });
    expect(within(table).getByRole("columnheader", { name: "Lines" })).toBeVisible();
  });

  it("paints the resized chart without waiting for an animation frame", () => {
    let notifyResize: () => void = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe = vi.fn();
        disconnect = vi.fn();

        constructor(callback: () => void) {
          notifyResize = callback;
        }
      },
    );
    render(<ChangeSizeView size={size} caption="Change size" />);
    const chart = chartInstances()[0];
    chart.resize.mockClear();

    notifyResize();

    expect(chart.resize).toHaveBeenCalledOnce();
    expect(chart.getZr().refreshImmediately).toHaveBeenCalledOnce();
    expect(chart.resize).toHaveBeenCalledBefore(chart.getZr().refreshImmediately);
  });

  it.each(["Characters", "Lines", "Table"])("keeps every note visible in %s", (view) => {
    render(<ChangeSizeView size={size} caption="Change size" />);
    fireEvent.click(screen.getByRole("button", { name: view }));
    expect(
      screen.getByText(
        "Default rules · fell back to defaults: rules script: timed out · Very large change: figures are incomplete. · 1 renamed, counted once. · 2 binary, files only.",
      ),
    ).toBeVisible();
  });

  it("says there are no changes instead of drawing an empty chart", () => {
    const empty = {
      ...size,
      totals: { headline: { ...counts, files: 0 }, all: { ...counts, files: 0 } },
      categories: [],
    };
    render(<ChangeSizeView size={empty} caption="Change size" />);
    expect(screen.getByText("No changes.")).toBeVisible();
    expect(screen.queryByRole("group")).toBeNull();
    expect(echartsCoreMock.init).not.toHaveBeenCalled();
  });
});
