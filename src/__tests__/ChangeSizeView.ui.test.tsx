import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSize } from "../shared/changeSize";
import { ChangeSizeTable } from "../shared/ui/ChangeSizeTable";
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

const mixedSize: ChangeSize = {
  ...size,
  categories: [
    size.categories[0],
    {
      ...counts,
      files: 2,
      id: "generated",
      label: "Lockfiles / generated",
      headline: false,
      languages: [
        {
          files: 1,
          linesAdded: 10,
          linesRemoved: 2,
          charsAdded: 7470,
          charsRemoved: 1000,
          language: "JSON",
        },
        {
          files: 1,
          linesAdded: 2,
          linesRemoved: 1,
          charsAdded: 9,
          charsRemoved: 133,
          language: "YAML",
        },
      ],
    },
  ],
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

    button("Lines").focus();
    expect(button("Lines")).toHaveFocus();
    fireEvent.click(button("Lines"));
    expect(button("Lines")).toHaveAttribute("aria-pressed", "true");
    expect(chartData()).toEqual([[12], [-3]]);
    expect(echartsCoreMock.init).toHaveBeenCalledTimes(1);

    fireEvent.click(button("Table"));
    expect(screen.queryByRole("img")).toBeNull();
    const table = screen.getByRole("table", { name: "Change size for PR #7" });
    expect(within(table).getByRole("columnheader", { name: "Lines" })).toBeVisible();
  });

  it("shares category expansion across views and lists only visible chart rows", () => {
    render(<ChangeSizeView size={mixedSize} caption="Change size" />);
    const switchTo = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    const category = () => screen.getByRole("button", { name: /^Lockfiles \/ generated/ });
    const chart = () => screen.getByRole("img");
    const collapsedHeight = chart().style.height;
    expect(category()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /^Production code/ })).toBeNull();
    expect(chart()).not.toHaveAccessibleName(/YAML/);
    switchTo("Table");
    expect(category()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("rowheader", { name: "YAML" })).toBeNull();
    switchTo("Characters");

    const toggle = category();
    expect(toggle).toBeInstanceOf(HTMLButtonElement);
    toggle.focus();
    expect(toggle).toHaveFocus();
    fireEvent.click(toggle);
    expect(category()).toBe(toggle);
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(parseFloat(chart().style.height)).toBeGreaterThan(parseFloat(collapsedHeight));
    expect(chart()).toHaveAccessibleName(/YAML \(1\) \+9 −133/);
    switchTo("Lines");
    expect(category()).toHaveAttribute("aria-expanded", "true");
    expect(chart()).toHaveAccessibleName(/YAML \(1\) \+2 −1/);
    switchTo("Table");
    expect(category()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("rowheader", { name: "Production code · TypeScript" })).toBeVisible();
    expect(screen.getByRole("columnheader", { name: "Not in total" })).toBeVisible();
    const yaml = screen.getByRole("row", { name: /^YAML/ });
    expect(
      within(yaml)
        .getAllByRole("cell")
        .map(({ textContent }) => textContent),
    ).toEqual(["1", "+2/−1", "+9 / −133"]);
    expect(
      within(screen.getByRole("row", { name: /^Total/ })).getByRole("cell", {
        name: "+7.5k / −1.1k",
      }),
    ).toBeVisible();
    fireEvent.click(category());
    expect(screen.queryByRole("rowheader", { name: "YAML" })).toBeNull();
    switchTo("Characters");
    expect(category()).toHaveAttribute("aria-expanded", "false");
    expect(chart().style.height).toBe(collapsedHeight);
    expect(chart()).not.toHaveAccessibleName(/YAML/);
  });

  it("emphasizes production by id across views without emphasizing language rows", () => {
    const fixture = {
      ...mixedSize,
      categories: [
        { ...size.categories[0], label: "Renamed", languages: mixedSize.categories[1].languages },
        { ...mixedSize.categories[1], label: "Production code" },
      ],
    };
    render(<ChangeSizeView size={fixture} caption="Change size" />);
    const production = () => screen.getByRole("button", { name: /^Renamed/ });
    expect(production().parentElement).toHaveClass("change-size-production");
    expect(screen.getByRole("button", { name: /^Production code/ }).parentElement).not.toHaveClass(
      "change-size-production",
    );
    fireEvent.click(production());
    fireEvent.click(screen.getByRole("button", { name: "Lines" }));
    expect(production()).toHaveAttribute("aria-expanded", "true");
    expect(production().parentElement).toHaveClass("change-size-production");
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(production()).toHaveAttribute("aria-expanded", "true");
    expect(production().closest("tr")).toHaveClass("change-size-production");
    expect(screen.getByRole("rowheader", { name: "JSON" }).closest("tr")).not.toHaveClass(
      "change-size-production",
    );
  });

  it("keeps the compact table working without a Lines column", () => {
    render(
      <ChangeSizeTable
        size={mixedSize}
        caption="Compact breakdown"
        showLines={false}
        expandedCategories={new Set(["generated"])}
        onToggleCategory={vi.fn()}
      />,
    );
    expect(screen.queryByRole("columnheader", { name: "Lines" })).toBeNull();
    expect(screen.getByRole("columnheader", { name: "Not in total" })).toHaveAttribute(
      "colspan",
      "3",
    );
    expect(within(screen.getByRole("row", { name: /^YAML/ })).getAllByRole("cell")).toHaveLength(2);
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
